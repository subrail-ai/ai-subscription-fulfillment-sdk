import crypto from 'node:crypto';

export const PUBLIC_BASE_URL = 'https://subrailapi.com/v1';
export const SANDBOX_BASE_URL = 'https://sandbox.subrailapi.com/v1';
export const LIVE_BASE_URL = 'https://subrailapi.com/v1';

const API_KEY_MODE_RE = /^sk_(test|live)_[A-Za-z0-9_-]*$/;
const SECRET_PATTERN_RE = /\b(?:sk_(?:test|live)_[A-Za-z0-9_-]+)\b/gi;
const BEARER_PATTERN_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const HEX_SIG_RE = /^[0-9a-f]{64}$/i;

export const DEFAULT_TERMINAL_ORDER_STATES = new Set([
  'completed',
  'succeeded',
  'fulfilled',
  'failed',
  'rejected',
  'cancelled',
  'canceled',
  'expired',
  'refunded'
]);

export function classifyApiKey(rawKey) {
  const key = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!key) {
    return { present: false, mode: 'none' };
  }
  const match = API_KEY_MODE_RE.exec(key);
  if (match) {
    return { present: true, mode: match[1] };
  }
  return { present: true, mode: 'unknown' };
}

export function resolveBaseUrl(apiKey, explicitBaseUrl) {
  if (typeof explicitBaseUrl === 'string' && explicitBaseUrl.trim()) {
    return explicitBaseUrl.trim().replace(/\/+$/, '');
  }
  const info = classifyApiKey(apiKey);
  if (info.mode === 'test') {
    return SANDBOX_BASE_URL;
  }
  return LIVE_BASE_URL;
}

export function redactSecrets(input) {
  if (typeof input !== 'string') {
    return input;
  }
  return input
    .replace(SECRET_PATTERN_RE, '[REDACTED_API_KEY]')
    .replace(BEARER_PATTERN_RE, '$1[REDACTED_TOKEN]');
}

export function redactValue(value, seen = new WeakSet()) {
  if (typeof value === 'string') {
    return redactSecrets(value);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (/^(authorization|api[_-]?key|x-api-key|secret)$/i.test(k) && typeof v === 'string') {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactValue(v, seen);
    }
  }
  return out;
}

export class SubRailError extends Error {
  constructor(message, { status = 0, code = 'SUBRAIL_ERROR', requestId = null, retryable = false, idempotencyKey = null, data = null } = {}) {
    super(redactSecrets(String(message || 'SubRail request failed')));
    this.name = 'SubRailError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryable = Boolean(retryable);
    this.idempotencyKey = idempotencyKey;
    this.data = redactValue(data);
  }
}

export class SubRailReconcilingError extends SubRailError {
  constructor(message, options = {}) {
    super(message, { ...options, status: options.status ?? 202, code: options.code ?? 'reconciling_uncertain', retryable: true });
    this.name = 'SubRailReconcilingError';
  }
}

function normalizeIdempotencyKey(rawKey) {
  if (rawKey === undefined || rawKey === null || rawKey === '') {
    return `sr_${crypto.randomUUID()}`;
  }
  if (typeof rawKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(rawKey.trim())) {
    throw new SubRailError('idempotencyKey must be 1-128 characters matching [A-Za-z0-9._:-].', {
      code: 'VALIDATION_ERROR'
    });
  }
  return rawKey.trim();
}

function assertSafeId(value, name) {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value.trim())) {
    throw new SubRailError(`${name} must be a non-empty identifier matching [A-Za-z0-9._:-].`, {
      code: 'VALIDATION_ERROR'
    });
  }
  return value.trim();
}

function resolveMinorAmount({ amountUsd, amountMinor, minMinor = 1, maxMinor = 200000 }) {
  let minor;
  if (amountMinor !== undefined && amountMinor !== null) {
    if (!Number.isInteger(amountMinor)) {
      throw new SubRailError('amountMinor must be an integer in USD cents.', { code: 'VALIDATION_ERROR' });
    }
    minor = amountMinor;
  } else if (amountUsd !== undefined && amountUsd !== null) {
    if (typeof amountUsd !== 'number' || !Number.isFinite(amountUsd)) {
      throw new SubRailError('amountUsd must be a finite USD number.', { code: 'VALIDATION_ERROR' });
    }
    minor = Math.round(amountUsd * 100);
  } else {
    throw new SubRailError('Provide amountUsd or amountMinor.', { code: 'VALIDATION_ERROR' });
  }

  if (minor < minMinor || minor > maxMinor) {
    throw new SubRailError(
      `Amount $${(minor / 100).toFixed(2)} must be between $${(minMinor / 100).toFixed(2)} and $${(maxMinor / 100).toFixed(2)}.`,
      { code: 'VALIDATION_ERROR' }
    );
  }
  return minor;
}

export function calculateCardAmortization() {
  const tiers = [
    { tier: 'Standard (<$30 face)', openFeeUsd: 2.6 },
    { tier: 'Standard ($30+ face)', openFeeUsd: 2.85 },
    { tier: '8-Tier USDT SVIP', openFeeUsd: 1.1 }
  ];
  return {
    rechargeFeeUsd: 0,
    rechargeMinUsd: 5,
    rechargeMaxUsd: 500,
    cardCapUsd: 2000,
    tiers: tiers.map((t) => ({
      tier: t.tier,
      openFeeUsd: Number(t.openFeeUsd.toFixed(2)),
      perAccount1: Number(t.openFeeUsd.toFixed(2)),
      perAccount5: Number((t.openFeeUsd / 5).toFixed(2)),
      perAccount6: Number((t.openFeeUsd / 6).toFixed(2))
    }))
  };
}

export function signWebhookPayload(rawBody, secret, timestampSec = Math.floor(Date.now() / 1000)) {
  if (typeof secret !== 'string' || !secret) {
    throw new SubRailError('Webhook signing secret is required.', { code: 'VALIDATION_ERROR' });
  }
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const signedPayload = Buffer.concat([Buffer.from(`${timestampSec}.`, 'utf8'), bodyBuf]);
  const digest = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

export function verifyWebhookSignatureDetailed(
  rawBody,
  sigHeader,
  secret,
  toleranceSec = 300,
  nowSec = Math.floor(Date.now() / 1000)
) {
  if (typeof secret !== 'string' || !secret) {
    return { valid: false, reason: 'missing_secret' };
  }
  if (typeof sigHeader !== 'string' || !sigHeader.trim()) {
    return { valid: false, reason: 'missing_signature_header' };
  }
  if (rawBody === undefined || rawBody === null) {
    return { valid: false, reason: 'missing_raw_body' };
  }

  let timestamp = null;
  const signatures = [];
  for (const part of sigHeader.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) {
      continue;
    }
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === 't' && /^\d+$/.test(v)) {
      timestamp = Number(v);
    } else if (k === 'v1' && HEX_SIG_RE.test(v)) {
      signatures.push(v.toLowerCase());
    }
  }

  if (timestamp === null || !Number.isFinite(timestamp)) {
    return { valid: false, reason: 'invalid_timestamp' };
  }
  if (signatures.length === 0) {
    return { valid: false, reason: 'missing_v1_signature' };
  }
  if (toleranceSec >= 0 && Math.abs(nowSec - timestamp) > toleranceSec) {
    return { valid: false, reason: 'timestamp_outside_tolerance', timestamp };
  }

  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), bodyBuf]);
  const expectedBuf = crypto.createHmac('sha256', secret).update(signedPayload).digest();

  for (const hexSig of signatures) {
    const providedBuf = Buffer.from(hexSig, 'hex');
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return { valid: true, reason: 'ok', timestamp };
    }
  }

  return { valid: false, reason: 'signature_mismatch', timestamp };
}

export function verifyWebhookSignature(rawBody, sigHeader, secret, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
  return verifyWebhookSignatureDetailed(rawBody, sigHeader, secret, toleranceSec, nowSec).valid;
}

function isReconcilingUncertainPayload(status, data) {
  return (
    status === 202 &&
    (data?.status === 'reconciling_uncertain' ||
      data?.state === 'reconciling_uncertain' ||
      data?.code === 'reconciling_uncertain' ||
      data?.error_code === 'reconciling_uncertain')
  );
}

function isCardSettledForKey(card, cardId, idempotencyKey) {
  if (!card || (card.card_id !== cardId && card.id !== cardId)) {
    return false;
  }
  if (card.last_idempotency_key === idempotencyKey && card.last_recharge_status === 'settled') {
    return true;
  }
  if (Array.isArray(card.recharges)) {
    return card.recharges.some(
      (entry) => entry?.idempotency_key === idempotencyKey && (entry?.status === 'settled' || entry?.status === 'completed')
    );
  }
  return false;
}

export class SubRailClient {
  constructor({ apiKey = '', baseUrl = '', timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new SubRailError('Global fetch API is unavailable; Node.js 20+ is required.');
    }
    this.apiKey = typeof apiKey === 'string' ? apiKey.trim() : '';
    this.explicitBaseUrl = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : '';
    this.baseUrl = resolveBaseUrl(this.apiKey, this.explicitBaseUrl);
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  async _request(method, path, { auth = false, body = undefined, query = undefined, idempotencyKey = undefined, allowUncertain202 = false } = {}) {
    const base = auth ? this.baseUrl : this.explicitBaseUrl || PUBLIC_BASE_URL;
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${base}${normalizedPath}`);
    if (query && typeof query === 'object') {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers = {
      Accept: 'application/json',
      'User-Agent': '@subrail/sdk/1.0.0'
    };

    if (auth) {
      if (!this.apiKey) {
        throw new SubRailError(
          'API key required for authenticated endpoint. Configure SUBRAIL_API_KEY (or obtain sk_test_* at https://subrailapi.com/login).',
          { code: 'API_KEY_REQUIRED' }
        );
      }
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    let resolvedIdempotencyKey = null;
    if (auth && method !== 'GET' && method !== 'HEAD') {
      resolvedIdempotencyKey = normalizeIdempotencyKey(idempotencyKey);
      headers['Idempotency-Key'] = resolvedIdempotencyKey;
    }

    const init = {
      method,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs)
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await this.fetchImpl(url.toString(), init);
    } catch (err) {
      throw new SubRailError(`Network error calling ${url.pathname}: ${err?.message || String(err)}`, {
        code: 'NETWORK_ERROR',
        retryable: true,
        idempotencyKey: resolvedIdempotencyKey
      });
    }

    const rawText = await response.text();
    let parsed = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { raw: redactSecrets(rawText) };
      }
    }
    const cleanData = redactValue(parsed);

    if (isReconcilingUncertainPayload(response.status, cleanData)) {
      if (allowUncertain202) {
        return {
          status: response.status,
          reconcilingUncertain: true,
          idempotencyKey: resolvedIdempotencyKey,
          data: cleanData
        };
      }
      throw new SubRailReconcilingError(
        cleanData?.message ||
          'HTTP 202 reconciling_uncertain: keep exact Idempotency-Key and query GET /v1/cards or GET /v1/orders/{id} before retrying.',
        {
          status: 202,
          code: 'reconciling_uncertain',
          requestId: cleanData?.request_id || null,
          idempotencyKey: resolvedIdempotencyKey,
          data: cleanData
        }
      );
    }

    if (!response.ok) {
      throw new SubRailError(cleanData?.message || `SubRail API HTTP ${response.status}`, {
        status: response.status,
        code: cleanData?.error_code || cleanData?.code || `HTTP_${response.status}`,
        requestId: cleanData?.request_id || null,
        retryable: Boolean(cleanData?.retryable),
        idempotencyKey: resolvedIdempotencyKey,
        data: cleanData
      });
    }

    return {
      status: response.status,
      reconcilingUncertain: false,
      idempotencyKey: resolvedIdempotencyKey,
      data: cleanData
    };
  }

  // ---- Key-Free Public Endpoints ----

  async getCatalog({ operationalOnly = false, fulfillmentType = undefined, protocol = undefined } = {}) {
    const res = await this._request('GET', '/catalog', { auth: false });
    const data = res.data || {};
    const skus = Array.isArray(data.skus) ? data.skus : [];
    const filtered = skus.filter((sku) => {
      if (operationalOnly && sku?.status !== 'operational') {
        return false;
      }
      if (fulfillmentType && fulfillmentType !== 'all' && sku?.fulfillment_type !== fulfillmentType) {
        return false;
      }
      if (protocol && String(sku?.protocol || '').toLowerCase() !== String(protocol).trim().toLowerCase()) {
        return false;
      }
      return true;
    });
    return {
      ...data,
      total: data.total ?? skus.length,
      skus: filtered
    };
  }

  async getChannels() {
    const res = await this._request('GET', '/telemetry/channels', { auth: false });
    return res.data;
  }

  async getBinRecommendation(scene) {
    const cleanScene = assertSafeId(scene, 'scene').toLowerCase();
    const res = await this._request('GET', '/telemetry/bins', {
      auth: false,
      query: { scene: cleanScene }
    });
    return res.data;
  }

  async getSla() {
    const res = await this._request('GET', '/telemetry/sla', { auth: false });
    return res.data;
  }

  async showcaseDryRun({ action = 'vcard_charge', scene = 'cursor', skuCode = undefined } = {}) {
    const res = await this._request('POST', '/public/showcase-dry-run', {
      auth: false,
      body: {
        action,
        ...(scene ? { scene } : {}),
        ...(skuCode ? { sku_code: skuCode } : {})
      }
    });
    return res.data;
  }

  // ---- Authenticated Endpoints ----

  async getBalance() {
    const res = await this._request('GET', '/balance', { auth: true });
    return res.data;
  }

  async listCards({ scene = undefined, status = undefined } = {}) {
    const res = await this._request('GET', '/cards', {
      auth: true,
      query: { scene, status }
    });
    return res.data;
  }

  async issueDisposableCard({ scene, amountUsd = undefined, amountMinor = undefined, note = undefined, idempotencyKey = undefined }) {
    const cleanScene = assertSafeId(scene, 'scene').toLowerCase();
    const minor = resolveMinorAmount({ amountUsd, amountMinor, minMinor: 100, maxMinor: 200000 });
    const res = await this._request('POST', '/cards/disposable', {
      auth: true,
      idempotencyKey,
      body: {
        scene: cleanScene,
        amount_minor: minor,
        ...(note ? { note: String(note).slice(0, 140) } : {})
      }
    });
    return {
      ...res.data,
      idempotencyKey: res.idempotencyKey
    };
  }

  async rechargeCard(cardId, { amountUsd = undefined, amountMinor = undefined, idempotencyKey = undefined }) {
    const cleanCardId = assertSafeId(cardId, 'cardId');
    const minor = resolveMinorAmount({ amountUsd, amountMinor, minMinor: 500, maxMinor: 50000 });
    const res = await this._request('POST', `/cards/${encodeURIComponent(cleanCardId)}/recharge`, {
      auth: true,
      idempotencyKey,
      body: { amount_minor: minor }
    });
    return {
      ...res.data,
      idempotencyKey: res.idempotencyKey
    };
  }

  /**
   * Recharge an active card safely with strict non-rotation on HTTP 202 reconciling_uncertain.
   * Never creates a new Idempotency-Key when upstream returns reconciling_uncertain;
   * checks GET /v1/cards first to see if settlement landed.
   */
  async rechargeCardSafe(
    cardId,
    { amountUsd = undefined, amountMinor = undefined, idempotencyKey = undefined, verifyByListing = true } = {}
  ) {
    const cleanCardId = assertSafeId(cardId, 'cardId');
    const minor = resolveMinorAmount({ amountUsd, amountMinor, minMinor: 500, maxMinor: 50000 });
    const stableKey = normalizeIdempotencyKey(idempotencyKey);

    const res = await this._request('POST', `/cards/${encodeURIComponent(cleanCardId)}/recharge`, {
      auth: true,
      idempotencyKey: stableKey,
      body: { amount_minor: minor },
      allowUncertain202: true
    });

    if (!res.reconcilingUncertain) {
      return {
        status: res.data?.status || 'settled',
        uncertain: false,
        idempotencyKey: stableKey,
        cardId: cleanCardId,
        data: res.data
      };
    }

    let matchedCard = null;
    if (verifyByListing) {
      try {
        const listRes = await this.listCards();
        const cards = Array.isArray(listRes?.cards) ? listRes.cards : Array.isArray(listRes) ? listRes : [];
        matchedCard = cards.find((c) => c?.card_id === cleanCardId || c?.id === cleanCardId) || null;
        if (isCardSettledForKey(matchedCard, cleanCardId, stableKey)) {
          return {
            status: 'settled',
            uncertain: false,
            reconciledVia: 'cards_lookup',
            idempotencyKey: stableKey,
            cardId: cleanCardId,
            card: matchedCard,
            data: res.data
          };
        }
      } catch {
        // Leave uncertain status intact without changing Idempotency-Key
      }
    }

    return {
      status: 'reconciling_uncertain',
      uncertain: true,
      idempotencyKey: stableKey,
      cardId: cleanCardId,
      card: matchedCard,
      data: res.data,
      resolutionHint:
        'HTTP 202 reconciling_uncertain: preserve this exact idempotencyKey and inspect GET /v1/cards before retrying; NEVER rotate Idempotency-Key.'
    };
  }

  async freezeCard(cardId, { idempotencyKey = undefined } = {}) {
    const cleanCardId = assertSafeId(cardId, 'cardId');
    const res = await this._request('POST', `/cards/${encodeURIComponent(cleanCardId)}/freeze`, {
      auth: true,
      idempotencyKey
    });
    return { ...res.data, idempotencyKey: res.idempotencyKey };
  }

  async unfreezeCard(cardId, { idempotencyKey = undefined } = {}) {
    const cleanCardId = assertSafeId(cardId, 'cardId');
    const res = await this._request('POST', `/cards/${encodeURIComponent(cleanCardId)}/unfreeze`, {
      auth: true,
      idempotencyKey
    });
    return { ...res.data, idempotencyKey: res.idempotencyKey };
  }

  async reclaimCard(cardId, { idempotencyKey = undefined } = {}) {
    const cleanCardId = assertSafeId(cardId, 'cardId');
    const res = await this._request('POST', `/cards/${encodeURIComponent(cleanCardId)}/reclaim`, {
      auth: true,
      idempotencyKey
    });
    return { ...res.data, idempotencyKey: res.idempotencyKey };
  }

  async createDirectFulfillment({
    skuCode,
    credential,
    paymentRegion = undefined,
    autoCancelRenewal = true,
    idempotencyKey = undefined
  }) {
    const cleanSku = assertSafeId(skuCode, 'skuCode');
    if (typeof credential !== 'string' || !credential.trim()) {
      throw new SubRailError('credential is required for direct fulfillment.', { code: 'VALIDATION_ERROR' });
    }
    const res = await this._request('POST', '/fulfillments/direct', {
      auth: true,
      idempotencyKey,
      body: {
        sku_code: cleanSku,
        credential,
        auto_cancel_renewal: autoCancelRenewal !== false,
        ...(paymentRegion ? { payment_region: String(paymentRegion).trim() } : {})
      }
    });
    return { ...res.data, idempotencyKey: res.idempotencyKey };
  }

  async createInventoryOrder({ skuCode, quantity = 1, idempotencyKey = undefined }) {
    const cleanSku = assertSafeId(skuCode, 'skuCode');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw new SubRailError('quantity must be an integer between 1 and 50.', { code: 'VALIDATION_ERROR' });
    }
    const res = await this._request('POST', '/inventory/orders', {
      auth: true,
      idempotencyKey,
      body: { sku_code: cleanSku, quantity }
    });
    return { ...res.data, idempotencyKey: res.idempotencyKey };
  }

  async getOrder(orderId) {
    const cleanOrderId = assertSafeId(orderId, 'orderId');
    const res = await this._request('GET', `/orders/${encodeURIComponent(cleanOrderId)}`, { auth: true });
    return res.data;
  }

  async waitForOrder(orderId, { timeoutMs = 30000, intervalMs = 500, terminalStates = DEFAULT_TERMINAL_ORDER_STATES, signal = undefined } = {}) {
    const cleanOrderId = assertSafeId(orderId, 'orderId');
    const started = Date.now();
    const terminals = terminalStates instanceof Set ? terminalStates : new Set(terminalStates);

    while (true) {
      if (signal?.aborted) {
        throw new SubRailError(`waitForOrder aborted for ${cleanOrderId}.`, { code: 'ABORTED' });
      }
      const order = await this.getOrder(cleanOrderId);
      const state = String(order?.status || order?.state || '').toLowerCase();
      if (terminals.has(state)) {
        return order;
      }
      if (Date.now() - started >= timeoutMs) {
        throw new SubRailError(`Timed out waiting for order ${cleanOrderId} (last state: ${state || 'unknown'}).`, {
          code: 'WAIT_TIMEOUT',
          retryable: true,
          data: order
        });
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  async createRedemption({
    orderId = undefined,
    skuCode = undefined,
    brandName = undefined,
    hostedSkin = undefined,
    locale = 'en',
    idempotencyKey = undefined
  }) {
    if (!orderId && !skuCode) {
      throw new SubRailError('Provide orderId or skuCode to create a redemption link.', { code: 'VALIDATION_ERROR' });
    }
    const res = await this._request('POST', '/redemptions', {
      auth: true,
      idempotencyKey,
      body: {
        locale,
        ...(orderId ? { order_id: assertSafeId(orderId, 'orderId') } : {}),
        ...(skuCode ? { sku_code: assertSafeId(skuCode, 'skuCode') } : {}),
        ...(brandName ? { brand_name: String(brandName).slice(0, 80) } : {}),
        ...(hostedSkin ? { hosted_skin: String(hostedSkin).slice(0, 40) } : {})
      }
    });
    return { ...res.data, idempotencyKey: res.idempotencyKey };
  }
}
