import crypto from "node:crypto";
import { EncryptedVault } from "../shared/vault.mjs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GEO_RE = /^(?:auto|[A-Za-z]{2})$/;
const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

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

function normalizeProxy(proxy = {}, existingProxy = null) {
  const url = cleanStr(proxy.url ?? existingProxy?.url ?? "", 512);
  const portRaw = proxy.port ?? existingProxy?.port ?? "";
  const port = portRaw === "" || portRaw == null ? "" : String(portRaw).trim();
  if (port && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    throw badRequest("代理端口必须是 1 到 65535 之间的整数。");
  }
  const proxyAxios = Boolean(proxy.proxyAxios ?? existingProxy?.proxyAxios ?? false);
  const username = proxy.clearCredentials
    ? ""
    : proxy.username !== undefined && proxy.username !== ""
      ? cleanStr(proxy.username, 256)
      : existingProxy?.username || "";
  const password = proxy.clearCredentials
    ? ""
    : proxy.password !== undefined && proxy.password !== ""
      ? cleanStr(proxy.password, 256)
      : existingProxy?.password || "";

  if (!url) {
    return { url: "", port: "", proxyAxios: false, username: "", password: "" };
  }
  return { url, port, proxyAxios, username, password };
}

export function sanitizeAccountForClient(acc, index, source = "vault") {
  return {
    id: acc.id,
    index,
    source,
    email: acc.email,
    langCode: acc.langCode || "zh-CN",
    geoLocale: acc.geoLocale || "CN",
    hasPassword: Boolean(acc.password),
    hasTotp: Boolean(acc.totpSecret),
    hasRecoveryEmail: Boolean(acc.recoveryEmail),
    saveFingerprintMobile: acc.saveFingerprintMobile !== false,
    saveFingerprintDesktop: acc.saveFingerprintDesktop !== false,
    proxy: {
      url: acc.proxy?.url || "",
      port: acc.proxy?.port || "",
      proxyAxios: Boolean(acc.proxy?.proxyAxios),
      hasCredentials: Boolean(acc.proxy?.username || acc.proxy?.password),
    },
    updatedAt: acc.updatedAt || null,
  };
}

export function readEnvAccounts(sourceEnv = process.env) {
  const indexes = Object.keys(sourceEnv)
    .map((k) => /^ACCOUNT_([1-9]\d*)_EMAIL$/.exec(k)?.[1])
    .filter((i) => i && String(sourceEnv[`ACCOUNT_${i}_EMAIL`] || "").trim())
    .map(Number)
    .sort((a, b) => a - b);

  const unique = [...new Set(indexes)];
  return unique.map((index) => {
    const p = `ACCOUNT_${index}_`;
    const get = (k) => String(sourceEnv[`${p}${k}`] || "").trim();
    return {
      id: `env-${index}`,
      index,
      email: get("EMAIL"),
      password: get("PASSWORD"),
      totpSecret: get("TOTP_SECRET"),
      recoveryEmail: get("RECOVERY_EMAIL"),
      langCode: get("LANG_CODE") || "zh-CN",
      geoLocale: get("GEO_LOCALE") || "CN",
      saveFingerprintMobile: get("SAVE_FINGERPRINT_MOBILE").toLowerCase() !== "false",
      saveFingerprintDesktop: get("SAVE_FINGERPRINT_DESKTOP").toLowerCase() !== "false",
      proxy: {
        url: get("PROXY_URL"),
        port: get("PROXY_PORT"),
        proxyAxios: get("PROXY_HTTP").toLowerCase() === "true",
        username: get("PROXY_USERNAME"),
        password: get("PROXY_PASSWORD"),
      },
    };
  });
}

export class AccountStore {
  constructor({ configDir, masterSecret = "" }) {
    this.vault = new EncryptedVault({
      dataDir: configDir,
      filename: ".accounts.vault",
      keyFilename: ".vault.key",
      masterSecret,
    });
  }

  _readVaultAccounts() {
    const doc = this.vault.read({ accounts: [] });
    return Array.isArray(doc?.accounts) ? doc.accounts : [];
  }

  _writeVaultAccounts(accounts) {
    this.vault.write({ accounts, updatedAt: new Date().toISOString() });
  }

  list(baseEnv = process.env) {
    const envAccounts = readEnvAccounts(baseEnv);
    const usedSlots = new Set(envAccounts.map((a) => a.index));
    const vaultAccounts = this._readVaultAccounts();

    const result = envAccounts.map((a) => sanitizeAccountForClient(a, a.index, "env"));
    let nextSlot = 1;
    for (const acc of vaultAccounts) {
      while (usedSlots.has(nextSlot)) nextSlot++;
      usedSlots.add(nextSlot);
      result.push(sanitizeAccountForClient(acc, nextSlot, "vault"));
    }
    return result.sort((a, b) => a.index - b.index);
  }

  buildMergedEnv(baseEnv = process.env) {
    const merged = { ...baseEnv };
    const envAccounts = readEnvAccounts(baseEnv);
    const usedSlots = new Set(envAccounts.map((a) => a.index));
    const vaultAccounts = this._readVaultAccounts();

    let nextSlot = 1;
    for (const acc of vaultAccounts) {
      while (usedSlots.has(nextSlot)) nextSlot++;
      usedSlots.add(nextSlot);
      const p = `ACCOUNT_${nextSlot}_`;
      merged[`${p}EMAIL`] = acc.email;
      if (acc.password) merged[`${p}PASSWORD`] = acc.password;
      else delete merged[`${p}PASSWORD`];
      if (acc.totpSecret) merged[`${p}TOTP_SECRET`] = acc.totpSecret;
      else delete merged[`${p}TOTP_SECRET`];
      if (acc.recoveryEmail) merged[`${p}RECOVERY_EMAIL`] = acc.recoveryEmail;
      else delete merged[`${p}RECOVERY_EMAIL`];
      merged[`${p}LANG_CODE`] = acc.langCode || "zh-CN";
      merged[`${p}GEO_LOCALE`] = acc.geoLocale || "CN";
      merged[`${p}SAVE_FINGERPRINT_MOBILE`] = acc.saveFingerprintMobile !== false ? "true" : "false";
      merged[`${p}SAVE_FINGERPRINT_DESKTOP`] = acc.saveFingerprintDesktop !== false ? "true" : "false";
      if (acc.proxy?.url) {
        merged[`${p}PROXY_URL`] = acc.proxy.url;
        if (acc.proxy.port) merged[`${p}PROXY_PORT`] = String(acc.proxy.port);
        merged[`${p}PROXY_HTTP`] = acc.proxy.proxyAxios ? "true" : "false";
        if (acc.proxy.username) merged[`${p}PROXY_USERNAME`] = acc.proxy.username;
        if (acc.proxy.password) merged[`${p}PROXY_PASSWORD`] = acc.proxy.password;
      }
    }
    return merged;
  }

  add(input, baseEnv = process.env) {
    const email = cleanStr(input?.email, 256);
    if (!EMAIL_RE.test(email)) throw badRequest("请输入有效的微软邮箱地址。");

    const envEmails = new Set(readEnvAccounts(baseEnv).map((a) => a.email.toLowerCase()));
    const accounts = this._readVaultAccounts();
    if (envEmails.has(email.toLowerCase()) || accounts.some((a) => a.email.toLowerCase() === email.toLowerCase())) {
      throw badRequest("该邮箱账号已存在。");
    }

    const langCode = cleanStr(input?.langCode || "zh-CN", 32);
    const geoLocale = cleanStr(input?.geoLocale || "CN", 16);
    if (!LANG_RE.test(langCode)) throw badRequest("语言代码格式不正确（例如 zh-CN、en）。");
    if (!GEO_RE.test(geoLocale)) throw badRequest("地区代码格式不正确（例如 CN、US 或 auto）。");

    const record = {
      id: crypto.randomUUID(),
      email,
      password: cleanStr(input?.password, 512),
      totpSecret: cleanStr(input?.totpSecret, 256),
      recoveryEmail: cleanStr(input?.recoveryEmail, 256),
      langCode,
      geoLocale: geoLocale.toLowerCase() === "auto" ? "auto" : geoLocale.toUpperCase(),
      saveFingerprintMobile: input?.saveFingerprintMobile !== false,
      saveFingerprintDesktop: input?.saveFingerprintDesktop !== false,
      proxy: normalizeProxy(input?.proxy || {}),
      updatedAt: new Date().toISOString(),
    };

    accounts.push(record);
    this._writeVaultAccounts(accounts);
    return this.list(baseEnv).find((a) => a.id === record.id);
  }

  update(id, input, baseEnv = process.env) {
    if (String(id).startsWith("env-")) {
      throw badRequest("该账号由环境变量托管，请在 Compose / .env 中修改。");
    }
    const accounts = this._readVaultAccounts();
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx < 0) return null;

    const current = accounts[idx];
    const email = input?.email !== undefined ? cleanStr(input.email, 256) : current.email;
    if (!EMAIL_RE.test(email)) throw badRequest("请输入有效的微软邮箱地址。");

    const envEmails = new Set(readEnvAccounts(baseEnv).map((a) => a.email.toLowerCase()));
    if (
      envEmails.has(email.toLowerCase()) ||
      accounts.some((a, i) => i !== idx && a.email.toLowerCase() === email.toLowerCase())
    ) {
      throw badRequest("该邮箱账号已存在。");
    }

    const langCode = input?.langCode !== undefined ? cleanStr(input.langCode || "zh-CN", 32) : current.langCode;
    const geoLocale = input?.geoLocale !== undefined ? cleanStr(input.geoLocale || "CN", 16) : current.geoLocale;
    if (!LANG_RE.test(langCode)) throw badRequest("语言代码格式不正确（例如 zh-CN、en）。");
    if (!GEO_RE.test(geoLocale)) throw badRequest("地区代码格式不正确（例如 CN、US 或 auto）。");

    const next = {
      ...current,
      email,
      password: input?.clearPassword
        ? ""
        : input?.password !== undefined && input.password !== ""
          ? cleanStr(input.password, 512)
          : current.password,
      totpSecret: input?.clearTotp
        ? ""
        : input?.totpSecret !== undefined && input.totpSecret !== ""
          ? cleanStr(input.totpSecret, 256)
          : current.totpSecret,
      recoveryEmail: input?.clearRecoveryEmail
        ? ""
        : input?.recoveryEmail !== undefined && input.recoveryEmail !== ""
          ? cleanStr(input.recoveryEmail, 256)
          : current.recoveryEmail,
      langCode,
      geoLocale: geoLocale.toLowerCase() === "auto" ? "auto" : geoLocale.toUpperCase(),
      saveFingerprintMobile:
        input?.saveFingerprintMobile !== undefined
          ? Boolean(input.saveFingerprintMobile)
          : current.saveFingerprintMobile,
      saveFingerprintDesktop:
        input?.saveFingerprintDesktop !== undefined
          ? Boolean(input.saveFingerprintDesktop)
          : current.saveFingerprintDesktop,
      proxy: input?.proxy !== undefined ? normalizeProxy(input.proxy, current.proxy) : current.proxy,
      updatedAt: new Date().toISOString(),
    };

    accounts[idx] = next;
    this._writeVaultAccounts(accounts);
    return this.list(baseEnv).find((a) => a.id === id);
  }

  remove(id) {
    if (String(id).startsWith("env-")) {
      throw badRequest("该账号由环境变量托管，请在 Compose / .env 中删除。");
    }
    const accounts = this._readVaultAccounts();
    const next = accounts.filter((a) => a.id !== id);
    if (next.length === accounts.length) return false;
    this._writeVaultAccounts(next);
    return true;
  }
}
