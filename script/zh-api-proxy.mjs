import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AccountStore } from "./zh-account-store.mjs";

const PUBLIC_HOST = process.env.API_HOST || "0.0.0.0";
const PUBLIC_PORT = Number(process.env.API_PORT || 3010);
const INTERNAL_HOST = "127.0.0.1";
const INTERNAL_PORT = Number(process.env.ZH_INTERNAL_API_PORT || PUBLIC_PORT + 1);
const API_TOKEN = process.env.API_TOKEN || "";
const SCRIPT_DIR = process.env.SCRIPT_DIR || "/usr/src/microsoft-rewards-script";
const CONFIG_DIR = path.join(SCRIPT_DIR, "config");
const CONTAINER_ENV_FILE = "/etc/container_env";

const baseEnv = { ...process.env };
const store = new AccountStore({
  configDir: CONFIG_DIR,
  masterSecret: process.env.VAULT_MASTER_KEY || "",
});

let upstreamChild = null;
let upstreamReady = false;
let shuttingDown = false;
let reloadLock = Promise.resolve();

function writeContainerEnv(envObj) {
  try {
    const lines = [];
    for (const [k, v] of Object.entries(envObj)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || v == null) continue;
      if (k === "PWD" || k === "SHLVL" || k === "_") continue;
      const escaped = String(v).replace(/'/g, `'\\''`);
      lines.push(`export ${k}='${escaped}'`);
    }
    const tmp = `${CONTAINER_ENV_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, `${lines.join("\n")}\n`, { mode: 0o600 });
    fs.renameSync(tmp, CONTAINER_ENV_FILE);
  } catch {
    // Non-root or read-only /etc environments may skip updating /etc/container_env.
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function constantTimeEqual(a, b) {
  const ab = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function isAuthorized(req, url) {
  if (!API_TOKEN) return true;
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) {
    return constantTimeEqual(auth.slice(7).trim(), API_TOKEN);
  }
  const apiKey = req.headers["x-api-key"];
  if (typeof apiKey === "string" && apiKey.trim()) {
    return constantTimeEqual(apiKey.trim(), API_TOKEN);
  }
  const qToken = url.searchParams.get("token");
  if (qToken && url.pathname.replace(/\/+$/, "") === "/events") {
    return constantTimeEqual(qToken, API_TOKEN);
  }
  return false;
}

function readJsonBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        const err = new Error("请求体过大。");
        err.code = "BAD_REQUEST";
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        const err = new Error("无效的 JSON 请求体。");
        err.code = "BAD_REQUEST";
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

async function fetchUpstreamStatus() {
  const headers = API_TOKEN ? { Authorization: `Bearer ${API_TOKEN}` } : {};
  const res = await fetch(`http://${INTERNAL_HOST}:${INTERNAL_PORT}/status`, {
    headers,
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) return null;
  return res.json();
}

async function waitForUpstreamReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://${INTERNAL_HOST}:${INTERNAL_PORT}/health`, {
        headers: API_TOKEN ? { Authorization: `Bearer ${API_TOKEN}` } : {},
        signal: AbortSignal.timeout(1000),
      });
      if (res.ok || res.status === 401) {
        upstreamReady = true;
        return;
      }
    } catch {
      // Retry until ready.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("内部上游 Control API 启动超时。");
}

async function stopUpstream() {
  upstreamReady = false;
  const child = upstreamChild;
  if (!child || child.exitCode !== null) {
    upstreamChild = null;
    return;
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch {}
      resolve();
    }, 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try { child.kill("SIGTERM"); } catch { clearTimeout(timer); resolve(); }
  });
  upstreamChild = null;
}

async function startUpstream() {
  const mergedEnv = store.buildMergedEnv(baseEnv);
  writeContainerEnv({
    ...mergedEnv,
    API_HOST: PUBLIC_HOST,
    API_PORT: String(PUBLIC_PORT),
  });

  const childEnv = {
    ...mergedEnv,
    API_HOST: INTERNAL_HOST,
    API_PORT: String(INTERNAL_PORT),
  };

  const child = spawn(process.execPath, [path.join(SCRIPT_DIR, "scripts/api/server.js")], {
    cwd: SCRIPT_DIR,
    env: childEnv,
    stdio: "inherit",
  });
  upstreamChild = child;

  child.on("exit", (code, signal) => {
    if (upstreamChild === child) {
      upstreamChild = null;
      upstreamReady = false;
      if (!shuttingDown) {
        console.error(`[zh-api-proxy] 上游 Control API 意外退出 (code=${code}, signal=${signal})，2 秒后重启...`);
        setTimeout(() => {
          if (!shuttingDown && !upstreamChild) {
            void startUpstream().catch((err) => console.error("[zh-api-proxy]", err.message));
          }
        }, 2000);
      }
    }
  });

  await waitForUpstreamReady();
}

async function reloadUpstreamWithVault() {
  const op = async () => {
    try {
      const status = await fetchUpstreamStatus();
      if (status && status.state && status.state !== "idle") {
        const err = new Error("当前有任务正在运行，请等待空闲后再修改账号。");
        err.code = "CONFLICT";
        throw err;
      }
    } catch (err) {
      if (err.code === "CONFLICT") throw err;
    }
    await stopUpstream();
    await startUpstream();
  };
  const next = reloadLock.then(op, op);
  reloadLock = next.catch(() => {});
  return next;
}

function proxyToUpstream(req, res) {
  const headers = { ...req.headers };
  delete headers.host;
  const upstreamReq = http.request(
    {
      hostname: INTERNAL_HOST,
      port: INTERNAL_PORT,
      path: req.url,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      if (typeof res.flushHeaders === "function") res.flushHeaders();
      upstreamRes.pipe(res);
    },
  );
  upstreamReq.on("error", () => {
    if (!res.headersSent) {
      sendJson(res, 503, { error: "Control API 正在重新加载，请稍候重试。" });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
  req.pipe(upstreamReq);
}

async function handleZhAccounts(req, res, url) {
  if (!isAuthorized(req, url)) {
    return sendJson(res, 401, { error: "Unauthorized" });
  }
  const pathname = url.pathname.replace(/\/+$/, "");

  if (req.method === "GET" && pathname === "/zh-accounts") {
    return sendJson(res, 200, { accounts: store.list(baseEnv) });
  }

  if (req.method === "POST" && pathname === "/zh-accounts") {
    const status = await fetchUpstreamStatus().catch(() => null);
    if (status && status.state && status.state !== "idle") {
      return sendJson(res, 409, { error: "当前有任务正在运行，请等待空闲后再添加账号。" });
    }
    const body = await readJsonBody(req);
    const created = store.add(body, baseEnv);
    await reloadUpstreamWithVault();
    return sendJson(res, 201, { account: created, accounts: store.list(baseEnv) });
  }

  const idMatch = /^\/zh-accounts\/([^/]+)$/.exec(pathname);
  if (idMatch) {
    const id = decodeURIComponent(idMatch[1]);
    if (req.method === "PUT" || req.method === "PATCH") {
      const status = await fetchUpstreamStatus().catch(() => null);
      if (status && status.state && status.state !== "idle") {
        return sendJson(res, 409, { error: "当前有任务正在运行，请等待空闲后再修改账号。" });
      }
      const body = await readJsonBody(req);
      const updated = store.update(id, body, baseEnv);
      if (!updated) return sendJson(res, 404, { error: "未找到该账号。" });
      await reloadUpstreamWithVault();
      return sendJson(res, 200, { account: updated, accounts: store.list(baseEnv) });
    }
    if (req.method === "DELETE") {
      const status = await fetchUpstreamStatus().catch(() => null);
      if (status && status.state && status.state !== "idle") {
        return sendJson(res, 409, { error: "当前有任务正在运行，请等待空闲后再删除账号。" });
      }
      const ok = store.remove(id);
      if (!ok) return sendJson(res, 404, { error: "未找到该账号。" });
      await reloadUpstreamWithVault();
      return sendJson(res, 200, { removed: true, accounts: store.list(baseEnv) });
    }
  }

  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/zh-accounts" || url.pathname.startsWith("/zh-accounts/")) {
    return void handleZhAccounts(req, res, url).catch((err) => {
      if (res.headersSent) return res.destroy();
      if (err.code === "BAD_REQUEST") return sendJson(res, 400, { error: err.message });
      if (err.code === "CONFLICT") return sendJson(res, 409, { error: err.message });
      console.error("[zh-api-proxy] /zh-accounts 错误:", err.message);
      return sendJson(res, 500, { error: "账号操作失败，请查看脚本容器日志。" });
    });
  }
  if (!upstreamReady) {
    return sendJson(res, 503, { error: "Control API 启动中..." });
  }
  return proxyToUpstream(req, res);
});

async function main() {
  await startUpstream();
  server.listen(PUBLIC_PORT, PUBLIC_HOST, () => {
    console.log(`[zh-api-proxy] 已监听 http://${PUBLIC_HOST}:${PUBLIC_PORT} -> 内部 ${INTERNAL_HOST}:${INTERNAL_PORT}`);
  });
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
  await stopUpstream();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

void main().catch((err) => {
  console.error("[zh-api-proxy] 启动失败:", err.message);
  process.exit(1);
});
