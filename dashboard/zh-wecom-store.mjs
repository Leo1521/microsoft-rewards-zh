import { EncryptedVault } from "../shared/vault.mjs";

const DEFAULT_API_BASE = "https://qyapi.weixin.qq.com";

function badRequest(message) {
  const err = new Error(message);
  err.code = "BAD_REQUEST";
  return err;
}

function cleanStr(val, maxLen = 512) {
  if (val == null) return "";
  const s = String(val).trim();
  if (s.length > maxLen) throw badRequest("字段内容过长。");
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)) throw badRequest("字段包含非法控制字符。");
  return s;
}

function normalizeApiBase(raw) {
  const val = cleanStr(raw || DEFAULT_API_BASE, 512).replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    throw badRequest("企业微信 API 地址格式无效，必须是有效的 HTTP/HTTPS 地址。");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw badRequest("企业微信 API 地址仅支持 HTTP/HTTPS 且不能内嵌凭据。");
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export class WeComStore {
  constructor({ dataDir, masterSecret = "", env = process.env }) {
    this.env = env;
    this.vault = new EncryptedVault({
      dataDir,
      filename: ".wecom.vault",
      keyFilename: ".vault.key",
      masterSecret,
    });
  }

  _fromEnv() {
    const corpId = cleanStr(this.env.WECOM_CORP_ID || "", 128);
    const corpSecret = cleanStr(this.env.WECOM_CORP_SECRET || "", 256);
    const agentIdRaw = cleanStr(this.env.WECOM_AGENT_ID || "", 32);
    const agentId = /^\d+$/.test(agentIdRaw) ? Number(agentIdRaw) : 0;
    if (!corpId && !corpSecret && !agentId) return null;
    return {
      source: "env",
      enabled: Boolean(corpId && corpSecret && agentId),
      corpId,
      corpSecret,
      agentId,
      toUser: cleanStr(this.env.WECOM_TO_USER || "@all", 256) || "@all",
      apiBase: cleanStr(this.env.WECOM_API_BASE || DEFAULT_API_BASE, 512).replace(/\/+$/, "") || DEFAULT_API_BASE,
      notifyLoginCode: true,
      notifySummary: true,
      notifyErrors: true,
    };
  }

  getInternal() {
    const stored = this.vault.read(null);
    if (stored) {
      return {
        source: "vault",
        enabled: Boolean(stored.enabled),
        corpId: stored.corpId || "",
        corpSecret: stored.corpSecret || "",
        agentId: Number(stored.agentId) || 0,
        toUser: stored.toUser || "@all",
        apiBase: stored.apiBase || DEFAULT_API_BASE,
        notifyLoginCode: stored.notifyLoginCode !== false,
        notifySummary: stored.notifySummary !== false,
        notifyErrors: stored.notifyErrors !== false,
        updatedAt: stored.updatedAt || null,
      };
    }
    const envCfg = this._fromEnv();
    if (envCfg) return envCfg;
    return {
      source: "none",
      enabled: false,
      corpId: "",
      corpSecret: "",
      agentId: 0,
      toUser: "@all",
      apiBase: DEFAULT_API_BASE,
      notifyLoginCode: true,
      notifySummary: true,
      notifyErrors: true,
      updatedAt: null,
    };
  }

  getPublic() {
    const cfg = this.getInternal();
    return {
      source: cfg.source,
      enabled: cfg.enabled,
      corpId: cfg.corpId,
      hasCorpSecret: Boolean(cfg.corpSecret),
      agentId: cfg.agentId || "",
      toUser: cfg.toUser,
      apiBase: cfg.apiBase,
      notifyLoginCode: cfg.notifyLoginCode,
      notifySummary: cfg.notifySummary,
      notifyErrors: cfg.notifyErrors,
      updatedAt: cfg.updatedAt || null,
    };
  }

  save(input) {
    const prev = this.getInternal();
    const enabled = input?.enabled !== undefined ? Boolean(input.enabled) : prev.enabled;
    const corpId = input?.corpId !== undefined ? cleanStr(input.corpId, 128) : prev.corpId;
    const corpSecret = input?.clearCorpSecret
      ? ""
      : input?.corpSecret !== undefined && input.corpSecret !== ""
        ? cleanStr(input.corpSecret, 256)
        : prev.corpSecret;
    const agentIdRaw = input?.agentId !== undefined ? cleanStr(input.agentId, 32) : String(prev.agentId || "");
    const agentId = agentIdRaw === "" ? 0 : /^\d+$/.test(agentIdRaw) ? Number(agentIdRaw) : -1;
    if (agentId < 0) throw badRequest("AgentId 必须是纯数字（例如 1000002）。");

    const toUser = cleanStr(input?.toUser ?? prev.toUser ?? "@all", 256) || "@all";
    const apiBase = normalizeApiBase(input?.apiBase ?? prev.apiBase ?? DEFAULT_API_BASE);

    if (enabled && (!corpId || !corpSecret || !agentId)) {
      throw badRequest("启用企业微信通知时，必须填写 CorpID、应用 Secret 和 AgentId。");
    }

    const next = {
      enabled,
      corpId,
      corpSecret,
      agentId,
      toUser,
      apiBase,
      notifyLoginCode: input?.notifyLoginCode !== undefined ? Boolean(input.notifyLoginCode) : prev.notifyLoginCode,
      notifySummary: input?.notifySummary !== undefined ? Boolean(input.notifySummary) : prev.notifySummary,
      notifyErrors: input?.notifyErrors !== undefined ? Boolean(input.notifyErrors) : prev.notifyErrors,
      updatedAt: new Date().toISOString(),
    };

    this.vault.write(next);
    return this.getPublic();
  }

  resolveForTest(override = {}) {
    const current = this.getInternal();
    const corpId = cleanStr(override.corpId ?? current.corpId, 128);
    const corpSecret = cleanStr(override.corpSecret || current.corpSecret, 256);
    const agentIdRaw = cleanStr(override.agentId ?? String(current.agentId || ""), 32);
    const agentId = /^\d+$/.test(agentIdRaw) ? Number(agentIdRaw) : 0;
    const toUser = cleanStr(override.toUser ?? current.toUser ?? "@all", 256) || "@all";
    const apiBase = normalizeApiBase(override.apiBase ?? current.apiBase ?? DEFAULT_API_BASE);

    if (!corpId || !corpSecret || !agentId) {
      throw badRequest("测试推送需要填写 CorpID、应用 Secret（或已保存）以及纯数字 AgentId。");
    }
    return { corpId, corpSecret, agentId, toUser, apiBase };
  }
}
