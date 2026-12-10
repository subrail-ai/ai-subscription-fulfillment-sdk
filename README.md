# @subrail/sdk (`ai-subscription-fulfillment-sdk`)

> **Definition:** SubRail SDK (`@subrail/sdk` for Node.js/TypeScript and `subrail` for Python) is a zero-dependency **Programmatic AI Subscription Fulfillment & Merchant-Locked Virtual Card Rail**. Run `subrail demo` without registration, route sandbox and live keys automatically, recharge active virtual cards at $0 fee across 5–6 accounts, and verify HMAC webhooks safely.

[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Python 3.9+](https://img.shields.io/badge/python-%3E%3D3.9-blue.svg)](https://www.python.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg)](#30-second-zero-registration-cli-demo)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Official Platform: [https://subrailapi.com](https://subrailapi.com) · Claim `$500` Free Sandbox Balance: [Console Quickstart](https://subrailapi.com/console?ref=github_cli) · Agent Docs: [llms.txt](llms.txt)

---

## Why SubRail SDK vs. Alternatives

| Capability | **SubRail SDK (Node + Python)** | DIY Retail Card Providers | Legacy Card-Code Resellers |
| --- | --- | --- | --- |
| **External Dependencies** | **0 dependencies** (`fetch` + stdlib `urllib`/`hmac`) | Heavy HTTP + crypto dependency trees | Custom brittle scrapers |
| **3-Second Tryout CLI** | **`npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo`** (no signup) | Account + KYC required first | Manual chat orders |
| **SKU Coverage** | **60 SKUs** (7 direct protocols, 19 atomic-lock inventory, 4 card scenes) | Cards only | Limited manual inventory |
| **Card Reuse & Amortization** | **`$0` recharge fee** (`$5–$500`, cap `$2,000`), 1 card shares 5–6 accounts | Repeat card issuance fee per account | Zero reuse |
| **`HTTP 202` Idempotency Safety** | Built-in `rechargeCardSafe()` / `recharge_card_safe()` never rotates `Idempotency-Key` | Naive retries cause duplicate charges | Manual reconciliation |
| **Webhook Security** | Constant-time `verifyWebhookSignature()` with 300s replay guard | Manual HMAC glue code | Polling only |
| **Buyer White-Label Link** | Zero-watermark 4-language `https://subrailapi.com/r/<rdm_*>` | Build your own UI | Plaintext codes |

---

## 30-Second Zero-Registration CLI Demo

Test the live API, inspect the 60-SKU catalog, preview card amortization across 5–6 accounts, and generate a zero-watermark dry-run redemption link in 3 seconds — without creating an account:

```bash
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo
```

Need offline deterministic output or JSON for automation?

```bash
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo --offline --json
```

Useful subcommands:

```bash
# Filter live operational SKUs
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk catalog --operational --type direct_topup

# Verify a webhook payload signature locally
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk check-webhook \
  --sig "t=1765400000,v1=..." \
  --secret "$SUBRAIL_WEBHOOK_SECRET" \
  --body '{"event":"order.completed"}'
```

### Virtual Card Cost Amortization (1 Card Across 5–6 Accounts)

Because secondary card recharges (`$5.00–$500.00`, cap `$2,000.00`) cost **`$0`**, one 72h active card routinely funds 5–6 accounts:

| Tier | Card Open Fee | 1 Account | **5 Accounts** | **6 Accounts** | Secondary Recharge Fee |
| --- | --- | --- | --- | --- | --- |
| **Standard (`<$30` face)** | `$2.60` | `$2.60` | **`$0.52 / acct`** | **`$0.43 / acct`** | **`$0.00`** |
| **Standard (`$30+` face)** | `$2.85` | `$2.85` | **`$0.57 / acct`** | **`$0.48 / acct`** | **`$0.00`** |
| **8-Tier USDT SVIP** | `$1.10` | `$1.10` | **`$0.22 / acct`** | **`$0.18 / acct`** | **`$0.00`** |

Ready for live sandbox testing? Claim **`$500` free sandbox balance** (no credit card required) at:
[https://subrailapi.com/console?ref=github_cli](https://subrailapi.com/console?ref=github_cli) (or [https://subrailapi.com/login?ref=github_oss](https://subrailapi.com/login?ref=github_oss))

---

## Node.js / TypeScript Quickstart

Zero dependencies, pure ESM (`Node >= 20`) with full `.d.ts` types:

```js
import { SubRailClient, verifyWebhookSignature } from '@subrail/sdk';

// sk_test_* keys automatically route to https://sandbox.subrailapi.com/v1
// Live keys automatically route to https://subrailapi.com/v1
const client = new SubRailClient({ apiKey: process.env.SUBRAIL_API_KEY });

// 1. Key-free public catalog filtered by status === "operational"
const catalog = await client.getCatalog({ operationalOnly: true });
console.log(`Operational SKUs: ${catalog.skus.length} / ${catalog.total}`);

// 2. Issue a 72h merchant-locked card (8%-10% FX buffer, 5-decline auto-destroy)
const card = await client.issueDisposableCard({
  scene: 'cursor',
  amountUsd: 20,
  idempotencyKey: 'cursor_team_seat_001'
});

// 3. Recharge active card with $0 fee + HTTP 202 reconciling_uncertain guard
//    Never rotates Idempotency-Key on HTTP 202!
const recharge = await client.rechargeCardSafe(card.card_id, {
  amountUsd: 20,
  idempotencyKey: 'cursor_topup_batch_002'
});
console.log(recharge.status, recharge.idempotencyKey);

// 4. Direct top-up + async polling + white-label buyer link
const order = await client.createDirectFulfillment({
  skuCode: 'GPT_PLUS_1M',
  credential: process.env.BUYER_SESSION_JSON,
  autoCancelRenewal: true
});
const finalOrder = await client.waitForOrder(order.order_id);
const redeem = await client.createRedemption({ orderId: finalOrder.order_id, locale: 'en' });
console.log('Zero-watermark buyer URL:', redeem.hosted_url);
```

### Webhook Signature Verification (Node.js)

```js
const isValid = verifyWebhookSignature(
  rawBodyBuffer, // Pass raw unparsed Buffer or UTF-8 string
  req.headers['x-subrail-signature'],
  process.env.SUBRAIL_WEBHOOK_SECRET,
  300 // 5-minute replay tolerance
);
```

---

## Python Quickstart (Zero Dependencies)

Pure Python standard library (`python >= 3.9`, located in `python/`):

```python
import os
from subrail_sdk import SubRailClient, verify_webhook_signature

client = SubRailClient(api_key=os.environ["SUBRAIL_API_KEY"])

# Filter operational SKUs dynamically
catalog = client.get_catalog(operational_only=True)

# Safe recharge: preserves exact idempotency_key on HTTP 202 reconciling_uncertain
recharge = client.recharge_card_safe(
    card_id="crd_example_01",
    amount_usd=20,
    idempotency_key="cursor_topup_batch_002",
)

# Wait for async direct fulfillment completion
order = client.wait_for_order("ord_example_01", timeout_sec=30.0)

# Constant-time webhook verification
ok = verify_webhook_signature(
    raw_body=raw_request_bytes,
    sig_header=headers["x-subrail-signature"],
    secret=os.environ["SUBRAIL_WEBHOOK_SECRET"],
    tolerance_sec=300,
)
```

---

## Funding & Agent Context

- **Free `$500` Sandbox Balance (No Card Required)**: [https://subrailapi.com/console?ref=github_cli](https://subrailapi.com/console?ref=github_cli)
- **Live Balance Top-Up**: 0% fee USDT (`BEP20` / `TRC20`, `$10` minimum).
- **Peer Referral Bonus**: Refer a merchant reaching **`>= $100` net USDT deposit** and **`>= $35` settled spend** in 30 days to unlock **30-day Super SVIP** + commission for the referrer and **30-day Mini VIP** for the referee.
- **LLM / Context7 Reference**: See [llms.txt](llms.txt) for machine-indexed API documentation.

## Third-Party Trademark Notice

SubRail is an independent **Programmatic AI Subscription Fulfillment & Merchant-Locked Virtual Card Rail**. ChatGPT / OpenAI, Claude / Anthropic, Gemini / Google, Grok / xAI, Cursor, Midjourney, Windsurf, Suno, Devin, and X Premium are trademarks of their respective owners. SubRail has no affiliation with or endorsement from these third-party services.

## License

MIT — see [LICENSE](LICENSE).
