import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  LIVE_BASE_URL,
  SANDBOX_BASE_URL,
  SubRailClient,
  SubRailError,
  SubRailReconcilingError,
  calculateCardAmortization,
  redactSecrets,
  resolveBaseUrl,
  signWebhookPayload,
  verifyWebhookSignature,
  verifyWebhookSignatureDetailed
} from '../src/index.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function makeSyntheticKey(mode, suffix = 'js_test') {
  return ['sk', mode, suffix].join('_');
}

async function startMockApi() {
  const requests = [];
  const replayedByKey = new Map();
  let orderPolls = 0;

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? JSON.parse(raw) : null;
    const url = new URL(req.url, 'http://localhost');
    const idem = req.headers['idempotency-key'] || null;
    requests.push({ method: req.method, pathname: url.pathname, idem, headers: req.headers, body });

    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    if (req.method === 'GET' && url.pathname === '/v1/catalog') {
      return send(200, {
        total: 2,
        skus: [
          { sku_code: 'GPT_PLUS_1M', status: 'operational', fulfillment_type: 'direct_topup', protocol: 'chatgpt', wholesale_minor: 1820 },
          { sku_code: 'XPM_BASIC_1M', status: 'maintenance', fulfillment_type: 'direct_topup', protocol: 'xprem', wholesale_minor: 390 }
        ]
      });
    }

    if (req.method === 'GET' && url.pathname === '/v1/cards') {
      return send(200, {
        cards: [
          {
            card_id: 'crd_settled_by_lookup',
            status: 'active_scene_locked',
            last_idempotency_key: 'fixed_lookup_key_01',
            last_recharge_status: 'settled'
          },
          {
            card_id: 'crd_still_uncertain',
            status: 'active_scene_locked'
          }
        ]
      });
    }

    if (req.method === 'GET' && url.pathname === '/v1/orders/ord_async_01') {
      orderPolls += 1;
      if (orderPolls < 2) {
        return send(200, { order_id: 'ord_async_01', status: 'processing' });
      }
      return send(200, { order_id: 'ord_async_01', status: 'completed', delivery: { ok: true } });
    }

    if (req.method === 'GET' && url.pathname === '/v1/orders/ord_echo_secret') {
      return send(500, {
        error_code: 'UPSTREAM_ERR',
        message: `Echoing ${req.headers.authorization || ''}`
      });
    }

    if (req.method === 'POST' && url.pathname === '/v1/cards/disposable') {
      if (idem && replayedByKey.has(idem)) {
        return send(200, { ...replayedByKey.get(idem), idempotency_replayed: true });
      }
      const created = { card_id: 'crd_node_01', scene: body.scene, amount_minor: body.amount_minor };
      if (idem) replayedByKey.set(idem, created);
      return send(201, { ...created, idempotency_replayed: false });
    }

    if (req.method === 'POST' && url.pathname === '/v1/cards/crd_settled_by_lookup/recharge') {
      return send(202, { status: 'reconciling_uncertain', code: 'reconciling_uncertain' });
    }

    if (req.method === 'POST' && url.pathname === '/v1/cards/crd_still_uncertain/recharge') {
      return send(202, { status: 'reconciling_uncertain', code: 'reconciling_uncertain' });
    }

    return send(404, { error_code: 'NOT_FOUND' });
  });

  await new Promise((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  return {
    baseUrl: `http://localhost:${address.port}/v1`,
    requests,
    getOrderPolls: () => orderPolls,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('Routing and secret redaction behave correctly for sandbox and live keys', async (t) => {
  const mock = await startMockApi();
  t.after(() => mock.close());

  const testKey = makeSyntheticKey('test', 'node_route_01');
  const liveKey = makeSyntheticKey('live', 'node_route_02');
  assert.equal(resolveBaseUrl(testKey), SANDBOX_BASE_URL);
  assert.equal(resolveBaseUrl(liveKey), LIVE_BASE_URL);
  assert.equal(redactSecrets(`Bearer ${testKey} / ${liveKey}`), 'Bearer [REDACTED_API_KEY] / [REDACTED_API_KEY]');

  const client = new SubRailClient({ apiKey: testKey, baseUrl: mock.baseUrl });
  await assert.rejects(
    () => client.getOrder('ord_echo_secret'),
    (err) => {
      assert.ok(err instanceof SubRailError);
      assert.ok(!err.message.includes(testKey));
      return true;
    }
  );
});

test('Idempotency replay and HTTP 202 reconciling_uncertain non-rotation protection', async (t) => {
  const mock = await startMockApi();
  t.after(() => mock.close());

  const client = new SubRailClient({
    apiKey: makeSyntheticKey('test', 'idem_01'),
    baseUrl: mock.baseUrl
  });

  const first = await client.issueDisposableCard({
    scene: 'cursor',
    amountUsd: 20,
    idempotencyKey: 'fixed_node_key_1'
  });
  const second = await client.issueDisposableCard({
    scene: 'cursor',
    amountUsd: 20,
    idempotencyKey: 'fixed_node_key_1'
  });
  assert.equal(first.card_id, 'crd_node_01');
  assert.equal(second.idempotency_replayed, true);

  // Direct rechargeCard throws SubRailReconcilingError carrying preserved idempotencyKey
  await assert.rejects(
    () => client.rechargeCard('crd_still_uncertain', { amountUsd: 25, idempotencyKey: 'keep_node_key_2' }),
    (err) => {
      assert.ok(err instanceof SubRailReconcilingError);
      assert.equal(err.status, 202);
      assert.equal(err.idempotencyKey, 'keep_node_key_2');
      return true;
    }
  );

  // rechargeCardSafe verifies settlement via GET /v1/cards without rotating key
  const reconciled = await client.rechargeCardSafe('crd_settled_by_lookup', {
    amountUsd: 25,
    idempotencyKey: 'fixed_lookup_key_01'
  });
  assert.equal(reconciled.status, 'settled');
  assert.equal(reconciled.reconciledVia, 'cards_lookup');
  assert.equal(reconciled.idempotencyKey, 'fixed_lookup_key_01');

  // When still uncertain, rechargeCardSafe never sends a second POST or rotated key
  const uncertain = await client.rechargeCardSafe('crd_still_uncertain', {
    amountUsd: 25,
    idempotencyKey: 'keep_node_key_3'
  });
  assert.equal(uncertain.status, 'reconciling_uncertain');
  assert.equal(uncertain.uncertain, true);
  assert.equal(uncertain.idempotencyKey, 'keep_node_key_3');

  const rechargePosts = mock.requests.filter(
    (r) => r.method === 'POST' && r.pathname === '/v1/cards/crd_still_uncertain/recharge'
  );
  assert.deepEqual(
    rechargePosts.map((r) => r.idem),
    ['keep_node_key_2', 'keep_node_key_3']
  );
});

test('waitForOrder polling, catalog filtering, and amortization calculator', async (t) => {
  const mock = await startMockApi();
  t.after(() => mock.close());

  const client = new SubRailClient({
    apiKey: makeSyntheticKey('test', 'orders_01'),
    baseUrl: mock.baseUrl
  });

  const cat = await client.getCatalog({ operationalOnly: true });
  assert.equal(cat.skus.length, 1);
  assert.equal(cat.skus[0].sku_code, 'GPT_PLUS_1M');

  const completed = await client.waitForOrder('ord_async_01', { timeoutMs: 3000, intervalMs: 15 });
  assert.equal(completed.status, 'completed');
  assert.ok(mock.getOrderPolls() >= 2);

  const amort = calculateCardAmortization();
  assert.equal(amort.rechargeFeeUsd, 0);
  assert.equal(amort.tiers[0].perAccount5, 0.52);
  assert.equal(amort.tiers[2].perAccount5, 0.22);
});

test('verifyWebhookSignature performs constant-time HMAC-SHA256 verification and replay protection', () => {
  const secret = 'test_webhook_signing_secret_001';
  const rawBody = Buffer.from('{"event":"order.completed","order_id":"ord_01"}', 'utf8');
  const now = 1765400000;
  const sigHeader = signWebhookPayload(rawBody, secret, now);

  assert.equal(verifyWebhookSignature(rawBody, sigHeader, secret, 300, now + 45), true);
  assert.equal(verifyWebhookSignature(rawBody.toString('utf8'), sigHeader, secret, 300, now + 45), true);

  // Tampered body fails
  assert.equal(verifyWebhookSignature('{"event":"tampered"}', sigHeader, secret, 300, now + 45), false);

  // Expired timestamp fails
  const expired = verifyWebhookSignatureDetailed(rawBody, sigHeader, secret, 300, now + 301);
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'timestamp_outside_tolerance');

  // Invalid hex length / non-hex rejected safely without throwing
  assert.equal(verifyWebhookSignature(rawBody, `t=${now},v1=deadbeef`, secret, 300, now), false);

  // Multiple v1 signatures (secret rotation)
  const rotatedHeader = `${sigHeader},v1=${'a'.repeat(64)}`;
  assert.equal(verifyWebhookSignature(rawBody, rotatedHeader, secret, 300, now), true);
});

test('CLI demo --offline --json, catalog --offline, and check-webhook work cleanly', async () => {
  const cliPath = path.join(REPO_ROOT, 'bin', 'subrail.mjs');

  const demoOut = await execFileAsync(process.execPath, [cliPath, 'demo', '--offline', '--json'], {
    cwd: REPO_ROOT
  });
  const demoJson = JSON.parse(demoOut.stdout);
  assert.equal(demoJson.offline_snapshot, true);
  assert.equal(demoJson.catalog_summary.total, 60);
  assert.equal(demoJson.card_amortization_table.rechargeFeeUsd, 0);
  assert.equal(demoJson.card_amortization_table.tiers[0].perAccount5, 0.52);
  assert.equal(demoJson.card_amortization_table.tiers[2].perAccount5, 0.22);
  assert.equal(demoJson.dry_run_whitelabel_redeem.watermark_free, true);
  assert.equal(demoJson.sandbox_signup_url, 'https://subrailapi.com/console?ref=github_cli');

  // Human-readable output check
  const textDemo = await execFileAsync(process.execPath, [cliPath, 'demo', '--offline'], {
    cwd: REPO_ROOT
  });
  assert.match(textDemo.stdout, /\$0\.52/);
  assert.match(textDemo.stdout, /\$0\.22/);
  assert.match(textDemo.stdout, /https:\/\/subrailapi\.com\/console\?ref=github_cli/);

  // check-webhook CLI command
  const nowSec = Math.floor(Date.now() / 1000);
  const bodyStr = '{"event":"card.reclaimed"}';
  const secret = 'cli_webhook_secret_test';
  const sig = signWebhookPayload(bodyStr, secret, nowSec);
  const webhookOut = await execFileAsync(
    process.execPath,
    [cliPath, 'check-webhook', '--sig', sig, '--secret', secret, '--body', bodyStr, '--json'],
    { cwd: REPO_ROOT }
  );
  assert.equal(JSON.parse(webhookOut.stdout).valid, true);
});
