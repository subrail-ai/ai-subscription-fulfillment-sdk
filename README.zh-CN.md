<p align="center">
  <img src="./assets/logo.svg" width="84" alt="SubRail SDK" />
</p>

<h1 align="center">ai-subscription-fulfillment-sdk</h1>

<p align="center">
  <strong>零依赖 Node.js / TypeScript / Python 双语言接入 SDK 与终端调试 CLI</strong><br/>
  <sub>强幂等 `Idempotency-Key` · `HTTP 202` 异常状态防重发 · Webhook HMAC 恒定时间验签 · 虚拟卡均摊辅助函数</sub>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.zh-CN.md">简体中文</a> ·
  <a href="./README.ru.md">Русский</a>
</p>

---

## 简介

`@subrail/sdk` 提供纯零依赖的 Node.js / TypeScript 与 Python 客户端及 `subrail` CLI，用于在卡台后端、Telegram Bot 或自动化工作流中安全调用履约接口与校验 Webhook 签名。

## 核心工程能力

1. **零外部依赖**：Node 端仅用原生 `fetch` 与 `node:crypto`，Python 端仅用标准库 `urllib` 与 `hmac`。
2. **严格幂等与 202 对账状态机**：写操作强制校验 `Idempotency-Key`，遇到 `HTTP 202 reconciling_uncertain` 时抛出明确 `SubRailReconcilingError` 阻止盲目换 Key 重试（提供 `rechargeCardSafe` / `waitForOrder` 安全查询恢复）。
3. **恒定时间 Webhook 验签**：支持 `t=<unix>,v1=<hex>` 时间窗防重放与 `timingSafeEqual` 比对。
4. **防浏览器误用保护**：若在前端 DOM 环境下尝试实例化携带 `sk_*` 密钥的客户端，会立刻抛错拦截。

## 安装与快速开始

```bash
# Node.js / TypeScript 正式包
npm install @subrail/sdk

# Python 正式包
pip install subrail

# 免安装 3 秒命令行体验（无需 API Key）
npx -y -p @subrail/sdk subrail demo
```

免绑卡邮箱注册即可领 **$500 沙箱测试额度与 `sk_test_*` 密钥**：<https://subrailapi.com/login?utm_source=github_sdk>

## 本地测试与运行

```bash
# Node 演示与单元测试
npm run demo
npm test

# Python 单元测试
cd python
python -m unittest discover -s tests
```

## 开源协议

[MIT](./LICENSE)
