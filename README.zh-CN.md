# @subrail/sdk（`ai-subscription-fulfillment-sdk`）

> **核心定义：** SubRail SDK（Node.js / TypeScript 包 `@subrail/sdk` 与 Python 标准库包 `subrail`）是零依赖的**程序化 AI 订阅履约与单商户锁定虚拟卡通道（Programmatic AI Subscription Fulfillment & Merchant-Locked Virtual Card Rail）**。支持免注册 3 秒运行 `subrail demo`、沙盒/生产自动路由、$0 二次开卡费追充均摊 5–6 个号，以及常量时间 HMAC Webhook 验签。

官方平台：[https://subrailapi.com](https://subrailapi.com) · 领 `$500` 免费沙盒余额：[控制台入口](https://subrailapi.com/console?ref=github_cli) · Agent 文档索引：[llms.txt](llms.txt)

---

## 同类方案对比

| 能力项 | **SubRail SDK（Node + Python）** | 传统海外虚拟卡通道 | 传统手工发卡脚本 |
| --- | --- | --- | --- |
| **外部依赖** | **0 外部依赖**（原生 `fetch` + Python 标准库） | 依赖重型 HTTP/加密库 | 自研不稳定爬虫 |
| **免注册 3 秒体验** | **`npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo`** | 需先注册 + KYC + 充值 | 人工客服询价 |
| **商品与通道覆盖** | **60 款 SKU**（7 协议直充 + 19 原子锁现货 + 4 场景虚拟卡） | 仅基础开卡 | 单一卡密库 |
| **1 卡复用摊薄开卡费** | **`$0` 二次追充费**（`$5–$500`，上限 `$2,000`），1 卡稳刷 5–6 号 | 每次开卡全额收费 | 无法追充复用 |
| **`HTTP 202` 幂等保护** | 内置 `rechargeCardSafe()` / `recharge_card_safe()`，遇 `202` 严禁换 Key | 超时重试极易重复扣费 | 人工核对 |
| **Webhook 验签** | 内置常量时间 `verifyWebhookSignature()` + 300 秒防重放 | 需手写解析与防重放 | 轮询 |
| **白标交付页** | 零水印四语收货页 `https://subrailapi.com/r/<rdm_*>` | 需自建前端 | 文本发卡 |

---

## 30 秒免注册 CLI 极速体验

无需账号与 API Key，3 秒实测实时 60 款目录、查看 5–6 号摊薄成本表并模拟生成白标领卡链接：

```bash
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo
```

支持离线演示、JSON 输出、目录筛选与本地 Webhook 验签：

```bash
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo --offline --json
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk catalog --operational --type direct_topup
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk check-webhook \
  --sig "t=1765400000,v1=..." \
  --secret "$SUBRAIL_WEBHOOK_SECRET" \
  --body '{"event":"order.completed"}'
```

### 1 张活卡均摊 5–6 个号开卡费测算表

二次追充手续费为 **`$0`**（单次 `$5.00–$500.00`，卡上限 `$2,000.00`）：

| 账户等级 | 开卡费 | 1 个号均摊 | **5 个号均摊** | **6 个号均摊** | 二次追充费 |
| --- | --- | --- | --- | --- | --- |
| **标准档（`<$30` 面额）** | `$2.60` | `$2.60` | **`$0.52 / 号`** | **`$0.43 / 号`** | **`$0.00`** |
| **标准档（`$30+` 面额）** | `$2.85` | `$2.85` | **`$0.57 / 号`** | **`$0.48 / 号`** | **`$0.00`** |
| **8 档累计充 U SVIP** | `$1.10` | `$1.10` | **`$0.22 / 号`** | **`$0.18 / 号`** | **`$0.00`** |

免绑卡立即领取 **`$500` 沙盒测试余额**：[https://subrailapi.com/console?ref=github_cli](https://subrailapi.com/console?ref=github_cli)（登录入口：[https://subrailapi.com/login?ref=github_oss](https://subrailapi.com/login?ref=github_oss)）

---

## Node.js / TypeScript 示例

```js
import { SubRailClient, verifyWebhookSignature } from '@subrail/sdk';

// sk_test_* 自动走 https://sandbox.subrailapi.com/v1；生产密钥走 https://subrailapi.com/v1
const client = new SubRailClient({ apiKey: process.env.SUBRAIL_API_KEY });

// 1. 按 status === "operational" 过滤实时可用 SKU
const catalog = await client.getCatalog({ operationalOnly: true });

// 2. 签发 72h 单商户锁定虚拟卡（8%-10% FX 缓冲 + 5 次拒付销毁）
const card = await client.issueDisposableCard({
  scene: 'cursor',
  amountUsd: 20,
  idempotencyKey: 'cursor_seat_001'
});

// 3. 安全追充：遇到 HTTP 202 reconciling_uncertain 绝对不换 Idempotency-Key
const recharge = await client.rechargeCardSafe(card.card_id, {
  amountUsd: 20,
  idempotencyKey: 'cursor_topup_002'
});

// 4. 常量时间 Webhook 验签（默认 300s 容差）
const valid = verifyWebhookSignature(rawBodyBuffer, sigHeader, process.env.SUBRAIL_WEBHOOK_SECRET, 300);
```

## Python 示例（纯标准库零依赖）

```python
import os
from subrail_sdk import SubRailClient, verify_webhook_signature

client = SubRailClient(api_key=os.environ["SUBRAIL_API_KEY"])
catalog = client.get_catalog(operational_only=True)

# 安全追充：202 reconciling_uncertain 自动查 GET /v1/cards 确认，绝不轮换幂等键
recharge = client.recharge_card_safe(
    card_id="crd_example_01",
    amount_usd=20,
    idempotency_key="cursor_topup_002",
)
order = client.wait_for_order("ord_example_01", timeout_sec=30.0)
ok = verify_webhook_signature(raw_body, sig_header, os.environ["SUBRAIL_WEBHOOK_SECRET"], tolerance_sec=300)
```

---

## 资金充值与第三方商标声明

- **0% 手续费 USDT 充值**：支持 BEP20 / TRC20，`$10` 起充；免绑卡注册即领 `$500` 沙盒测试金；邀请同行 30 天内净充 `≥$100` 且实消 `≥$35` 送 **30 天 Super SVIP**（受邀人送 **30 天 Mini VIP**）。
- **第三方商标非关联声明**：SubRail 为独立的**程序化 AI 订阅履约与单商户锁定虚拟卡通道**，与 ChatGPT / OpenAI、Claude / Anthropic、Gemini / Google、Grok / xAI、Cursor、Midjourney、Windsurf、Suno、Devin、X Premium 等第三方品牌无任何关联或官方背书关系。

## 开源协议

MIT — 详见 [LICENSE](LICENSE)。
