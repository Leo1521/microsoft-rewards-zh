import http from "node:http";
import https from "node:https";

const LOGIN_CODE_RE = /^(?:请批准登录并选择数字|Please approve login and select number):\s*(\d+)/;
const ACCOUNT_END_ZH_RE =
  /^(账户(?:完成|存在失败活动)):\s*(\S+)\s*\|\s*获得积分=(-?\d+|unknown)\s*\|\s*原余额=(\d+)\s*\|\s*现余额=(\d+)\s*\|\s*持续秒数=([\d.]+)/;
const ACCOUNT_END_EN_RE =
  /^(Completed|Finished) account:\s*(\S+)\s*\|\s*pointsGained=(-?\d+|unknown)\s*\|\s*previousBalance=(\d+)\s*\|\s*currentBalance=(\d+)\s*\|\s*durationSeconds=([\d.]+)/;
const RUN_END_ZH_RE =
  /^(全部账户完成|账户处理结束，存在失败活动)\s*\|\s*处理账户数=(\d+)\s*\|\s*获得积分=(-?\d+|unknown)\s*\|\s*原余额=(\d+)\s*\|\s*现余额=(\d+)\s*\|\s*运行分钟数=([\d.]+)/;
const RUN_END_EN_RE =
  /^(Completed all accounts|Run interrupted)\s*\|\s*accountsProcessed=(\d+)\s*\|\s*pointsGained=(-?\d+|unknown)\s*\|\s*previousBalance=(\d+)\s*\|\s*currentBalance=(\d+)\s*\|\s*runtimeMinutes=([\d.]+)/;

function fmtSigned(v) {
  if (v === "unknown" || v == null) return "未知";
  const n = Number(v);
  return Number.isFinite(n) ? (n >= 0 ? `+${n}` : `${n}`) : String(v);
}

export async function sendWeComMessage(cfg, content, { tokenCache = null, retry = true } = {}) {
  const apiBase = (cfg.apiBase || "https://qyapi.weixin.qq.com").replace(/\/+$/, "");
  const cacheKey = `${apiBase}|${cfg.corpId}|${cfg.corpSecret}`;

  async function getToken(force = false) {
    if (!force && tokenCache && tokenCache.key === cacheKey && Date.now() < tokenCache.expiresAt - 60_000) {
      return tokenCache.token;
    }
    const url = `${apiBase}/cgi-bin/gettoken?corpid=${encodeURIComponent(cfg.corpId)}&corpsecret=${encodeURIComponent(cfg.corpSecret)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const data = await res.json();
    if (!res.ok || data.errcode !== 0 || !data.access_token) {
      const hint = data.errcode === 60020 ? "（IP 不在企业微信应用可信 IP 列表中，请添加出口 IP 或配置企业微信反代）" : "";
      throw new Error(`获取 access_token 失败 (${data.errcode ?? res.status}): ${data.errmsg || "unknown"}${hint}`);
    }
    if (tokenCache) {
      tokenCache.key = cacheKey;
      tokenCache.token = data.access_token;
      tokenCache.expiresAt = Date.now() + (Number(data.expires_in) || 7200) * 1000;
    }
    return data.access_token;
  }

  const token = await getToken();
  const res = await fetch(`${apiBase}/cgi-bin/message/send?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      touser: cfg.toUser || "@all",
      msgtype: "text",
      agentid: Number(cfg.agentId),
      text: { content: String(content).slice(0, 2000) },
      safe: 0,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json();
  if ((data.errcode === 40014 || data.errcode === 42001) && retry) {
    await getToken(true);
    return sendWeComMessage(cfg, content, { tokenCache, retry: false });
  }
  if (!res.ok || data.errcode !== 0) {
    const hint = data.errcode === 60020 ? "（出口 IP 未加入企业微信可信 IP，请检查可信 IP 或反代）" : "";
    throw new Error(`发送失败 (${data.errcode ?? res.status}): ${data.errmsg || "unknown"}${hint}`);
  }
  return data;
}

export class WeComNotifier {
  constructor({ wecomStore, getConnections, log = console.log }) {
    this.wecomStore = wecomStore;
    this.getConnections = getConnections;
    this.log = log;
    this.tokenCache = { key: "", token: "", expiresAt: 0 };
    this.streams = new Map();
    this.syncTimer = null;
    this.stopped = false;
  }

  start() {
    this.stopped = false;
    this.sync();
    this.syncTimer = setInterval(() => this.sync(), 15_000);
    if (typeof this.syncTimer.unref === "function") this.syncTimer.unref();
  }

  stop() {
    this.stopped = true;
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
    for (const stream of this.streams.values()) stream.stop();
    this.streams.clear();
  }

  reload() {
    this.tokenCache = { key: "", token: "", expiresAt: 0 };
    this.sync();
  }

  sync() {
    if (this.stopped) return;
    const cfg = this.wecomStore.getInternal();
    if (!cfg.enabled || !cfg.corpId || !cfg.corpSecret || !cfg.agentId) {
      for (const stream of this.streams.values()) stream.stop();
      this.streams.clear();
      return;
    }

    const targets = this.getConnections();
    const desired = new Map(targets.map((t) => [t.id, t]));

    for (const [id, stream] of this.streams.entries()) {
      const target = desired.get(id);
      if (!target || target.baseUrl !== stream.target.baseUrl || target.token !== stream.target.token) {
        stream.stop();
        this.streams.delete(id);
      }
    }

    for (const [id, target] of desired.entries()) {
      if (!this.streams.has(id)) {
        const stream = this._createStream(target);
        this.streams.set(id, stream);
        stream.connect();
      }
    }
  }

  _notify(text) {
    const cfg = this.wecomStore.getInternal();
    if (!cfg.enabled || !cfg.corpId || !cfg.corpSecret || !cfg.agentId) return;
    sendWeComMessage(cfg, text, { tokenCache: this.tokenCache }).catch((err) => {
      this.log(`[wecom] ${err.message}`);
    });
  }

  _createStream(target) {
    const seenIds = new Set();
    const recentErrors = new Map();
    let runAccounts = [];
    let lastState = null;
    let runSummarySent = false;
    let lastEventId = 0;
    let activeReq = null;
    let reconnectTimer = null;
    let watchdogTimer = null;
    let stopped = false;

    const prefix = () => (this.streams.size > 1 ? `[${target.name}] ` : "");

    const rememberId = (id) => {
      if (id == null) return true;
      if (seenIds.has(id)) return false;
      seenIds.add(id);
      if (seenIds.size > 4000) seenIds.delete(seenIds.values().next().value);
      return true;
    };

    const handleLog = (entry) => {
      if (!entry || !rememberId(entry.id)) return;
      if (Number.isFinite(Number(entry.id))) lastEventId = Number(entry.id);
      const cfg = this.wecomStore.getInternal();
      if (!cfg.enabled) return;

      const title = entry.title || "";
      const msg = String(entry.message || "").trim();
      const user = entry.user || "";

      if (title === "RUN-START") {
        runAccounts = [];
        runSummarySent = false;
        return;
      }

      if (title === "LOGIN-PASSWORDLESS" && cfg.notifyLoginCode) {
        const m = LOGIN_CODE_RE.exec(msg);
        if (m) {
          this._notify(
            `🔑 ${prefix()}微软积分需要批准登录\n账号：${user || "未知"}\n请在 Authenticator 选择数字：${m[1]}\n（约 60 秒内有效）`,
          );
        }
        return;
      }

      if (title === "ACCOUNT-END") {
        const m = ACCOUNT_END_ZH_RE.exec(msg) || ACCOUNT_END_EN_RE.exec(msg);
        if (m) {
          const partial = m[1] === "账户存在失败活动";
          runAccounts.push(`${partial ? "⚠️" : "✅"} ${m[2]}：${fmtSigned(m[3])}（${m[4]} → ${m[5]}）`);
        }
        return;
      }

      if (title === "RUN-END" && cfg.notifySummary) {
        const m = RUN_END_ZH_RE.exec(msg) || RUN_END_EN_RE.exec(msg);
        if (m) {
          runSummarySent = true;
          const hasIssue = m[1] === "账户处理结束，存在失败活动" || m[1] === "Run interrupted";
          const lines = [
            `${hasIssue ? "⚠️" : "✅"} ${prefix()}微软积分任务完成`,
            `处理账号：${m[2]} 个`,
            `本轮积分：${fmtSigned(m[3])}（${m[4]} → ${m[5]}）`,
            `运行耗时：${m[6]} 分钟`,
          ];
          if (runAccounts.length) lines.push("", ...runAccounts);
          this._notify(lines.join("\n"));
          runAccounts = [];
        }
        return;
      }

      if ((title === "ACCOUNT-ERROR" || (title === "FLOW" && entry.level === "error")) && cfg.notifyErrors) {
        const key = `${user}:${msg.slice(0, 80)}`;
        const now = Date.now();
        if (now - (recentErrors.get(key) || 0) < 10 * 60 * 1000) return;
        recentErrors.set(key, now);
        this._notify(`❌ ${prefix()}微软积分运行异常\n账号：${user || "主进程"}\n详情：${msg.slice(0, 300)}`);
      }
    };

    const handleStatus = (status) => {
      if (!status || !status.state) return;
      const cfg = this.wecomStore.getInternal();
      if (lastState === "running" && status.state === "idle" && !runSummarySent && cfg.enabled && cfg.notifyErrors) {
        const code = status.lastExit?.exitCode ?? status.lastExit?.code;
        if (code != null && code !== 0) {
          this._notify(`❌ ${prefix()}微软积分进程异常退出\n退出码：${code}\n请前往面板查看日志。`);
        }
      }
      lastState = status.state;
    };

    const scheduleReconnect = () => {
      if (stopped) return;
      if (watchdogTimer) clearTimeout(watchdogTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, 5000);
    };

    const connect = () => {
      if (stopped) return;
      let url;
      try {
        url = new URL(`${target.baseUrl.replace(/\/+$/, "")}/events?replay=0`);
      } catch {
        return;
      }
      const mod = url.protocol === "https:" ? https : http;
      const headers = { Accept: "text/event-stream" };
      if (target.token) headers.Authorization = `Bearer ${target.token}`;
      if (lastEventId > 0) headers["Last-Event-ID"] = String(lastEventId);

      const req = mod.request(url, { method: "GET", headers }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          scheduleReconnect();
          return;
        }
        const resetWatchdog = () => {
          if (watchdogTimer) clearTimeout(watchdogTimer);
          watchdogTimer = setTimeout(() => {
            req.destroy();
            scheduleReconnect();
          }, 45_000);
        };
        resetWatchdog();

        let buf = "";
        let eventName = "message";
        let dataLines = [];
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          resetWatchdog();
          buf += chunk;
          let idx;
          while ((idx = buf.indexOf("\n")) !== -1) {
            const line = buf.slice(0, idx).replace(/\r$/, "");
            buf = buf.slice(idx + 1);
            if (line === "") {
              if (dataLines.length) {
                try {
                  const payload = JSON.parse(dataLines.join("\n"));
                  if (eventName === "log") handleLog(payload);
                  else if (eventName === "status" || eventName === "hello") handleStatus(payload);
                } catch {}
              }
              eventName = "message";
              dataLines = [];
            } else if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
        });
        res.on("end", scheduleReconnect);
        res.on("error", scheduleReconnect);
      });
      activeReq = req;
      req.on("error", scheduleReconnect);
      req.end();
    };

    return {
      target,
      connect,
      stop() {
        stopped = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (watchdogTimer) clearTimeout(watchdogTimer);
        if (activeReq) {
          try { activeReq.destroy(); } catch {}
          activeReq = null;
        }
      },
    };
  }
}
