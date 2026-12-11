"""Zero-dependency standard-library client for SubRail AI Fulfillment & Virtual Card Rail."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, Dict, Iterable, Optional, Tuple, Union

PUBLIC_BASE_URL = "https://subrailapi.com/v1"
SANDBOX_BASE_URL = "https://sandbox.subrailapi.com/v1"
LIVE_BASE_URL = "https://subrailapi.com/v1"

_API_KEY_MODE_RE = re.compile(r"^sk_(test|live)_[A-Za-z0-9_-]*$")
_SECRET_PATTERN_RE = re.compile(r"\b(?:sk_(?:test|live)_[A-Za-z0-9_-]+)\b", re.IGNORECASE)
_BEARER_PATTERN_RE = re.compile(r"\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*", re.IGNORECASE)
_IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_HEX_SIG_RE = re.compile(r"^[0-9a-f]{64}$", re.IGNORECASE)

DEFAULT_TERMINAL_ORDER_STATES = frozenset(
    {
        "completed",
        "succeeded",
        "fulfilled",
        "failed",
        "rejected",
        "cancelled",
        "canceled",
        "expired",
        "refunded",
    }
)


def classify_api_key(raw_key: Optional[str]) -> Tuple[bool, str]:
    key = raw_key.strip() if isinstance(raw_key, str) else ""
    if not key:
        return (False, "none")
    match = _API_KEY_MODE_RE.match(key)
    if match:
        return (True, match.group(1))
    return (True, "unknown")


def resolve_base_url(api_key: Optional[str] = None, explicit_base_url: Optional[str] = None) -> str:
    if isinstance(explicit_base_url, str) and explicit_base_url.strip():
        return explicit_base_url.strip().rstrip("/")
    _, mode = classify_api_key(api_key)
    if mode == "test":
        return SANDBOX_BASE_URL
    return LIVE_BASE_URL


def redact_secrets(text: Any) -> Any:
    if not isinstance(text, str):
        return text
    out = _SECRET_PATTERN_RE.sub("[REDACTED_API_KEY]", text)
    out = _BEARER_PATTERN_RE.sub(r"\1[REDACTED_TOKEN]", out)
    return out


def _redact_value(val: Any) -> Any:
    if isinstance(val, str):
        return redact_secrets(val)
    if isinstance(val, list):
        return [_redact_value(v) for v in val]
    if isinstance(val, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in val.items():
            if isinstance(k, str) and re.match(r"^(authorization|api[_-]?key|x-api-key|secret)$", k, re.IGNORECASE) and isinstance(v, str):
                cleaned[k] = "[REDACTED]"
            else:
                cleaned[k] = _redact_value(v)
        return cleaned
    return val


class SubRailError(Exception):
    """Structured SubRail API or validation error with automatic secret redaction."""

    def __init__(
        self,
        message: str,
        *,
        status: int = 0,
        code: str = "SUBRAIL_ERROR",
        request_id: Optional[str] = None,
        retryable: bool = False,
        idempotency_key: Optional[str] = None,
        data: Any = None,
    ) -> None:
        super().__init__(redact_secrets(message or "SubRail request failed"))
        self.status = status
        self.code = code
        self.request_id = request_id
        self.retryable = bool(retryable)
        self.idempotency_key = idempotency_key
        self.data = _redact_value(data)


class SubRailReconcilingError(SubRailError):
    """Raised when upstream returns HTTP 202 reconciling_uncertain."""

    def __init__(self, message: str, **kwargs: Any) -> None:
        kwargs.setdefault("status", 202)
        kwargs.setdefault("code", "reconciling_uncertain")
        kwargs.setdefault("retryable", True)
        super().__init__(message, **kwargs)


def _normalize_idempotency_key(raw_key: Optional[str]) -> str:
    if raw_key is None or raw_key == "":
        return f"sr_{uuid.uuid4()}"
    if not isinstance(raw_key, str) or not _IDEMPOTENCY_KEY_RE.match(raw_key.strip()):
        raise SubRailError(
            "idempotency_key must be 1-128 characters matching [A-Za-z0-9._:-].",
            code="VALIDATION_ERROR",
        )
    return raw_key.strip()


def _assert_safe_id(value: str, name: str) -> str:
    if not isinstance(value, str) or not _SAFE_ID_RE.match(value.strip()):
        raise SubRailError(
            f"{name} must be a non-empty identifier matching [A-Za-z0-9._:-].",
            code="VALIDATION_ERROR",
        )
    return value.strip()


def _resolve_minor_amount(
    *,
    amount_usd: Optional[float] = None,
    amount_minor: Optional[int] = None,
    min_minor: int = 1,
    max_minor: int = 200000,
) -> int:
    if amount_minor is not None:
        if isinstance(amount_minor, bool) or not isinstance(amount_minor, int):
            raise SubRailError("amount_minor must be an integer in USD cents.", code="VALIDATION_ERROR")
        minor = amount_minor
    elif amount_usd is not None:
        if isinstance(amount_usd, bool) or not isinstance(amount_usd, (int, float)):
            raise SubRailError("amount_usd must be a numeric USD value.", code="VALIDATION_ERROR")
        minor = round(float(amount_usd) * 100)
    else:
        raise SubRailError("Provide amount_usd or amount_minor.", code="VALIDATION_ERROR")

    if minor < min_minor or minor > max_minor:
        raise SubRailError(
            f"Amount ${minor / 100:.2f} must be between ${min_minor / 100:.2f} and ${max_minor / 100:.2f}.",
            code="VALIDATION_ERROR",
        )
    return minor


def sign_webhook_payload(
    raw_body: Union[bytes, str],
    secret: str,
    timestamp_sec: Optional[int] = None,
) -> str:
    if not isinstance(secret, str) or not secret:
        raise SubRailError("Webhook signing secret is required.", code="VALIDATION_ERROR")
    ts = int(time.time()) if timestamp_sec is None else int(timestamp_sec)
    body_bytes = raw_body if isinstance(raw_body, bytes) else str(raw_body).encode("utf-8")
    signed = f"{ts}.".encode("utf-8") + body_bytes
    digest = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return f"t={ts},v1={digest}"


def verify_webhook_signature_detailed(
    raw_body: Union[bytes, str],
    sig_header: str,
    secret: str,
    tolerance_sec: int = 300,
    now_sec: Optional[int] = None,
) -> Dict[str, Any]:
    if not isinstance(secret, str) or not secret:
        return {"valid": False, "reason": "missing_secret"}
    if not isinstance(sig_header, str) or not sig_header.strip():
        return {"valid": False, "reason": "missing_signature_header"}
    if raw_body is None:
        return {"valid": False, "reason": "missing_raw_body"}

    timestamp: Optional[int] = None
    signatures = []
    for part in sig_header.split(","):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        k = k.strip()
        v = v.strip()
        if k == "t" and v.isdigit():
            timestamp = int(v)
        elif k == "v1" and _HEX_SIG_RE.match(v):
            signatures.append(v.lower())

    if timestamp is None:
        return {"valid": False, "reason": "invalid_timestamp"}
    if not signatures:
        return {"valid": False, "reason": "missing_v1_signature"}

    ref_now = int(time.time()) if now_sec is None else int(now_sec)
    if tolerance_sec >= 0 and abs(ref_now - timestamp) > tolerance_sec:
        return {"valid": False, "reason": "timestamp_outside_tolerance", "timestamp": timestamp}

    body_bytes = raw_body if isinstance(raw_body, bytes) else str(raw_body).encode("utf-8")
    signed = f"{timestamp}.".encode("utf-8") + body_bytes
    expected_hex = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()

    for provided_hex in signatures:
        if hmac.compare_digest(provided_hex, expected_hex):
            return {"valid": True, "reason": "ok", "timestamp": timestamp}

    return {"valid": False, "reason": "signature_mismatch", "timestamp": timestamp}


def verify_webhook_signature(
    raw_body: Union[bytes, str],
    sig_header: str,
    secret: str,
    tolerance_sec: int = 300,
    now_sec: Optional[int] = None,
) -> bool:
    result = verify_webhook_signature_detailed(raw_body, sig_header, secret, tolerance_sec, now_sec)
    return bool(result["valid"])


def _is_reconciling_uncertain(status: int, data: Any) -> bool:
    if status != 202 or not isinstance(data, dict):
        return False
    return (
        data.get("status") == "reconciling_uncertain"
        or data.get("state") == "reconciling_uncertain"
        or data.get("code") == "reconciling_uncertain"
        or data.get("error_code") == "reconciling_uncertain"
    )


def _is_card_settled_for_key(card: Any, card_id: str, idempotency_key: str) -> bool:
    if not isinstance(card, dict):
        return False
    if card.get("card_id") != card_id and card.get("id") != card_id:
        return False
    if card.get("last_idempotency_key") == idempotency_key and card.get("last_recharge_status") == "settled":
        return True
    recharges = card.get("recharges")
    if isinstance(recharges, list):
        for entry in recharges:
            if (
                isinstance(entry, dict)
                and entry.get("idempotency_key") == idempotency_key
                and entry.get("status") in {"settled", "completed"}
            ):
                return True
    return False


class SubRailClient:
    """Standard-library SubRail API client for public, sandbox, and production rails."""

    def __init__(
        self,
        api_key: str = "",
        *,
        base_url: str = "",
        timeout_sec: float = 15.0,
    ) -> None:
        self.api_key = api_key.strip() if isinstance(api_key, str) else ""
        self.explicit_base_url = base_url.strip().rstrip("/") if isinstance(base_url, str) else ""
        self.base_url = resolve_base_url(self.api_key, self.explicit_base_url)
        self.timeout_sec = timeout_sec

    def _request(
        self,
        method: str,
        path: str,
        *,
        auth: bool = False,
        body: Optional[Dict[str, Any]] = None,
        query: Optional[Dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
        allow_uncertain_202: bool = False,
    ) -> Tuple[int, Optional[str], Any]:
        base = self.base_url if auth else (self.explicit_base_url or PUBLIC_BASE_URL)
        normalized_path = path if path.startswith("/") else f"/{path}"
        url = f"{base}{normalized_path}"
        if query:
            filtered_query = {k: str(v) for k, v in query.items() if v is not None and v != ""}
            if filtered_query:
                url = f"{url}?{urllib.parse.urlencode(filtered_query)}"

        headers = {
            "Accept": "application/json",
            "User-Agent": "subrail-python-sdk/1.0.0",
        }
        if auth:
            if not self.api_key:
                raise SubRailError(
                    "API key required for authenticated endpoint. Configure SUBRAIL_API_KEY (or obtain sk_test_* at https://subrailapi.com/login).",
                    code="API_KEY_REQUIRED",
                )
            headers["Authorization"] = f"Bearer {self.api_key}"

        resolved_idem: Optional[str] = None
        if auth and method not in {"GET", "HEAD"}:
            resolved_idem = _normalize_idempotency_key(idempotency_key)
            headers["Idempotency-Key"] = resolved_idem

        data_bytes: Optional[bytes] = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data_bytes = json.dumps(body).encode("utf-8")

        req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)

        status_code = 0
        raw_text = ""
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                status_code = resp.status
                raw_text = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            status_code = exc.code
            raw_text = exc.read().decode("utf-8", errors="replace")
        except urllib.error.URLError as exc:
            raise SubRailError(
                f"Network error calling {normalized_path}: {exc.reason}",
                code="NETWORK_ERROR",
                retryable=True,
                idempotency_key=resolved_idem,
            ) from exc

        parsed: Any = None
        if raw_text:
            try:
                parsed = json.loads(raw_text)
            except json.JSONDecodeError:
                parsed = {"raw": redact_secrets(raw_text)}
        clean_data = _redact_value(parsed)

        if _is_reconciling_uncertain(status_code, clean_data):
            if allow_uncertain_202:
                return (status_code, resolved_idem, clean_data)
            raise SubRailReconcilingError(
                (clean_data or {}).get("message")
                or "HTTP 202 reconciling_uncertain: keep exact idempotency_key and check GET /v1/cards.",
                request_id=(clean_data or {}).get("request_id"),
                idempotency_key=resolved_idem,
                data=clean_data,
            )

        if status_code < 200 or status_code >= 300:
            err_dict = clean_data if isinstance(clean_data, dict) else {}
            raise SubRailError(
                err_dict.get("message") or f"SubRail API HTTP {status_code}",
                status=status_code,
                code=err_dict.get("error_code") or err_dict.get("code") or f"HTTP_{status_code}",
                request_id=err_dict.get("request_id"),
                retryable=bool(err_dict.get("retryable", False)),
                idempotency_key=resolved_idem,
                data=clean_data,
            )

        return (status_code, resolved_idem, clean_data)

    # ---- Public Endpoints ----

    def get_catalog(
        self,
        *,
        operational_only: bool = False,
        fulfillment_type: Optional[str] = None,
        protocol: Optional[str] = None,
    ) -> Dict[str, Any]:
        _, _, data = self._request("GET", "/catalog", auth=False)
        data = data or {}
        skus = data.get("skus") if isinstance(data.get("skus"), list) else []
        filtered = []
        for sku in skus:
            if operational_only and sku.get("status") != "operational":
                continue
            if fulfillment_type and fulfillment_type != "all" and sku.get("fulfillment_type") != fulfillment_type:
                continue
            if protocol and str(sku.get("protocol", "")).lower() != protocol.strip().lower():
                continue
            filtered.append(sku)
        return {**data, "total": data.get("total", len(skus)), "skus": filtered}

    def get_channels(self) -> Dict[str, Any]:
        _, _, data = self._request("GET", "/telemetry/channels", auth=False)
        return data or {}

    def get_bin_recommendation(self, scene: str) -> Dict[str, Any]:
        clean_scene = _assert_safe_id(scene, "scene").lower()
        _, _, data = self._request("GET", "/telemetry/bins", auth=False, query={"scene": clean_scene})
        return data or {}

    def get_sla(self) -> Dict[str, Any]:
        _, _, data = self._request("GET", "/telemetry/sla", auth=False)
        return data or {}

    def showcase_dry_run(
        self,
        *,
        action: str = "vcard_charge",
        scene: Optional[str] = "cursor",
        sku_code: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"action": action}
        if scene:
            body["scene"] = scene
        if sku_code:
            body["sku_code"] = sku_code
        _, _, data = self._request("POST", "/public/showcase-dry-run", auth=False, body=body)
        return data or {}

    # ---- Authenticated Endpoints ----

    def get_balance(self) -> Dict[str, Any]:
        _, _, data = self._request("GET", "/balance", auth=True)
        return data or {}

    def list_cards(self, *, scene: Optional[str] = None, status: Optional[str] = None) -> Dict[str, Any]:
        _, _, data = self._request("GET", "/cards", auth=True, query={"scene": scene, "status": status})
        return data or {}

    def issue_disposable_card(
        self,
        *,
        scene: str,
        amount_usd: Optional[float] = None,
        amount_minor: Optional[int] = None,
        note: Optional[str] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean_scene = _assert_safe_id(scene, "scene").lower()
        minor = _resolve_minor_amount(amount_usd=amount_usd, amount_minor=amount_minor, min_minor=100, max_minor=200000)
        body: Dict[str, Any] = {"scene": clean_scene, "amount_minor": minor}
        if note:
            body["note"] = str(note)[:140]
        _, idem, data = self._request(
            "POST",
            "/cards/disposable",
            auth=True,
            body=body,
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}

    def recharge_card(
        self,
        card_id: str,
        *,
        amount_usd: Optional[float] = None,
        amount_minor: Optional[int] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean_id = _assert_safe_id(card_id, "card_id")
        minor = _resolve_minor_amount(amount_usd=amount_usd, amount_minor=amount_minor, min_minor=500, max_minor=50000)
        _, idem, data = self._request(
            "POST",
            f"/cards/{urllib.parse.quote(clean_id, safe='')}/recharge",
            auth=True,
            body={"amount_minor": minor},
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}

    def recharge_card_safe(
        self,
        card_id: str,
        *,
        amount_usd: Optional[float] = None,
        amount_minor: Optional[int] = None,
        idempotency_key: Optional[str] = None,
        verify_by_listing: bool = True,
    ) -> Dict[str, Any]:
        """Recharge an active card while preserving Idempotency-Key across HTTP 202 reconciling_uncertain."""
        clean_id = _assert_safe_id(card_id, "card_id")
        minor = _resolve_minor_amount(amount_usd=amount_usd, amount_minor=amount_minor, min_minor=500, max_minor=50000)
        stable_key = _normalize_idempotency_key(idempotency_key)

        status_code, _, data = self._request(
            "POST",
            f"/cards/{urllib.parse.quote(clean_id, safe='')}/recharge",
            auth=True,
            body={"amount_minor": minor},
            idempotency_key=stable_key,
            allow_uncertain_202=True,
        )

        if not _is_reconciling_uncertain(status_code, data):
            return {
                "status": (data or {}).get("status", "settled"),
                "uncertain": False,
                "idempotency_key": stable_key,
                "card_id": clean_id,
                "data": data,
            }

        matched_card = None
        if verify_by_listing:
            try:
                cards_payload = self.list_cards()
                cards = cards_payload.get("cards") if isinstance(cards_payload, dict) else []
                if isinstance(cards, list):
                    for candidate in cards:
                        if isinstance(candidate, dict) and (
                            candidate.get("card_id") == clean_id or candidate.get("id") == clean_id
                        ):
                            matched_card = candidate
                            break
                if _is_card_settled_for_key(matched_card, clean_id, stable_key):
                    return {
                        "status": "settled",
                        "uncertain": False,
                        "reconciled_via": "cards_lookup",
                        "idempotency_key": stable_key,
                        "card_id": clean_id,
                        "card": matched_card,
                        "data": data,
                    }
            except SubRailError:
                pass

        return {
            "status": "reconciling_uncertain",
            "uncertain": True,
            "idempotency_key": stable_key,
            "card_id": clean_id,
            "card": matched_card,
            "data": data,
            "resolution_hint": (
                "HTTP 202 reconciling_uncertain: preserve this exact idempotency_key and inspect "
                "GET /v1/cards before retrying; NEVER rotate Idempotency-Key."
            ),
        }

    def freeze_card(self, card_id: str, *, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        clean_id = _assert_safe_id(card_id, "card_id")
        _, idem, data = self._request(
            "POST",
            f"/cards/{urllib.parse.quote(clean_id, safe='')}/freeze",
            auth=True,
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}

    def unfreeze_card(self, card_id: str, *, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        clean_id = _assert_safe_id(card_id, "card_id")
        _, idem, data = self._request(
            "POST",
            f"/cards/{urllib.parse.quote(clean_id, safe='')}/unfreeze",
            auth=True,
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}

    def reclaim_card(self, card_id: str, *, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        clean_id = _assert_safe_id(card_id, "card_id")
        _, idem, data = self._request(
            "POST",
            f"/cards/{urllib.parse.quote(clean_id, safe='')}/reclaim",
            auth=True,
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}

    def create_direct_fulfillment(
        self,
        *,
        sku_code: str,
        credential: str,
        payment_region: Optional[str] = None,
        auto_cancel_renewal: bool = True,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean_sku = _assert_safe_id(sku_code, "sku_code")
        if not isinstance(credential, str) or not credential.strip():
            raise SubRailError("credential is required for direct fulfillment.", code="VALIDATION_ERROR")
        body: Dict[str, Any] = {
            "sku_code": clean_sku,
            "credential": credential,
            "auto_cancel_renewal": bool(auto_cancel_renewal),
        }
        if payment_region:
            body["payment_region"] = payment_region.strip()
        _, idem, data = self._request(
            "POST",
            "/fulfillments/direct",
            auth=True,
            body=body,
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}

    def create_inventory_order(
        self,
        *,
        sku_code: str,
        quantity: int = 1,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean_sku = _assert_safe_id(sku_code, "sku_code")
        if isinstance(quantity, bool) or not isinstance(quantity, int) or quantity < 1 or quantity > 50:
            raise SubRailError("quantity must be an integer between 1 and 50.", code="VALIDATION_ERROR")
        _, idem, data = self._request(
            "POST",
            "/inventory/orders",
            auth=True,
            body={"sku_code": clean_sku, "quantity": quantity},
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}

    def get_order(self, order_id: str) -> Dict[str, Any]:
        clean_id = _assert_safe_id(order_id, "order_id")
        _, _, data = self._request("GET", f"/orders/{urllib.parse.quote(clean_id, safe='')}", auth=True)
        return data or {}

    def wait_for_order(
        self,
        order_id: str,
        *,
        timeout_sec: float = 30.0,
        interval_sec: float = 0.5,
        terminal_states: Iterable[str] = DEFAULT_TERMINAL_ORDER_STATES,
    ) -> Dict[str, Any]:
        clean_id = _assert_safe_id(order_id, "order_id")
        terminals = {str(s).lower() for s in terminal_states}
        deadline = time.monotonic() + timeout_sec

        while True:
            order = self.get_order(clean_id)
            state = str(order.get("status") or order.get("state") or "").lower()
            if state in terminals:
                return order
            if time.monotonic() >= deadline:
                raise SubRailError(
                    f"Timed out waiting for order {clean_id} (last state: {state or 'unknown'}).",
                    code="WAIT_TIMEOUT",
                    retryable=True,
                    data=order,
                )
            time.sleep(interval_sec)

    def create_redemption(
        self,
        *,
        order_id: Optional[str] = None,
        sku_code: Optional[str] = None,
        brand_name: Optional[str] = None,
        hosted_skin: Optional[str] = None,
        locale: str = "en",
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        if not order_id and not sku_code:
            raise SubRailError("Provide order_id or sku_code to create a redemption link.", code="VALIDATION_ERROR")
        body: Dict[str, Any] = {"locale": locale}
        if order_id:
            body["order_id"] = _assert_safe_id(order_id, "order_id")
        if sku_code:
            body["sku_code"] = _assert_safe_id(sku_code, "sku_code")
        if brand_name:
            body["brand_name"] = str(brand_name)[:80]
        if hosted_skin:
            body["hosted_skin"] = str(hosted_skin)[:40]
        _, idem, data = self._request(
            "POST",
            "/redemptions",
            auth=True,
            body=body,
            idempotency_key=idempotency_key,
        )
        return {**(data or {}), "idempotency_key": idem}
