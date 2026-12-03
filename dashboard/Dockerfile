# Builds directly on mgrimace/rewards-dashboard without static index.html replacement.
# Dynamically injects zh-CN localization + visual Account/WeCom Settings UI + thin Chinese parser + built-in WeCom bridge.

ARG UPSTREAM_REPO=https://github.com/mgrimace/rewards-dashboard.git
ARG UPSTREAM_REF=main

FROM node:24-slim

ARG UPSTREAM_REPO
ARG UPSTREAM_REF

WORKDIR /usr/src/rewards-dashboard

ENV NODE_ENV=production \
    DATA_DIR=/data \
    TZ=Asia/Shanghai

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && git clone --depth 1 "${UPSTREAM_REPO}" /tmp/upstream-dash \
    && cd /tmp/upstream-dash \
    && if [ "${UPSTREAM_REF}" != "main" ]; then \
         git fetch --depth 1 origin "${UPSTREAM_REF}" && git checkout FETCH_HEAD; \
       fi \
    && cp -a /tmp/upstream-dash/rewards-dashboard/. /usr/src/rewards-dashboard/ \
    && UPSTREAM_VER="$(git describe --tags --always 2>/dev/null || echo "${UPSTREAM_REF}")" \
    && printf 'window.APP_VERSION = %s;\n' "\"${UPSTREAM_VER}-zh\"" > /usr/src/rewards-dashboard/public/version.js \
    && rm -rf /tmp/upstream-dash \
    && mkdir -p /data

# Wrap upstream parser.js cleanly so upstream updates are inherited automatically
RUN mv /usr/src/rewards-dashboard/lib/parser.js /usr/src/rewards-dashboard/lib/parser-upstream.js
COPY dashboard/parser-wrapper.js /usr/src/rewards-dashboard/lib/parser.js

# Copy zh-CN localization and visual settings UI assets
COPY dashboard/public/zh-CN.css /usr/src/rewards-dashboard/public/zh-CN.css
COPY dashboard/public/zh-CN.js /usr/src/rewards-dashboard/public/zh-CN.js
COPY dashboard/public/zh-CN.tsv /usr/src/rewards-dashboard/public/zh-CN.tsv
COPY dashboard/public/zh-settings.js /usr/src/rewards-dashboard/public/zh-settings.js

# Dynamically inject assets into upstream's latest index.html (survives upstream DOM refactors)
RUN node -e ' \
  const fs = require("node:fs"); \
  const p = "/usr/src/rewards-dashboard/public/index.html"; \
  let html = fs.readFileSync(p, "utf8"); \
  html = html.replace(/<html lang="[^"]*">/, "<html lang=\"zh-CN\">"); \
  const inject = "    <link rel=\"stylesheet\" href=\"/zh-CN.css\" />\n    <script src=\"/zh-CN.js\" defer></script>\n    <script src=\"/zh-settings.js\" defer></script>\n  </head>"; \
  if (!html.includes("/zh-CN.js")) html = html.replace("</head>", inject); \
  fs.writeFileSync(p, html, "utf8"); \
'

# Copy gateway & encrypted WeCom bridge
COPY shared/vault.mjs /usr/local/lib/rewards-zh/shared/vault.mjs
COPY dashboard/zh-wecom-store.mjs /usr/local/lib/rewards-zh/dashboard/zh-wecom-store.mjs
COPY dashboard/zh-wecom-bridge.mjs /usr/local/lib/rewards-zh/dashboard/zh-wecom-bridge.mjs
COPY dashboard/zh-gateway.mjs /usr/local/lib/rewards-zh/dashboard/zh-gateway.mjs

EXPOSE 8890

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8890)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "/usr/local/lib/rewards-zh/dashboard/zh-gateway.mjs"]
