<p align="center">
  <img src="./assets/logo.svg" width="84" alt="SubRail SDK" />
</p>

<h1 align="center">ai-subscription-fulfillment-sdk</h1>

<p align="center">
  <strong>Zero-Dependency Node.js, TypeScript &amp; Python SDK + CLI for AI Subscription Fulfillment &amp; Virtual Cards</strong><br/>
  <sub>零依赖 Node.js / TS / Python 双语言 SDK · 固定 Idempotency-Key 防重 · Webhook HMAC 恒定时间验签 · 202 状态机对账</sub>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.zh-CN.md">简体中文</a> ·
  <a href="./README.ru.md">Русский</a> ·
  <a href="./src/index.d.ts">TypeScript Types</a> ·
  <a href="./python/subrail_sdk/client.py">Python Client</a> ·
  <a href="./llms.txt">llms.txt</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A520.0%20ESM-111827?style=flat-square" alt="Node 20+" />
  <img src="https://img.shields.io/badge/Python-%E2%89%A53.10%20Stdlib-1D4ED8?style=flat-square" alt="Python 3.10+" />
  <img src="https://img.shields.io/badge/Dependencies-Zero-16A34A?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/License-MIT-475569?style=flat-square" alt="MIT License" />
</p>

---

## Overview

**`@subrail/sdk`** (`ai-subscription-fulfillment-sdk`) provides lightweight, dependency-free Node.js (ESM + `.d.ts`) and Python SDKs plus a diagnostic CLI (`subrail`) targeting the SubRail programmatic fulfillment API (`https://subrailapi.com/v1` and `https://sandbox.subrailapi.com/v1`).

When used alongside [`ai-auto-recharge-faka-plugin`](https://github.com/subrail-ai/ai-auto-recharge-faka-plugin), this package powers optional managed fulfillment (`FULFILLMENT_PROVIDER=subrail`) and HMAC webhook signature verification (`verifyWebhookSignature` / `verify_webhook_signature`).

---

## Features & Engineering Guarantees

- **Zero Runtime Dependencies**: Uses native `fetch` and `node:crypto` on Node.js 20+, and standard library `urllib` / `hmac` on Python 3.10+.
- **Mandatory `Idempotency-Key` Enforcement**: Every mutating write requires an idempotency key and enforces strict `HTTP 202 reconciling_uncertain` invariants (never rotates keys on uncertain settlement responses).
- **Safe Card Reuse Primitives**: Helpers (`rechargeCardSafe` / `recharge_card_safe` and `calculateCardAmortization`) enforce `$5–$500` recharge bounds and track per-account open-fee amortization (`$0` secondary recharge fee across 5–6 accounts).
- **Constant-Time Webhook Verification**: Implements `t=<unix>,v1=<hex_hmac_sha256>` verification with configurable replay tolerance (`default 300s`).
- **Browser Key Guard**: Refuses client-side browser instantiation if `sk_*` keys appear in non-server environments.

---

## Quick Start

### Install Official Packages

```bash
# Node.js / TypeScript
npm install @subrail/sdk

# Python
pip install subrail
```

### CLI Showcase (Key-Free Public Demo)

```bash
# Run instantly without installing or signing up:
npx -y -p @subrail/sdk subrail demo

# Or clone and run local tests:
git clone https://github.com/subrail-ai/ai-subscription-fulfillment-sdk.git
cd ai-subscription-fulfillment-sdk
npm run demo
npm test
```

Need a sandbox API key? Claim **$500 free test credits (`sk_test_*`)** with email sign-up (no card required): <https://subrailapi.com/login?lang=en&utm_source=github_sdk>

### Node.js / TypeScript

```js
import { SubRailClient, verifyWebhookSignature } from '@subrail/sdk';

const client = new SubRailClient({ apiKey: process.env.SUBRAIL_API_KEY });

// 1. Query operational catalog SKUs
const catalog = await client.listCatalog();

// 2. Direct top-up with deterministic Idempotency-Key
const order = await client.fulfillDirect({
  skuCode: 'GPT_PLUS_1M',
  credentialPayload: process.env.BUYER_SESSION_JSON,
  idempotencyKey: 'store_order_9901'
});

// 3. Issue or safely recharge a 72h merchant-locked virtual card
const card = await client.issueVirtualCard({
  scene: 'cursor',
  amountUsd: 22,
  idempotencyKey: 'card_open_cursor_01'
});

// Reuse active card with $0 secondary open fee across 5-6 accounts
const recharged = await client.rechargeCardSafe(card.id, {
  amountUsd: 22,
  idempotencyKey: 'card_recharge_cursor_02'
});

// 4. Verify incoming webhook callback
const valid = verifyWebhookSignature(rawBodyBuffer, req.headers['x-subrail-signature'], process.env.SUBRAIL_WEBHOOK_SECRET);
```

### Python

```python
import os
from subrail_sdk import SubRailClient, verify_webhook_signature

client = SubRailClient(api_key=os.environ["SUBRAIL_API_KEY"])
catalog = client.list_catalog()
card = client.issue_virtual_card(scene="cursor", amount_usd=22, idempotency_key="card_open_cursor_01")
```

Run Python tests:

```bash
cd python
python -m unittest discover -s tests
```

## License

[MIT](./LICENSE)
