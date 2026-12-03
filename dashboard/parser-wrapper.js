"use strict";

// Thin wrapper around upstream rewards-dashboard/lib/parser.js.
// Delegates first to upstream parser-upstream.js so upstream updates are inherited automatically,
// then adds V4-china Chinese log pattern fallbacks for generic lines.

const upstream = require("./parser-upstream");

const ACCOUNT_START_ZH_RE = /^开始处理账户:\s(\S+)\s\|\sgeoLocale:\s([^|]*?)\s*(?:\|.*)?$/;
const ACCOUNT_END_ZH_RE =
  /^(账户(?:完成|存在失败活动)):\s(\S+)\s\|\s获得积分=(-?\d+(?:\.\d+)?|unknown)\s\|\s原余额=(\d+(?:\.\d+)?)\s\|\s现余额=(\d+(?:\.\d+)?)\s\|\s持续秒数=([\d.]+)/;
const ACCOUNT_SKIP_ZH_RE = /^跳过账户:\s*(\S+)\s*\|\s*原因=(\S+)/;
const ACCOUNT_ERR_ZH_RE = /^(\S+@\S+)\s\|\s错误=([\s\S]*)$/;
const FLOW_FAILED_ZH_RE = /^(\S+@\S+)\s*的.*流程失败:\s*([\s\S]*)$/;
const RUN_START_ZH_RE = /^启动微软奖励脚本\s\|\sv([\w.\-]+)\s\|\s账户数:\s(\d+)\s\|\s集群数:\s(\d+)$/;
const RUN_END_ZH_RE =
  /^(?:全部账户完成|账户处理结束，存在失败活动)\s\|\s处理账户数=(\d+)\s\|\s获得积分=(-?\d+(?:\.\d+)?|unknown)\s\|\s原余额=(\d+(?:\.\d+)?)\s\|\s现余额=(\d+(?:\.\d+)?)\s\|\s运行分钟数=([\d.]+)/;
const ACCOUNT_DELAY_ZH_RE = /^等待\s([\d.]+)\s秒后开始下一个账户(?:\s\((\S+@\S+)\))?$/;
const STREAK_PROTECTION_ZH_RE =
  /^快照完成\s\|\soffers=\d+\s\|\s可上报=\d+\s\|\sstreaks=\d+\s\|\s连续保护已启用=(?<enabled>true|false|null)\s\|\s连续保护剩余天数=(?<days>\d+|null)\s\|\s连续计数=(?<counter>\d+|null)\s\|\s等级=[^|]+\s\|\s账户=(?<email>\S+@\S+)$/;
const LOGIN_NUMBER_ZH_RE = /^请批准登录并选择数字:\s*(\d+)$/;
const LOGIN_NUMBER_RESOLVED_ZH_RE =
  /^(?:检测到批准|登录批准成功|登录批准失败或超时|\d+\s*秒后批准超时!)$/;
const EARNABLE_ZH_RE =
  /^今日可赚取\s\|\s移动端:\s([^|]+?)\s\|\s浏览器:\s([^|]+?)\s\|\sApp:\s([^|]+?)\s\|\s(\S+@\S+)\s/;
const APP_POINTS_ZH_RE = /^App 可用积分:\s*(\d+)$/;

const numberOrNull = (v) => (/^\d+$/.test(String(v || "").trim()) ? Number(v) : null);

function parseLine(rawLine) {
  const parsed = upstream.parseLine(rawLine);
  if (!parsed || parsed.kind !== "generic") return parsed;

  const { title, message, level } = parsed;

  switch (title) {
    case "ACCOUNT-START": {
      const m = ACCOUNT_START_ZH_RE.exec(message);
      if (m) return { ...parsed, kind: "account-start", email: m[1], geoLocale: m[2] };
      break;
    }
    case "ACCOUNT-SKIP":
    case "ACCOUNT-END": {
      const m = ACCOUNT_END_ZH_RE.exec(message);
      if (m) {
        return {
          ...parsed,
          kind: "account-end",
          email: m[2],
          gained: m[3] === "unknown" ? null : Number(m[3]),
          oldPoints: Number(m[4]),
          newPoints: Number(m[5]),
          durationSec: Number(m[6]),
          accountStatus: m[1] === "账户存在失败活动" ? "partial" : "completed",
          error: null,
          activityCounts: null,
        };
      }
      const sk = ACCOUNT_SKIP_ZH_RE.exec(message);
      if (sk) {
        return {
          ...parsed,
          kind: "account-skip-v4",
          email: sk[1].trim().toLowerCase(),
          reason: sk[2],
        };
      }
      break;
    }
    case "ACCOUNT-ERROR": {
      const m = ACCOUNT_ERR_ZH_RE.exec(message);
      if (m) return { ...parsed, kind: "account-error", email: m[1], error: m[2] };
      break;
    }
    case "RUN-START": {
      const m = RUN_START_ZH_RE.exec(message);
      if (m) {
        return {
          ...parsed,
          kind: "run-start",
          version: m[1],
          totalAccounts: Number(m[2]),
          clusters: Number(m[3]),
        };
      }
      break;
    }
    case "RUN-END": {
      const m = RUN_END_ZH_RE.exec(message);
      if (m) {
        return {
          ...parsed,
          kind: "run-end",
          accountsProcessed: Number(m[1]),
          totalGained: m[2] === "unknown" ? null : Number(m[2]),
          oldTotal: Number(m[3]),
          newTotal: Number(m[4]),
          runtimeMin: Number(m[5]),
          terminalStatus: null,
        };
      }
      break;
    }
    case "ACCOUNT-DELAY": {
      const m = ACCOUNT_DELAY_ZH_RE.exec(message);
      if (m) {
        return {
          ...parsed,
          kind: "account-delay",
          seconds: Number(m[1]),
          nextEmail: m[2] || null,
        };
      }
      break;
    }
    case "REACT-PARSE": {
      const m = STREAK_PROTECTION_ZH_RE.exec(message);
      if (m) {
        const g = m.groups;
        return {
          ...parsed,
          kind: "streak-protection",
          email: g.email,
          enabled: g.enabled === "null" ? null : g.enabled === "true",
          remainingDays: g.days === "null" ? null : Number(g.days),
          streakCounter: g.counter === "null" ? null : Number(g.counter),
        };
      }
      break;
    }
    case "LOGIN-PASSWORDLESS": {
      const num = LOGIN_NUMBER_ZH_RE.exec(message);
      if (num) return { ...parsed, kind: "login-number", number: num[1] };
      if (LOGIN_NUMBER_RESOLVED_ZH_RE.test(message)) {
        return { ...parsed, kind: "login-number-resolved" };
      }
      break;
    }
    case "FLOW": {
      if (level === "error") {
        const fm = FLOW_FAILED_ZH_RE.exec(message);
        if (fm) return { ...parsed, kind: "account-error", email: fm[1], error: fm[2] };
      }
      break;
    }
    case "POINTS": {
      const em = EARNABLE_ZH_RE.exec(message);
      if (em && parsed.accountName) {
        return {
          ...parsed,
          kind: "earnable",
          email: parsed.accountName,
          mobile: numberOrNull(em[1]),
          browser: numberOrNull(em[2]),
          app: numberOrNull(em[3]),
        };
      }
      const ap = APP_POINTS_ZH_RE.exec(message);
      if (ap && parsed.accountName) {
        return { ...parsed, kind: "earnable", email: parsed.accountName, app: Number(ap[1]) };
      }
      break;
    }
    default:
      break;
  }

  return parsed;
}

module.exports = { ...upstream, parseLine };
