import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { EncryptedVault } from "../shared/vault.mjs";
import { AccountStore } from "../script/zh-account-store.mjs";
import { WeComStore } from "../dashboard/zh-wecom-store.mjs";
import {
  normalizeLogEntry,
  normalizeLogsPayload,
  createSseLogNormalizer,
} from "../dashboard/zh-gateway.mjs";

const require = createRequire(import.meta.url);

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rewards-zh-test-"));
}

test("EncryptedVault encrypts at rest and round-trips JSON", () => {
  const dir = tmpDir();
  const vault = new EncryptedVault({ dataDir: dir, filename: ".test.vault" });
  vault.write({ secret: "super-secret-password", count: 42 });

  const rawOnDisk = fs.readFileSync(path.join(dir, ".test.vault"), "utf8");
  assert.equal(rawOnDisk.includes("super-secret-password"), false, "Plaintext secret must never appear on disk");

  const loaded = vault.read(null);
  assert.deepEqual(loaded, { secret: "super-secret-password", count: 42 });
});

test("AccountStore merges env and vault accounts without leaking secrets", () => {
  const dir = tmpDir();
  const baseEnv = {
    ACCOUNT_1_EMAIL: "env1@outlook.com",
    ACCOUNT_1_PASSWORD: "env-password",
    ACCOUNT_1_GEO_LOCALE: "CN",
    ACCOUNT_1_LANG_CODE: "zh-CN",
  };
  const store = new AccountStore({ configDir: dir });

  const created = store.add(
    {
      email: "web2@outlook.com",
      password: "web-secret-password",
      totpSecret: "JBSWY3DPEHPK3PXP",
      geoLocale: "cn",
      langCode: "zh-CN",
    },
    baseEnv,
  );

  assert.equal(created.index, 2, "Vault account should take next free slot after env ACCOUNT_1");
  assert.equal(created.source, "vault");
  assert.equal(created.hasPassword, true);
  assert.equal(created.hasTotp, true);
  assert.equal("password" in created, false, "Sanitized response must not include password");
  assert.equal("totpSecret" in created, false, "Sanitized response must not include totpSecret");

  const merged = store.buildMergedEnv(baseEnv);
  assert.equal(merged.ACCOUNT_1_EMAIL, "env1@outlook.com");
  assert.equal(merged.ACCOUNT_2_EMAIL, "web2@outlook.com");
  assert.equal(merged.ACCOUNT_2_PASSWORD, "web-secret-password");
  assert.equal(merged.ACCOUNT_2_TOTP_SECRET, "JBSWY3DPEHPK3PXP");

  // Updating without password preserves existing encrypted password
  const updated = store.update(created.id, { geoLocale: "US" }, baseEnv);
  assert.equal(updated.geoLocale, "US");
  assert.equal(updated.hasPassword, true);
  assert.equal(store.buildMergedEnv(baseEnv).ACCOUNT_2_PASSWORD, "web-secret-password");

  // Clearing password switches to passwordless
  const passwordless = store.update(created.id, { clearPassword: true }, baseEnv);
  assert.equal(passwordless.hasPassword, false);
  assert.equal(store.buildMergedEnv(baseEnv).ACCOUNT_2_PASSWORD, undefined);

  // Env-managed accounts cannot be deleted via WebUI
  assert.throws(() => store.remove("env-1"), /环境变量托管/);
  assert.equal(store.remove(created.id), true);
  assert.equal(store.list(baseEnv).length, 1);
});

test("WeComStore hides corpSecret in public view and keeps secret when updating other fields", () => {
  const dir = tmpDir();
  const store = new WeComStore({ dataDir: dir, env: {} });

  assert.equal(store.getPublic().enabled, false);
  assert.throws(() => store.save({ enabled: true, corpId: "ww123" }), /必须填写/);

  const saved = store.save({
    enabled: true,
    corpId: "ww123456",
    corpSecret: "my-wecom-secret",
    agentId: "1000002",
    toUser: "@all",
    apiBase: "https://qyapi.weixin.qq.com/",
  });

  assert.equal(saved.enabled, true);
  assert.equal(saved.hasCorpSecret, true);
  assert.equal("corpSecret" in saved, false, "Public WeCom view must never echo corpSecret");
  assert.equal(saved.apiBase, "https://qyapi.weixin.qq.com");

  // Updating toUser without re-entering corpSecret preserves stored secret
  const updated = store.save({ toUser: "zhangsan" });
  assert.equal(updated.toUser, "zhangsan");
  assert.equal(updated.hasCorpSecret, true);
  assert.equal(store.resolveForTest({}).corpSecret, "my-wecom-secret");
});

test("zh-CN.tsv is valid tab-separated dictionary with no duplicate keys", () => {
  const tsvPath = path.resolve("dashboard/public/zh-CN.tsv");
  const lines = fs.readFileSync(tsvPath, "utf8").split(/\r?\n/).filter(Boolean);
  assert.ok(lines.length >= 500, `Expected >= 500 dictionary lines, got ${lines.length}`);
  const seen = new Set();
  for (const line of lines) {
    const parts = line.split("\t");
    assert.equal(parts.length, 2, `Invalid TSV line (expected 2 tab-separated fields): ${line}`);
    assert.equal(seen.has(parts[0]), false, `Duplicate TSV key: ${parts[0]}`);
    seen.add(parts[0]);
  }
});

test("parser-wrapper parses V4-china Chinese logs cleanly via mocked upstream", () => {
  const dir = tmpDir();
  const wrapperSrc = fs.readFileSync(path.resolve("dashboard/parser-wrapper.js"), "utf8");
  const mockUpstream = `
    "use strict";
    const APP_RE = /^(\\S+)\\s\\[([^\\]]+)\\]\\s\\[([^\\]]+)\\]\\s\\[([^\\]]+)\\]\\s(\\S+)\\s\\[([^\\]]+)\\]\\s([\\s\\S]*)$/;
    function parseLine(raw) {
      const m = APP_RE.exec(raw);
      if (!m) return null;
      return {
        ts: m[1], appTime: m[2], userName: m[3],
        accountName: m[3] === "MAIN" ? null : m[3],
        level: m[4].toLowerCase(), platform: m[5], title: m[6], message: m[7],
        raw, kind: "generic"
      };
    }
    module.exports = { parseLine, decodeReason: (x) => x };
  `;
  fs.writeFileSync(path.join(dir, "parser-upstream.js"), mockUpstream);
  fs.writeFileSync(path.join(dir, "parser.js"), wrapperSrc);
  const { parseLine } = require(path.join(dir, "parser.js"));

  const runStart = parseLine(
    "2026-12-03T01:00:00Z [09:00:00] [MAIN] [INFO] MAIN [RUN-START] 启动微软奖励脚本 | v4.3.6 | 账户数: 1 | 集群数: 1",
  );
  assert.equal(runStart.kind, "run-start");
  assert.equal(runStart.version, "4.3.6");
  assert.equal(runStart.totalAccounts, 1);

  const loginCode = parseLine(
    "2026-12-03T01:00:05Z [09:00:05] [u@outlook.com] [INFO] DESKTOP [LOGIN-PASSWORDLESS] 请批准登录并选择数字: 42",
  );
  assert.equal(loginCode.kind, "login-number");
  assert.equal(loginCode.number, "42");

  const accEnd = parseLine(
    "2026-12-03T01:10:00Z [09:10:00] [MAIN] [INFO] MAIN [ACCOUNT-END] 账户完成: u@outlook.com | 获得积分=180 | 原余额=12000 | 现余额=12180 | 持续秒数=600.5",
  );
  assert.equal(accEnd.kind, "account-end");
  assert.equal(accEnd.email, "u@outlook.com");
  assert.equal(accEnd.gained, 180);
  assert.equal(accEnd.newPoints, 12180);
});

test("zh-gateway preserves client Host header when proxying to upstream dashboard", () => {
  const gatewaySrc = fs.readFileSync(path.resolve("dashboard/zh-gateway.mjs"), "utf8");
  const fnMatch = /function proxyToDashboard\([^)]*\)\s*\{[\s\S]*?\n\}/.exec(gatewaySrc);
  assert.ok(fnMatch, "proxyToDashboard function must exist");
  assert.equal(
    /delete\s+headers\.host\b/.test(fnMatch[0]),
    false,
    "proxyToDashboard must not delete Host header or upstream same-origin CSRF checks will fail",
  );
});

test("zh-gateway normalizes non-ISO V4-china log timestamps so controller logs sort chronologically", () => {
  const controllerLog = {
    id: 10,
    ts: null,
    receivedAt: "2026-12-03T07:33:34.100Z",
    title: "CONTROLLER",
    message: "config.json updated via API (PATCH)",
  };
  const scriptLog = {
    id: 50,
    ts: "12/3/2026, 3:58:31 PM",
    receivedAt: "2026-12-03T07:58:31.200Z",
    title: "FLOW",
    message: "大任务间隔等待 | 211秒",
  };

  const payload = normalizeLogsPayload({ logs: [scriptLog, controllerLog] });
  const sorted = [...payload.logs].sort((a, b) =>
    String(a.ts || a.receivedAt).localeCompare(String(b.ts || b.receivedAt)),
  );
  assert.equal(sorted[0].title, "CONTROLLER", "Older controller log (3:33 PM) must sort before newer script log (3:58 PM)");
  assert.equal(sorted[1].title, "FLOW");
  assert.equal(sorted[1].ts, "2026-12-03T07:58:31.200Z");

  // SSE stream normalizer handles split chunks and leaves non-log events untouched
  const emitted = [];
  const sse = createSseLogNormalizer((out) => emitted.push(out));
  sse.push('event: state\ndata: {"ok":true}\n\nevent: log\ndata: ');
  sse.push(`${JSON.stringify(scriptLog)}\n\n`);
  sse.flush();

  assert.equal(emitted.length, 2);
  assert.equal(emitted[0], 'event: state\ndata: {"ok":true}\n\n');
  const dataLine = emitted[1].split("\n").find((l) => l.startsWith("data:"));
  const parsedLog = JSON.parse(dataLine.slice(5).trim());
  assert.equal(parsedLog.ts, "2026-12-03T07:58:31.200Z");
  assert.equal(normalizeLogEntry({ ts: "2026-12-03T08:00:00.000Z" }).ts, "2026-12-03T08:00:00.000Z");
});

test("zh-CN.js translates dynamic config, schedule, and error toasts", async () => {
  const jsSrc = fs.readFileSync(path.resolve("dashboard/public/zh-CN.js"), "utf8");
  const tsvText = fs.readFileSync(path.resolve("dashboard/public/zh-CN.tsv"), "utf8");

  const win = {
    confirm: () => true,
    alert: () => {},
  };
  const sandbox = {
    window: win,
    document: {
      readyState: "complete",
      currentScript: { dataset: { dictionary: "/zh-CN.tsv" } },
      documentElement: { lang: "en" },
      title: "",
      body: { nodeType: 1, tagName: "BODY", closest: () => null, hasAttribute: () => false, childNodes: [] },
      addEventListener: () => {},
    },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    MutationObserver: class {
      observe() {}
    },
    requestAnimationFrame: (fn) => fn(),
    fetch: async () => ({ ok: true, text: async () => tsvText }),
    console,
  };
  vm.runInNewContext(jsSrc, sandbox);
  await new Promise((r) => setTimeout(r, 10));

  const { translate } = win.rewardsZh;
  assert.equal(
    translate("Saved: autoClaimPunchcardRewards → false. Applies on the next run."),
    "已保存：自动领取打卡奖励 → 关闭，下次运行时生效。",
  );
  assert.equal(
    translate("Saved: headless → true. Applies on the next run."),
    "已保存：无头浏览器 → 开启，下次运行时生效。",
  );
  assert.equal(
    translate("Saved: searchSettings.searchDelay.min → 6min. Applies on the next run."),
    "已保存：搜索间隔（最短） → 6min，下次运行时生效。",
  );
  assert.equal(
    translate("Saved: searchSettings.queryEngines → 2 items. Applies on the next run."),
    "已保存：搜索词来源 → 2 项，下次运行时生效。",
  );
  assert.equal(
    translate("Saved: 3 fields. Applies on the next run."),
    "已保存 3 项配置更改，下次运行时生效。",
  );
  assert.equal(
    translate("Synced 2 fields. Applies on the next run."),
    "已同步 2 个配置字段，下次运行时生效。",
  );
  assert.equal(
    translate("Schedule armed (This dashboard)."),
    "定时任务已启用（由面板调度）。",
  );
  assert.equal(
    translate("Buffer filled to 1,200 lines."),
    "日志缓存已加载至 1,200 行。",
  );
  assert.equal(
    translate("Cross-origin requests are not allowed."),
    "不允许跨源请求。",
  );
  assert.equal(
    translate("Daily at 1:00 AM and 1:00 PM"),
    "每天 01:00 和 13:00",
  );
  assert.equal(
    translate("Weekdays at 8:00 AM"),
    "工作日 08:00",
  );
  assert.equal(
    translate("Mon, Wed, Fri at 9:00 AM, 1:00 PM, and 9:00 PM"),
    "周一、周三、周五 09:00、13:00 和 21:00",
  );
  // v2.3.0 & v2.4.0 localization (Points goal alert, ETA, Points value, placeholders)
  assert.equal(translate("Points goal alert:"), "积分目标提醒：");
  assert.equal(translate("Set goal"), "设置目标");
  assert.equal(
    translate("Saved: points goal → 6,500. Applies on the next run."),
    "已保存：积分目标 → 6,500，下次运行时生效。",
  );
  assert.equal(
    translate("Saved: points goal cleared. Applies on the next run."),
    "已保存：已清除积分目标，下次运行时生效。",
  );
  assert.equal(translate("e.g. 6500"), "例如 6500");
  assert.equal(translate("e.g. ^Error:"), "例如 ^Error:");
  assert.equal(translate("e.g. bot, notify"), "例如 bot, notify");
  assert.equal(translate("Est. ~12m left"), "预计剩余约 12 分钟");
  assert.equal(translate("Est. ~1h 5m left"), "预计剩余约 1 小时 5 分钟");
  assert.equal(translate("starts in 5m 20s"), "约 5 分 20 秒后开始");
  assert.equal(translate("1,300 pts per $1"), "1,300 积分 / $1");
  assert.equal(translate("Is worth (¥)"), "对应面值（¥）");
  assert.equal(translate("Points per 1 ¥"), "每 1 ¥ 所需积分");
  assert.equal(translate("+¥1.20 today"), "今日 +¥1.20");
  assert.equal(translate("2 clusters"), "2 个并发组");
  assert.equal(translate("· Running · 1/3 accounts · Est. ~12m left"), "· 运行中 · 1 / 3 个账号 · 预计剩余约 12 分钟");
  // ntfy priority & V4-cn custom config keys
  assert.equal(translate("3 – Default"), "3 – 默认");
  assert.equal(translate("1 – Min"), "1 – 最低");
  assert.equal(translate("5 – Max"), "5 – 最高");
  assert.equal(translate("Prewarm desktop login"), "预热桌面端登录");
  assert.equal(translate("Skip when completed today"), "今日已完成时跳过");
  assert.equal(
    translate("Saved: webhook.pushplus.enabled → true. Applies on the next run."),
    "已保存：PushPlus 推送通知 → 开启，下次运行时生效。",
  );
  assert.equal(
    translate("Saved: humanize.enabled → true. Applies on the next run."),
    "已保存：拟人化防风控模式 → 开启，下次运行时生效。",
  );
});
