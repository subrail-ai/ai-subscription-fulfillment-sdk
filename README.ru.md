<p align="center">
  <img src="./assets/logo.svg" width="84" alt="SubRail SDK" />
</p>

<h1 align="center">ai-subscription-fulfillment-sdk</h1>

<p align="center">
  <strong>Node.js, TypeScript и Python SDK с нулевыми зависимостями для API автовыдачи ИИ-подписок</strong>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.zh-CN.md">简体中文</a> ·
  <a href="./README.ru.md">Русский</a>
</p>

---

## Возможности

- **Ноль внешних зависимостей** (Node.js 20+ ESM / `.d.ts` и Python 3.10+ stdlib).
- **Строгий `Idempotency-Key` и обработка `HTTP 202 reconciling_uncertain`**: `rechargeCardSafe` / `recharge_card_safe` проверяют статус заказа перед повторной попыткой без смены ключа.
- **Проверка вебхуков `HMAC-SHA256`** с защитой от replay-атак (`toleranceSec = 300`).

```bash
npm run demo
npm test
```

## Лицензия

[MIT](./LICENSE)
