import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from subrail_sdk import (
    LIVE_BASE_URL,
    SANDBOX_BASE_URL,
    SubRailClient,
    SubRailError,
    SubRailReconcilingError,
    redact_secrets,
    resolve_base_url,
    sign_webhook_payload,
    verify_webhook_signature,
)


def make_synthetic_key(mode: str, suffix: str = "py_test") -> str:
    return "_".join(["sk", mode, suffix])


class MockState:
    def __init__(self) -> None:
        self.requests = []
        self.order_polls = 0
        self.recharges_by_key = {}


def start_mock_server():
    state = MockState()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # noqa: A002
            return

        def _read_json(self):
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b""
            return json.loads(raw.decode("utf-8")) if raw else None

        def _send(self, status: int, payload):
            encoded = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self):  # noqa: N802
            parsed = urlparse(self.path)
            state.requests.append(("GET", parsed.path, dict(self.headers)))

            if parsed.path == "/v1/catalog":
                return self._send(
                    200,
                    {
                        "total": 2,
                        "skus": [
                            {"sku_code": "GPT_PLUS_1M", "status": "operational", "fulfillment_type": "direct_topup"},
                            {"sku_code": "XPM_BASIC_1M", "status": "maintenance", "fulfillment_type": "direct_topup"},
                        ],
                    },
                )

            if parsed.path == "/v1/cards":
                return self._send(
                    200,
                    {
                        "cards": [
                            {
                                "card_id": "crd_settled_lookup",
                                "status": "active_scene_locked",
                                "last_idempotency_key": "idem_lookup_settled",
                                "last_recharge_status": "settled",
                            },
                            {
                                "card_id": "crd_uncertain_pending",
                                "status": "active_scene_locked",
                            },
                        ]
                    },
                )

            if parsed.path == "/v1/orders/ord_poll_01":
                state.order_polls += 1
                if state.order_polls < 2:
                    return self._send(200, {"order_id": "ord_poll_01", "status": "processing"})
                return self._send(200, {"order_id": "ord_poll_01", "status": "completed"})

            if parsed.path == "/v1/orders/ord_leak":
                auth_header = self.headers.get("Authorization", "")
                return self._send(
                    500,
                    {"error_code": "INTERNAL", "message": f"Failed with {auth_header}"},
                )

            return self._send(404, {"error_code": "NOT_FOUND"})

        def do_POST(self):  # noqa: N802
            parsed = urlparse(self.path)
            body = self._read_json()
            idem = self.headers.get("Idempotency-Key")
            state.requests.append(("POST", parsed.path, {"idempotency_key": idem, "body": body}))

            if parsed.path == "/v1/cards/disposable":
                if idem in state.recharges_by_key:
                    return self._send(200, {**state.recharges_by_key[idem], "idempotency_replayed": True})
                created = {"card_id": "crd_py_01", "scene": body["scene"], "amount_minor": body["amount_minor"]}
                state.recharges_by_key[idem] = created
                return self._send(201, {**created, "idempotency_replayed": False})

            if parsed.path == "/v1/cards/crd_settled_lookup/recharge":
                return self._send(202, {"status": "reconciling_uncertain", "code": "reconciling_uncertain"})

            if parsed.path == "/v1/cards/crd_uncertain_pending/recharge":
                return self._send(202, {"status": "reconciling_uncertain", "code": "reconciling_uncertain"})

            return self._send(404, {"error_code": "NOT_FOUND"})

    server = ThreadingHTTPServer(("localhost", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, state


class SubRailPythonSdkTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server, cls.state = start_mock_server()
        port = cls.server.server_address[1]
        cls.base_url = f"http://localhost:{port}/v1"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        self.state.requests.clear()
        self.state.order_polls = 0

    def test_environment_routing_and_key_redaction(self):
        test_key = make_synthetic_key("test", "routing_123")
        live_key = make_synthetic_key("live", "routing_999")
        self.assertEqual(resolve_base_url(test_key), SANDBOX_BASE_URL)
        self.assertEqual(resolve_base_url(live_key), LIVE_BASE_URL)
        self.assertEqual(
            redact_secrets(f"Bearer {test_key} / {live_key}"),
            "Bearer [REDACTED_API_KEY] / [REDACTED_API_KEY]",
        )

        client = SubRailClient(test_key, base_url=self.base_url)
        with self.assertRaises(SubRailError) as ctx:
            client.get_order("ord_leak")
        self.assertNotIn(test_key, str(ctx.exception))

    def test_idempotency_replay_and_202_non_rotation(self):
        client = SubRailClient(make_synthetic_key("test", "idem"), base_url=self.base_url)
        first = client.issue_disposable_card(scene="cursor", amount_usd=20, idempotency_key="fixed_py_key_1")
        second = client.issue_disposable_card(scene="cursor", amount_usd=20, idempotency_key="fixed_py_key_1")
        self.assertEqual(first["card_id"], "crd_py_01")
        self.assertTrue(second["idempotency_replayed"])

        # Direct recharge_card raises SubRailReconcilingError preserving idempotency_key
        with self.assertRaises(SubRailReconcilingError) as rec_ctx:
            client.recharge_card("crd_uncertain_pending", amount_usd=25, idempotency_key="keep_py_key_2")
        self.assertEqual(rec_ctx.exception.idempotency_key, "keep_py_key_2")

        # recharge_card_safe resolves settled via GET /v1/cards without rotating key
        settled = client.recharge_card_safe("crd_settled_lookup", amount_usd=25, idempotency_key="idem_lookup_settled")
        self.assertEqual(settled["status"], "settled")
        self.assertEqual(settled["idempotency_key"], "idem_lookup_settled")

        # recharge_card_safe keeps exact key and never sends a second POST when still uncertain
        uncertain = client.recharge_card_safe("crd_uncertain_pending", amount_usd=25, idempotency_key="keep_py_key_3")
        self.assertTrue(uncertain["uncertain"])
        self.assertEqual(uncertain["idempotency_key"], "keep_py_key_3")
        post_keys = [
            req[2]["idempotency_key"]
            for req in self.state.requests
            if req[0] == "POST" and req[1] == "/v1/cards/crd_uncertain_pending/recharge"
        ]
        self.assertEqual(post_keys, ["keep_py_key_2", "keep_py_key_3"])

    def test_wait_for_order_and_catalog_filter(self):
        client = SubRailClient(make_synthetic_key("test", "orders"), base_url=self.base_url)
        cat = client.get_catalog(operational_only=True)
        self.assertEqual(len(cat["skus"]), 1)
        self.assertEqual(cat["skus"][0]["sku_code"], "GPT_PLUS_1M")

        order = client.wait_for_order("ord_poll_01", timeout_sec=5.0, interval_sec=0.02)
        self.assertEqual(order["status"], "completed")
        self.assertGreaterEqual(self.state.order_polls, 2)

    def test_webhook_hmac_verification(self):
        secret = "test_webhook_signing_secret_001"
        payload = b'{"event":"card.reclaimed","card_id":"crd_01"}'
        now = 1765400000
        sig_header = sign_webhook_payload(payload, secret, timestamp_sec=now)

        self.assertTrue(verify_webhook_signature(payload, sig_header, secret, tolerance_sec=300, now_sec=now + 30))
        self.assertFalse(verify_webhook_signature(b'{"event":"tampered"}', sig_header, secret, tolerance_sec=300, now_sec=now + 30))
        self.assertFalse(verify_webhook_signature(payload, sig_header, secret, tolerance_sec=300, now_sec=now + 301))
        self.assertFalse(verify_webhook_signature(payload, "t=123,v1=not_hex", secret, tolerance_sec=300, now_sec=123))

        # Key rotation format with two v1 signatures
        rotated = f"{sig_header},v1={'0' * 64}"
        self.assertTrue(verify_webhook_signature(payload, rotated, secret, tolerance_sec=300, now_sec=now))


if __name__ == "__main__":
    unittest.main()
