import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { WeComStore } from "./zh-wecom-store.mjs";
import { WeComNotifier, sendWeComMessage } from "./zh-wecom-bridge.mjs";

const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

/**
 * Upstream rewards-dashboard sorts live log entries lexicographically by
 * `String(e.ts || e.receivedAt || "")`. V4-china script logs carry locale-formatted
 * `ts` strings (e.g. "12/3/2026, 3:58:31 PM", starting with '1'), while controller
 * logs have `ts: null` and fall back to ISO-8601 `receivedAt` ("2026-...", starting
 * with '2'), causing controller logs to stay pinned permanently at the bottom.
 * Normalizing non-ISO `ts` to ISO-8601 `receivedAt` restores chronological ordering.
 */
export function normalizeLogEntry(entry) {
  if (!entry || typeof entry !== "object") return entry;
  const ts = typeof entry.ts === "string" ? entry.ts.trim() : "";
  if (ts && ISO_TS_RE.test(ts)) return entry;
  const receivedAt = typeof entry.receivedAt === "string" ? entry.receivedAt.trim() : "";
  if (receivedAt && ISO_TS_RE.test(receivedAt)) {
    return { ...entry, ts: receivedAt };
  }
  if (ts) {
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) {
      return { ...entry, ts: parsed.toISOString() };
    }
  }
  return entry;
}

export function normalizeLogsPayload(payload) {
  if (!payload || typeof payload !== "object") return payload;
  let changed = false;
  const out = { ...payload };
  for (const key of ["logs", "entries"]) {
    if (Array.isArray(payload[key])) {
      out[key] = payload[key].map((item) => {
        const next = normalizeLogEntry(item);
        if (next !== item) changed = true;
        return next;
      });
    }
  }
  return changed ? out : payload;
}

export function createSseLogNormalizer(onOutput) {
  let buffer = "";
  const transformFrame = (frame) => {
    const lines = frame.split(/\r?\n/);
    const isLogEvent = lines.some((l) => /^event:\s*log\s*$/.test(l));
    if (!isLogEvent) return frame;
    return lines
      .map((line) => {
        if (!line.startsWith("data:")) return line;
        const raw = line.slice(5).trim();
        if (!raw) return line;
        try {
          const parsed = JSON.parse(raw);
          const normalized = parsed && typeof parsed === "object" && parsed.entry
            ? { ...parsed, entry: normalizeLogEntry(parsed.entry) }
            : normalizeLogEntry(parsed);
          return `data: ${JSON.stringify(normalized)}`;
        } catch {
          return line;
        }
      })
      .join("\n");
  };

  return {
    push(chunk) {
      buffer += chunk;
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const frame = buffer.slice(0, match.index);
        const sep = match[0];
        buffer = buffer.slice(match.index + sep.length);
        onOutput(transformFrame(frame) + sep);
      }
    },
    flush() {
      if (buffer) {
        onOutput(transformFrame(buffer));
        buffer = "";
      }
    },
  };
}

const PUBLIC_PORT = Number(process.env.PORT || 8890);
const INTERNAL_PORT = Number(process.env.ZH_INTERNAL_DASH_PORT || PUBLIC_PORT + 1);
const DASHBOARD_DIR = process.env.DASHBOARD_DIR || "/usr/src/rewards-dashboard";
const DATA_DIR = process.env.DATA_DIR || "/data";
const DASHBOARD_USERNAME = process.env.DASHBOARD_USERNAME || "";
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || "";
const DASHBOARD_AUTH_ENABLED = Boolean(DASHBOARD_USERNAME && DASHBOARD_PASSWORD);
const DEFAULT_API_URL = (process.env.CONTROL_API_URL || "http://microsoft-rewards:3010").replace(/\/+$/, "");
const DEFAULT_API_TOKEN = process.env.CONTROL_API_TOKEN || process.env.API_TOKEN || "";

const wecomStore = new WeComStore({
  dataDir: DATA_DIR,
  masterSecret: process.env.VAULT_MASTER_KEY || "",
});

let upstreamChild = null;
let shuttingDown = false;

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

function isDashboardAuthorized(req) {
  if (!DASHBOARD_AUTH_ENABLED) return true;
  const header = req.headers.authorization || "";
  const match = /^Basic\s+(.+)$/i.exec(header);
  if (!match) return false;
  let decoded;
  try {
    decoded = Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return false;
  }
  const sep = decoded.indexOf(":");
  if (sep < 0) return false;
  const user = decoded.slice(0, sep);
  const pass = decoded.slice(sep + 1);
  return constantTimeEqual(user, DASHBOARD_USERNAME) && constantTimeEqual(pass, DASHBOARD_PASSWORD);
}

function requireDashboardAuth(res) {
  res.writeHead(401, {
    "WWW-Authenticate": 'Basic realm="Rewards Dashboard", charset="UTF-8"',
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end("Authentication required");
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

function getEnabledConnections() {
  const dbPath = path.join(DATA_DIR, "dashboard.sqlite");
  if (fs.existsSync(dbPath)) {
    let db;
    try {
      db = new DatabaseSync(dbPath, { open: true, readOnly: true });
      const rows = db
        .prepare(
          "SELECT id, name, api_url, api_token FROM dashboard_connections WHERE deleted_at IS NULL AND enabled = 1 ORDER BY position, id",
        )
        .all();
      if (rows.length) {
        return rows.map((r) => ({
          id: r.id,
          name: r.name || "Default Server",
          baseUrl: String(r.api_url || "").replace(/\/+$/, ""),
          token: r.api_token || "",
        }));
      }
    } catch {
      // Fallback to environment variables during initial startup before DB init completes.
    } finally {
      try { db?.close(); } catch {}
    }
  }
  return [
    {
      id: "default",
      name: "Default Server",
      baseUrl: DEFAULT_API_URL,
      token: DEFAULT_API_TOKEN,
    },
  ];
}

function pickConnection(serverId) {
  const list = getEnabledConnections();
  if (serverId) {
    const found = list.find((c) => c.id === serverId);
    if (found) return found;
  }
  return list[0] || null;
}

const notifier = new WeComNotifier({
  wecomStore,
  getConnections: getEnabledConnections,
  log: (msg) => console.log(msg),
});

async function proxyAccountApi(req, res, url) {
  const serverId = req.headers["x-server-id"] || url.searchParams.get("serverId") || "";
  const conn = pickConnection(String(serverId));
  if (!conn || !conn.baseUrl) {
    return sendJson(res, 400, { error: "没有可用的已启用服务器连接，请先在“连接”页配置服务器。" });
  }

  const suffix = url.pathname.replace(/^\/api\/zh\/accounts/, "/zh-accounts");
  const targetUrl = `${conn.baseUrl}${suffix}`;
  const headers = { Accept: "application/json" };
  if (conn.token) headers.Authorization = `Bearer ${conn.token}`;

  let body;
  if (["POST", "PUT", "PATCH"].includes(req.method)) {
    const parsed = await readJsonBody(req);
    body = JSON.stringify(parsed);
    headers["Content-Type"] = "application/json";
  }

  let upstreamRes;
  try {
    upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers,
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return sendJson(res, 502, { error: `无法连接脚本控制 API：${err.message}` });
  }

  const text = await upstreamRes.text();
  if (upstreamRes.status === 404) {
    return sendJson(res, 501, {
      error: "当前连接的脚本容器不支持网页账号管理（需使用本项目的 -script 镜像）。",
    });
  }
  res.writeHead(upstreamRes.status, {
    "Content-Type": upstreamRes.headers.get("content-type") || "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(text);
}

async function handleZhApi(req, res, url) {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin) {
      try {
        if (new URL(origin).host !== req.headers.host) {
          return sendJson(res, 403, { error: "Cross-origin requests are not allowed." });
        }
      } catch {
        return sendJson(res, 403, { error: "Cross-origin requests are not allowed." });
      }
    }
  }

  const pathname = url.pathname.replace(/\/+$/, "");

  if (pathname === "/api/zh/accounts" || pathname.startsWith("/api/zh/accounts/")) {
    return proxyAccountApi(req, res, url);
  }

  if (pathname === "/api/zh/wecom") {
    if (req.method === "GET") {
      return sendJson(res, 200, { wecom: wecomStore.getPublic(), authEnabled: DASHBOARD_AUTH_ENABLED });
    }
    if (req.method === "PUT" || req.method === "POST") {
      const body = await readJsonBody(req);
      const saved = wecomStore.save(body);
      notifier.reload();
      return sendJson(res, 200, { wecom: saved, message: "企业微信配置已加密保存并即时生效。" });
    }
  }

  if (pathname === "/api/zh/wecom/test" && req.method === "POST") {
    const body = await readJsonBody(req);
    const cfg = wecomStore.resolveForTest(body);
    await sendWeComMessage(cfg, "✅ 微软积分面板：企业微信应用测试消息发送成功！");
    return sendJson(res, 200, { ok: true, message: "测试消息发送成功，请检查企业微信。" });
  }

  return sendJson(res, 404, { error: "Not found" });
}

function proxyToDashboard(req, res, pathname = "") {
  const isLogsApi = req.method === "GET" && pathname === "/api/logs";
  const isEventsSse = req.method === "GET" && pathname === "/api/events";
  const headers = { ...req.headers };
  // Preserve client Host header so upstream rewards-dashboard's same-origin
  // CSRF check (new URL(origin).host === req.headers.host) succeeds on POST/PUT/DELETE.
  delete headers.authorization; // Auth already verified by gateway.
  if (isLogsApi || isEventsSse) {
    // Request uncompressed loopback payload so we can normalize non-ISO V4-china timestamps.
    delete headers["accept-encoding"];
  }
  const upstreamReq = http.request(
    {
      hostname: "127.0.0.1",
      port: INTERNAL_PORT,
      path: req.url,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      const resHeaders = { ...upstreamRes.headers };
      // Prevent stale index.html caching across upgrades.
      if (req.url === "/" || req.url.startsWith("/index.html") || req.url.startsWith("/zh-")) {
        resHeaders["cache-control"] = "no-cache";
      }

      if (isLogsApi && upstreamRes.statusCode === 200) {
        const chunks = [];
        upstreamRes.on("data", (c) => chunks.push(c));
        upstreamRes.on("end", () => {
          const rawBuf = Buffer.concat(chunks);
          let outBuf = rawBuf;
          try {
            const parsed = JSON.parse(rawBuf.toString("utf8"));
            const normalized = normalizeLogsPayload(parsed);
            if (normalized !== parsed) {
              outBuf = Buffer.from(JSON.stringify(normalized), "utf8");
            }
          } catch {}
          delete resHeaders["transfer-encoding"];
          delete resHeaders["content-encoding"];
          resHeaders["content-length"] = String(outBuf.length);
          res.writeHead(200, resHeaders);
          res.end(outBuf);
        });
        return;
      }

      if (isEventsSse && upstreamRes.statusCode === 200) {
        delete resHeaders["content-length"];
        res.writeHead(200, resHeaders);
        if (typeof res.flushHeaders === "function") res.flushHeaders();
        const sse = createSseLogNormalizer((out) => {
          if (!res.writableEnded) res.write(out);
        });
        upstreamRes.setEncoding("utf8");
        upstreamRes.on("data", (chunk) => sse.push(chunk));
        upstreamRes.on("end", () => {
          sse.flush();
          if (!res.writableEnded) res.end();
        });
        return;
      }

      res.writeHead(upstreamRes.statusCode || 502, resHeaders);
      if (typeof res.flushHeaders === "function") res.flushHeaders();
      upstreamRes.pipe(res);
    },
  );
  res.on("close", () => {
    if (!res.writableEnded) upstreamReq.destroy();
  });
  upstreamReq.on("error", () => {
    if (!res.headersSent) {
      sendJson(res, 503, { error: "面板服务启动中，请稍候刷新..." });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
  req.pipe(upstreamReq);
}

async function waitForDashboard(timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${INTERNAL_PORT}/api/health`, {
        signal: AbortSignal.timeout(1000),
      });
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("内部上游 rewards-dashboard 启动超时。");
}

function startUpstreamDashboard() {
  const env = {
    ...process.env,
    PORT: String(INTERNAL_PORT),
    DASHBOARD_USERNAME: "",
    DASHBOARD_PASSWORD: "",
    CONTROL_API_TOKEN: DEFAULT_API_TOKEN,
  };
  const child = spawn(process.execPath, [path.join(DASHBOARD_DIR, "server.js")], {
    cwd: DASHBOARD_DIR,
    env,
    stdio: "inherit",
  });
  upstreamChild = child;
  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      console.error(`[zh-gateway] 上游面板进程退出 (code=${code}, signal=${signal})`);
      process.exit(code || 1);
    }
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/health") {
    return proxyToDashboard(req, res, url.pathname);
  }
  if (!isDashboardAuthorized(req)) return requireDashboardAuth(res);

  if (url.pathname.startsWith("/api/zh/")) {
    return void handleZhApi(req, res, url).catch((err) => {
      if (res.headersSent) return res.destroy();
      if (err.code === "BAD_REQUEST") return sendJson(res, 400, { error: err.message });
      console.error("[zh-gateway] /api/zh error:", err.message);
      return sendJson(res, 500, { error: err.message || "请求失败。" });
    });
  }

  return proxyToDashboard(req, res, url.pathname);
});

async function main() {
  startUpstreamDashboard();
  await waitForDashboard();
  notifier.start();
  server.listen(PUBLIC_PORT, () => {
    console.log(`[zh-gateway] 汉化增强面板已监听 :${PUBLIC_PORT} (内部面板 :${INTERNAL_PORT})`);
  });
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  notifier.stop();
  server.close();
  if (upstreamChild && upstreamChild.exitCode === null) {
    try { upstreamChild.kill("SIGTERM"); } catch {}
  }
  process.exit(0);
}

const isEntrypoint =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  void main().catch((err) => {
    console.error("[zh-gateway] 启动失败:", err.message);
    process.exit(1);
  });
}
