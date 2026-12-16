# Builds directly on chiihero/Microsoft-Rewards-Script (V4-cn) without modifying upstream source.
# Adds encrypted WebUI account vault + /zh-accounts Control API proxy.

ARG UPSTREAM_REPO=https://github.com/chiihero/Microsoft-Rewards-Script.git
ARG UPSTREAM_BRANCH=V4-cn
ARG UPSTREAM_REF=V4-cn

FROM node:24-slim AS builder

ARG UPSTREAM_REPO
ARG UPSTREAM_BRANCH
ARG UPSTREAM_REF

WORKDIR /usr/src/microsoft-rewards-script

RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && git clone --depth 1 --branch "${UPSTREAM_BRANCH}" "${UPSTREAM_REPO}" . \
    && if [ "${UPSTREAM_REF}" != "${UPSTREAM_BRANCH}" ]; then \
         git fetch --depth 1 origin "${UPSTREAM_REF}" && git checkout FETCH_HEAD; \
       fi

RUN npm ci --ignore-scripts \
    && npm run build \
    && rm -rf node_modules \
    && npm ci --omit=dev --ignore-scripts

FROM node:24-slim AS runtime

WORKDIR /usr/src/microsoft-rewards-script

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=0 \
    TZ=Asia/Shanghai

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    cron \
    curl \
    gettext-base \
    procps \
    tzdata \
    fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /usr/src/microsoft-rewards-script/dist ./dist
COPY --from=builder /usr/src/microsoft-rewards-script/package*.json ./
COPY --from=builder /usr/src/microsoft-rewards-script/node_modules ./node_modules
COPY --from=builder /usr/src/microsoft-rewards-script/config.example.json ./config.example.json
COPY --from=builder --chmod=755 /usr/src/microsoft-rewards-script/scripts/docker/run_daily.sh ./scripts/docker/run_daily.sh
COPY --from=builder --chmod=755 /usr/src/microsoft-rewards-script/scripts/docker/healthcheck.sh ./scripts/docker/healthcheck.sh
COPY --from=builder --chmod=755 /usr/src/microsoft-rewards-script/scripts/api/ ./scripts/api/
COPY --from=builder --chmod=644 /usr/src/microsoft-rewards-script/scripts/env.js ./scripts/env.js
COPY --from=builder --chmod=644 /usr/src/microsoft-rewards-script/scripts/package.json ./scripts/package.json
COPY --from=builder --chmod=644 /usr/src/microsoft-rewards-script/src/crontab.template /etc/cron.d/microsoft-rewards-cron.template
COPY --from=builder --chmod=755 /usr/src/microsoft-rewards-script/scripts/docker/entrypoint.sh /usr/local/bin/entrypoint-upstream.sh

RUN set -eux; \
    npx patchright install --with-deps --only-shell chromium; \
    rm -rf /var/lib/apt/lists/*

# Non-invasive zh account vault & Control API proxy
COPY shared/vault.mjs /usr/local/lib/rewards-zh/shared/vault.mjs
COPY script/zh-account-store.mjs /usr/local/lib/rewards-zh/script/zh-account-store.mjs
COPY script/zh-api-proxy.mjs /usr/local/lib/rewards-zh/script/zh-api-proxy.mjs
COPY --chmod=755 script/zh-entrypoint.sh /usr/local/bin/zh-entrypoint.sh

EXPOSE 3010

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD scripts/docker/healthcheck.sh

ENTRYPOINT ["/usr/local/bin/zh-entrypoint.sh"]
CMD ["sh", "-c", "echo 'Container started.'"]
