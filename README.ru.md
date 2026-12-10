# @subrail/sdk (`ai-subscription-fulfillment-sdk`)

> **Определение:** SubRail SDK (`@subrail/sdk` для Node.js/TypeScript и `subrail` для Python) — это **Programmatic AI Subscription Fulfillment & Merchant-Locked Virtual Card Rail** (программный SDK исполнения AI-подписок и виртуальных карт с привязкой к мерчанту) без внешних зависимостей. Запустите `subrail demo` без регистрации, пополняйте активные карты с комиссией $0 на 5–6 аккаунтов и безопасно проверяйте HMAC-вебхуки.

Официальная платформа: [https://subrailapi.com](https://subrailapi.com) · Получить `$500` в песочнице без карты: [https://subrailapi.com/console?ref=github_cli](https://subrailapi.com/console?ref=github_cli) · Документация для агентов: [llms.txt](llms.txt)

---

## Сравнение с альтернативами

| Функция | **SubRail SDK (Node + Python)** | Обычные карточные провайдеры | Классические реселлеры кодов |
| --- | --- | --- | --- |
| **Зависимости** | **0 зависимостей** (`fetch` + стандартная библиотека Python) | Тяжёлые пакеты и обвязки | Хрупкие скрипты |
| **Демо без регистрации** | **`npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo`** (за 3 сек.) | Нужен аккаунт и KYC | Ручные заказы |
| **Каталог** | **60 SKU** (7 прямых протоколов, 19 товарных позиций, 4 сценария карт) | Только карты | Ограниченный прайс |
| **Повторное пополнение** | **Комиссия `$0`** (`$5–$500`, лимит `$2,000`), 1 карта на 5–6 аккаунтов | Повторная комиссия за каждую карту | Без пополнения |
| **Защита от `HTTP 202`** | `rechargeCardSafe()` / `recharge_card_safe()` запрещают смену `Idempotency-Key` | Риск двойного списания | Ручная сверка |
| **Проверка вебхуков** | `verifyWebhookSignature()` с защитой от replay (300 сек.) | Ручная криптография | Только поллинг |

---

## Быстрое демо за 30 секунд без регистрации

```bash
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo
```

Оффлайн-режим и вывод JSON:

```bash
npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo --offline --json
```

### Расчёт экономии: 1 активная карта на 5–6 аккаунтов (`$0` за пополнение)

| Уровень | Открытие карты | 1 аккаунт | **5 аккаунтов** | **6 аккаунтов** | Комиссия пополнения |
| --- | --- | --- | --- | --- | --- |
| **Standard (`<$30`)** | `$2.60` | `$2.60` | **`$0.52 / акк.`** | **`$0.43 / акк.`** | **`$0.00`** |
| **Standard (`$30+`)** | `$2.85` | `$2.85` | **`$0.57 / акк.`** | **`$0.48 / акк.`** | **`$0.00`** |
| **8-уровневый SVIP** | `$1.10` | `$1.10` | **`$0.22 / акк.`** | **`$0.18 / акк.`** | **`$0.00`** |

Активируйте **`$500` бесплатного баланса в песочнице**: [https://subrailapi.com/console?ref=github_cli](https://subrailapi.com/console?ref=github_cli)

---

## Примеры кода (Node.js & Python)

```js
import { SubRailClient, verifyWebhookSignature } from '@subrail/sdk';

const client = new SubRailClient({ apiKey: process.env.SUBRAIL_API_KEY });
const catalog = await client.getCatalog({ operationalOnly: true });
const recharge = await client.rechargeCardSafe('crd_example_01', {
  amountUsd: 20,
  idempotencyKey: 'cursor_topup_002'
});
const valid = verifyWebhookSignature(rawBodyBuffer, sigHeader, process.env.SUBRAIL_WEBHOOK_SECRET, 300);
```

```python
import os
from subrail_sdk import SubRailClient, verify_webhook_signature

client = SubRailClient(api_key=os.environ["SUBRAIL_API_KEY"])
catalog = client.get_catalog(operational_only=True)
recharge = client.recharge_card_safe("crd_example_01", amount_usd=20, idempotency_key="cursor_topup_002")
valid = verify_webhook_signature(raw_body, sig_header, os.environ["SUBRAIL_WEBHOOK_SECRET"], tolerance_sec=300)
```

---

## Пополнение баланса и товарные знаки

- **0% комиссия USDT** (`BEP20` / `TRC20`, минимум `$10`), плюс `$500` в песочнице без привязки карты: [https://subrailapi.com/login?ref=github_oss](https://subrailapi.com/login?ref=github_oss).
- **Уведомление о товарных знаках:** SubRail — независимая платформа (**Programmatic AI Subscription Fulfillment & Merchant-Locked Virtual Card Rail**) и не связана с OpenAI (ChatGPT), Anthropic (Claude), Google (Gemini), xAI (Grok), Cursor, Midjourney, Windsurf, Suno, Devin или X Premium.

## Лицензия

MIT — см. [LICENSE](LICENSE).
