export const PUBLIC_BASE_URL: string;
export const SANDBOX_BASE_URL: string;
export const LIVE_BASE_URL: string;
export const DEFAULT_TERMINAL_ORDER_STATES: Set<string>;

export type CardScene = 'cursor' | 'midjourney' | 'windsurf' | 'suno';
export type FulfillmentType = 'direct_topup' | 'inventory' | 'disposable_card';
export type DryRunAction =
  | 'vcard_charge'
  | 'vcard_cross_merchant_block'
  | 'direct_preflight'
  | 'sandbox_step'
  | 'whitelabel_redeem';

export interface CatalogSku {
  sku_code: string;
  fulfillment_type: FulfillmentType;
  protocol: string;
  protocol_code?: string;
  name: string;
  wholesale_minor: number;
  currency: string;
  p95_ms?: number;
  credential_hint?: string;
  auto_cancel_renewal_supported?: boolean;
  boundary_note?: string;
  status: 'operational' | 'maintenance' | string;
}

export interface CatalogResponse {
  total: number;
  skus: CatalogSku[];
}

export interface AmortizationTierRow {
  tier: string;
  openFeeUsd: number;
  perAccount1: number;
  perAccount5: number;
  perAccount6: number;
}

export interface CardAmortizationSummary {
  rechargeFeeUsd: number;
  rechargeMinUsd: number;
  rechargeMaxUsd: number;
  cardCapUsd: number;
  tiers: AmortizationTierRow[];
}

export interface WebhookVerificationDetails {
  valid: boolean;
  reason: string;
  timestamp?: number;
}

export interface SubRailClientOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SafeRechargeResult {
  status: string;
  uncertain: boolean;
  reconciledVia?: string;
  idempotencyKey: string;
  cardId: string;
  card?: Record<string, unknown> | null;
  data: Record<string, unknown>;
  resolutionHint?: string;
}

export class SubRailError extends Error {
  status: number;
  code: string;
  requestId: string | null;
  retryable: boolean;
  idempotencyKey: string | null;
  data: unknown;
  constructor(
    message: string,
    options?: {
      status?: number;
      code?: string;
      requestId?: string | null;
      retryable?: boolean;
      idempotencyKey?: string | null;
      data?: unknown;
    }
  );
}

export class SubRailReconcilingError extends SubRailError {}

export function classifyApiKey(rawKey?: string): { present: boolean; mode: 'test' | 'live' | 'unknown' | 'none' };
export function resolveBaseUrl(apiKey?: string, explicitBaseUrl?: string): string;
export function redactSecrets(input: string): string;
export function redactValue<T>(value: T): T;
export function calculateCardAmortization(): CardAmortizationSummary;
export function signWebhookPayload(rawBody: string | Buffer, secret: string, timestampSec?: number): string;
export function verifyWebhookSignatureDetailed(
  rawBody: string | Buffer,
  sigHeader: string,
  secret: string,
  toleranceSec?: number,
  nowSec?: number
): WebhookVerificationDetails;
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  sigHeader: string,
  secret: string,
  toleranceSec?: number,
  nowSec?: number
): boolean;

export class SubRailClient {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  constructor(options?: SubRailClientOptions);

  getCatalog(options?: { operationalOnly?: boolean; fulfillmentType?: FulfillmentType | 'all'; protocol?: string }): Promise<CatalogResponse>;
  getChannels(): Promise<Record<string, unknown>>;
  getBinRecommendation(scene: CardScene): Promise<Record<string, unknown>>;
  getSla(): Promise<Record<string, unknown>>;
  showcaseDryRun(options?: { action?: DryRunAction; scene?: CardScene; skuCode?: string }): Promise<Record<string, unknown>>;

  getBalance(): Promise<Record<string, unknown>>;
  listCards(options?: { scene?: CardScene; status?: string }): Promise<Record<string, unknown>>;
  issueDisposableCard(options: {
    scene: CardScene;
    amountUsd?: number;
    amountMinor?: number;
    note?: string;
    idempotencyKey?: string;
  }): Promise<Record<string, unknown>>;
  rechargeCard(
    cardId: string,
    options: { amountUsd?: number; amountMinor?: number; idempotencyKey?: string }
  ): Promise<Record<string, unknown>>;
  rechargeCardSafe(
    cardId: string,
    options: { amountUsd?: number; amountMinor?: number; idempotencyKey?: string; verifyByListing?: boolean }
  ): Promise<SafeRechargeResult>;
  freezeCard(cardId: string, options?: { idempotencyKey?: string }): Promise<Record<string, unknown>>;
  unfreezeCard(cardId: string, options?: { idempotencyKey?: string }): Promise<Record<string, unknown>>;
  reclaimCard(cardId: string, options?: { idempotencyKey?: string }): Promise<Record<string, unknown>>;
  createDirectFulfillment(options: {
    skuCode: string;
    credential: string;
    paymentRegion?: string;
    autoCancelRenewal?: boolean;
    idempotencyKey?: string;
  }): Promise<Record<string, unknown>>;
  createInventoryOrder(options: { skuCode: string; quantity?: number; idempotencyKey?: string }): Promise<Record<string, unknown>>;
  getOrder(orderId: string): Promise<Record<string, unknown>>;
  waitForOrder(
    orderId: string,
    options?: { timeoutMs?: number; intervalMs?: number; terminalStates?: Set<string> | string[]; signal?: AbortSignal }
  ): Promise<Record<string, unknown>>;
  createRedemption(options: {
    orderId?: string;
    skuCode?: string;
    brandName?: string;
    hostedSkin?: string;
    locale?: 'zh-CN' | 'en' | 'zh' | 'ru' | 'es';
    idempotencyKey?: string;
  }): Promise<Record<string, unknown>>;
}
