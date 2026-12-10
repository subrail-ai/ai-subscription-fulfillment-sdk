#!/usr/bin/env node
import fs from 'node:fs';
import {
  SubRailClient,
  calculateCardAmortization,
  redactSecrets,
  verifyWebhookSignatureDetailed
} from '../src/index.mjs';

const CLI_VERSION = '1.0.0';
const CONSOLE_SIGNUP_URL = 'https://subrailapi.com/console?ref=github_cli';
const LOGIN_SIGNUP_URL = 'https://subrailapi.com/login?ref=github_oss';

const OFFLINE_SNAPSHOT = {
  catalog: {
    total: 60,
    skus: [
      { sku_code: 'GPT_PLUS_1M', fulfillment_type: 'direct_topup', protocol: 'chatgpt', wholesale_minor: 1820, status: 'operational', name: 'ChatGPT Plus 1M Direct' },
      { sku_code: 'CLD_PRO_1M', fulfillment_type: 'direct_topup', protocol: 'claude', wholesale_minor: 2550, status: 'operational', name: 'Claude Pro 1M Direct' },
      { sku_code: 'GRK_SUPER_1M', fulfillment_type: 'direct_topup', protocol: 'grok', wholesale_minor: 3530, status: 'operational', name: 'SuperGrok 1M Direct' },
      { sku_code: 'GEM_PRO_1M', fulfillment_type: 'direct_topup', protocol: 'gemini', wholesale_minor: 2430, status: 'operational', name: 'Gemini AI Pro 1M Direct' },
      { sku_code: 'HRM_PRO_1M', fulfillment_type: 'direct_topup', protocol: 'hermes', wholesale_minor: 2550, status: 'operational', name: 'Nous Hermes Pro 1M Direct' },
      { sku_code: 'DVN_CORE_1M', fulfillment_type: 'direct_topup', protocol: 'devin', wholesale_minor: 2550, status: 'operational', name: 'Devin Core 1M Direct' },
      { sku_code: 'XPM_BASIC_1M', fulfillment_type: 'direct_topup', protocol: 'xprem', wholesale_minor: 390, status: 'maintenance', name: 'X Premium Basic (Sandbox Only)' },
      { sku_code: 'AI_VCARD_CURSOR_20', fulfillment_type: 'disposable_card', protocol: 'cursor', wholesale_minor: 2000, status: 'operational', name: 'Cursor Pro 72h Virtual Card ($20)' },
      { sku_code: 'AI_VCARD_MJ_30', fulfillment_type: 'disposable_card', protocol: 'midjourney', wholesale_minor: 3000, status: 'operational', name: 'Midjourney Standard 72h Virtual Card ($30)' },
      { sku_code: 'INV_GPT_PLUS_SHARED_1M', fulfillment_type: 'inventory', protocol: 'chatgpt', wholesale_minor: 690, status: 'operational', name: 'ChatGPT Plus Atomic Inventory Slot (30d)' }
    ],
    summary_counts: {
      total: 60,
      direct_topup: 37,
      inventory: 19,
      disposable_card: 4,
      operational: 35
    }
  },
  channels: {
    online_count: 6,
    total_protocols: 7,
    total_skus: 37,
    inventory_ready_skus: 19,
    channels: [
      { id: 'chatgpt', code: 'GPT', name: 'ChatGPT Plus / Team', status: 'operational', p95_ms: 1720 },
      { id: 'claude', code: 'CLD', name: 'Claude Pro / Max', status: 'operational', p95_ms: 1930 },
      { id: 'grok', code: 'GRK', name: 'SuperGrok / X AI', status: 'operational', p95_ms: 1620 },
      { id: 'gemini', code: 'GEM', name: 'Gemini AI Pro / Ultra', status: 'operational', p95_ms: 2070 },
      { id: 'hermes', code: 'HRM', name: 'Nous Hermes Pro', status: 'operational', p95_ms: 1410 },
      { id: 'devin', code: 'DVN', name: 'Devin Core / Team', status: 'operational', p95_ms: 1980 },
      { id: 'xprem', code: 'XPM', name: 'X Premium+', status: 'maintenance', p95_ms: 1850 }
    ]
  },
  vcard_charge: {
    dry_run: true,
    ok: true,
    card_id: 'crd_dry_cursor_72h',
    masked_pan: '4865-····-····-7402',
    bin6: '4865xx',
    amount_minor: 2000,
    limit_minor: 2200,
    fx_buffer_pct: 10,
    open_fee_minor: 260,
    strict_merchant_domain: 'cursor.com',
    auto_reclaim_hours: 72,
    balance_deducted_minor: 0
  },
  whitelabel_redeem: {
    dry_run: true,
    ok: true,
    redemption_token: 'rdm_dry_wl_72h_9f3c2a',
    hosted_url: 'https://subrailapi.com/r/rdm_dry_wl_72h_9f3c2a',
    watermark_free: true,
    secret_exposure: 'none (sk_* strictly server-side)',
    balance_deducted_minor: 0
  }
};

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (token === '-h') {
      flags.help = true;
    } else if (token === '-v') {
      flags.version = true;
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function summarizeCatalog(catalog) {
  const skus = Array.isArray(catalog?.skus) ? catalog.skus : [];
  if (catalog?.summary_counts) {
    return catalog.summary_counts;
  }
  return {
    total: catalog?.total ?? skus.length,
    direct_topup: skus.filter((s) => s.fulfillment_type === 'direct_topup').length,
    inventory: skus.filter((s) => s.fulfillment_type === 'inventory').length,
    disposable_card: skus.filter((s) => s.fulfillment_type === 'disposable_card').length,
    operational: skus.filter((s) => s.status === 'operational').length
  };
}

function printHelp() {
  process.stdout.write(
    [
      `subrail v${CLI_VERSION} — Programmatic AI Subscription Fulfillment & Merchant-Locked Virtual Card Rail`,
      '',
      'Usage:',
      '  npx -y github:subrail-ai/ai-subscription-fulfillment-sdk demo [--offline] [--json]',
      '  subrail catalog [--operational] [--type direct_topup|inventory|disposable_card] [--protocol <name>] [--offline] [--json]',
      '  subrail check-webhook --sig "<t=...,v1=...>" --secret "<secret>" (--body "<json>" | --file path) [--tolerance 300] [--json]',
      '',
      'Options:',
      '  --offline          Use built-in offline telemetry snapshot instead of live HTTPS calls',
      '  --json             Emit machine-readable JSON output',
      '  --base-url <url>   Override SubRail API base URL',
      '  -h, --help         Show help',
      '  -v, --version      Show version',
      '',
      `Claim $500 free sandbox balance: ${CONSOLE_SIGNUP_URL}`,
      ''
    ].join('\n')
  );
}

async function runDemo(flags) {
  const offlineFlag = Boolean(flags.offline);
  const baseUrl = typeof flags['base-url'] === 'string' ? flags['base-url'] : '';
  const client = new SubRailClient({ baseUrl, timeoutMs: 6000 });
  const amortization = calculateCardAmortization();

  let sourceMode = offlineFlag ? 'offline_snapshot' : 'live_public_api';
  let catalog;
  let channels;
  let vcardDryRun;
  let redeemDryRun;
  let fallbackReason = null;

  if (offlineFlag) {
    catalog = OFFLINE_SNAPSHOT.catalog;
    channels = OFFLINE_SNAPSHOT.channels;
    vcardDryRun = OFFLINE_SNAPSHOT.vcard_charge;
    redeemDryRun = OFFLINE_SNAPSHOT.whitelabel_redeem;
  } else {
    try {
      [catalog, channels, vcardDryRun, redeemDryRun] = await Promise.all([
        client.getCatalog(),
        client.getChannels(),
        client.showcaseDryRun({ action: 'vcard_charge', scene: 'cursor' }),
        client.showcaseDryRun({ action: 'whitelabel_redeem', scene: 'cursor', skuCode: 'AI_VCARD_CURSOR_20' })
      ]);
    } catch (err) {
      sourceMode = 'offline_snapshot_fallback';
      fallbackReason = redactSecrets(err?.message || String(err));
      catalog = OFFLINE_SNAPSHOT.catalog;
      channels = OFFLINE_SNAPSHOT.channels;
      vcardDryRun = OFFLINE_SNAPSHOT.vcard_charge;
      redeemDryRun = OFFLINE_SNAPSHOT.whitelabel_redeem;
    }
  }

  const catalogSummary = summarizeCatalog(catalog);
  const channelList = Array.isArray(channels?.channels) ? channels.channels : [];
  const liveProtocols = channelList.filter((c) => c.status === 'operational').map((c) => c.id);
  const sandboxOnlyProtocols = channelList.filter((c) => c.status !== 'operational').map((c) => c.id);

  const payload = {
    mode: sourceMode,
    offline_snapshot: sourceMode !== 'live_public_api',
    ...(fallbackReason ? { fallback_reason: fallbackReason } : {}),
    catalog_summary: {
      ...catalogSummary,
      live_protocols: liveProtocols,
      sandbox_only_protocols: sandboxOnlyProtocols
    },
    card_amortization_table: amortization,
    dry_run_virtual_card: {
      card_id: vcardDryRun.card_id,
      masked_pan: vcardDryRun.masked_pan,
      strict_merchant_domain: vcardDryRun.strict_merchant_domain,
      fx_buffer_pct: vcardDryRun.fx_buffer_pct,
      auto_reclaim_hours: vcardDryRun.auto_reclaim_hours,
      balance_deducted_minor: vcardDryRun.balance_deducted_minor ?? 0
    },
    dry_run_whitelabel_redeem: {
      hosted_url: redeemDryRun.hosted_url,
      redemption_token: redeemDryRun.redemption_token,
      watermark_free: redeemDryRun.watermark_free,
      balance_deducted_minor: redeemDryRun.balance_deducted_minor ?? 0
    },
    sandbox_signup_url: CONSOLE_SIGNUP_URL,
    oss_login_url: LOGIN_SIGNUP_URL
  };

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  const lines = [
    '========================================================================',
    ' SubRail — Programmatic AI Subscription Fulfillment & Virtual Card Rail',
    '========================================================================',
    `Source: ${sourceMode === 'live_public_api' ? 'Live Public API (https://subrailapi.com/v1)' : `Offline Snapshot (${sourceMode})`}`,
    '',
    '[1] 60-SKU Live Fulfillment Catalog Summary (Key-Free)',
    `    Total SKUs: ${catalogSummary.total} | Operational Now: ${catalogSummary.operational}`,
    `    Direct Top-Up SKUs: ${catalogSummary.direct_topup} (7 protocols: ${liveProtocols.join(', ')} live; ${sandboxOnlyProtocols.join(', ') || 'none'} sandbox-only)`,
    `    Atomic-Lock Inventory SKUs: ${catalogSummary.inventory} | Virtual Card Scenes: ${catalogSummary.disposable_card}`,
    '',
    '[2] 1 Active Virtual Card Amortized Across 5-6 Accounts ($0 Recharge Fee)',
    '    Tier                     | Open Fee | 1 Account | 5 Accounts | 6 Accounts',
    '    -------------------------+----------+-----------+------------+-----------',
    ...amortization.tiers.map(
      (t) =>
        `    ${t.tier.padEnd(24)} | $${t.openFeeUsd.toFixed(2).padEnd(7)} | $${t.perAccount1.toFixed(2).padEnd(8)} | $${t.perAccount5.toFixed(2).padEnd(9)} | $${t.perAccount6.toFixed(2)}`
    ),
    '    Note: Secondary recharge is $0 fee ($5.00-$500.00/top-up, $2,000.00 card cap).',
    '    Rule: On HTTP 202 reconciling_uncertain, NEVER rotate Idempotency-Key.',
    '',
    '[3] Zero-Registration Dry-Run White-Label & Card Output ($0.00 Deducted)',
    `    Card Mask: ${vcardDryRun.masked_pan} | Merchant Lock: ${vcardDryRun.strict_merchant_domain} | 72h Auto-Reclaim`,
    `    Redeem Link: ${redeemDryRun.hosted_url} (Zero-Watermark 4-Language Hosted Page)`,
    `    Balance Deducted: $0.00`,
    '',
    '[4] Claim $500 Free Sandbox Test Balance (No Card Required)',
    `    --> ${CONSOLE_SIGNUP_URL}`,
    ''
  ];

  process.stdout.write(`${lines.join('\n')}\n`);
}

async function runCatalog(flags) {
  const operationalOnly = Boolean(flags.operational);
  const fulfillmentType = typeof flags.type === 'string' ? flags.type : undefined;
  const protocol = typeof flags.protocol === 'string' ? flags.protocol : undefined;
  const baseUrl = typeof flags['base-url'] === 'string' ? flags['base-url'] : '';

  let catalog;
  if (flags.offline) {
    const skus = OFFLINE_SNAPSHOT.catalog.skus.filter((s) => {
      if (operationalOnly && s.status !== 'operational') return false;
      if (fulfillmentType && fulfillmentType !== 'all' && s.fulfillment_type !== fulfillmentType) return false;
      if (protocol && s.protocol !== protocol.toLowerCase()) return false;
      return true;
    });
    catalog = { total: OFFLINE_SNAPSHOT.catalog.total, offline_snapshot: true, skus };
  } else {
    const client = new SubRailClient({ baseUrl, timeoutMs: 8000 });
    catalog = await client.getCatalog({ operationalOnly, fulfillmentType, protocol });
  }

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(catalog, null, 2)}\n`);
    return;
  }

  process.stdout.write(`Matched ${catalog.skus.length} of ${catalog.total} SKUs:\n`);
  for (const sku of catalog.skus) {
    const price = Number.isFinite(sku.wholesale_minor) ? `$${(sku.wholesale_minor / 100).toFixed(2)}` : 'N/A';
    process.stdout.write(`- ${sku.sku_code} [${sku.status}] ${sku.fulfillment_type} (${sku.protocol}) ${price} — ${sku.name}\n`);
  }
}

async function runCheckWebhook(flags) {
  const sig = typeof flags.sig === 'string' ? flags.sig : '';
  const secret = typeof flags.secret === 'string' ? flags.secret : '';
  const tolerance = flags.tolerance !== undefined ? Number(flags.tolerance) : 300;
  let rawBody;
  if (typeof flags.file === 'string') {
    rawBody = fs.readFileSync(flags.file);
  } else if (typeof flags.body === 'string') {
    rawBody = flags.body;
  } else {
    throw new Error('Provide --body "<raw_json>" or --file <path> to verify webhook signature.');
  }

  const result = verifyWebhookSignatureDetailed(rawBody, sig, secret, tolerance);
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`Webhook signature valid=${result.valid} (reason=${result.reason})\n`);
  }
  process.exitCode = result.valid ? 0 : 1;
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  if (flags.version) {
    process.stdout.write(`${CLI_VERSION}\n`);
    return;
  }
  if (flags.help || positionals.length === 0) {
    if (positionals.length === 0 && !flags.help) {
      await runDemo(flags);
      return;
    }
    printHelp();
    return;
  }

  const cmd = positionals[0];
  if (cmd === 'demo') {
    await runDemo(flags);
  } else if (cmd === 'catalog') {
    await runCatalog(flags);
  } else if (cmd === 'check-webhook') {
    await runCheckWebhook(flags);
  } else {
    process.stderr.write(`Unknown command "${cmd}". Run "subrail --help" for usage.\n`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  process.stderr.write(`Error: ${redactSecrets(err?.message || String(err))}\n`);
  process.exitCode = 1;
});
