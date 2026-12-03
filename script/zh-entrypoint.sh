#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="/usr/src/microsoft-rewards-script"

if [ "${API_MODE:-false}" = "true" ]; then
  export PLAYWRIGHT_BROWSERS_PATH=0
  : "${TZ:=Asia/Shanghai}"
  export TZ
  ln -snf "/usr/share/zoneinfo/$TZ" /etc/localtime
  echo "$TZ" > /etc/timezone
  dpkg-reconfigure -f noninteractive tzdata >/dev/null 2>&1 || true

  CONFIG_FILE="$SCRIPT_DIR/config/config.json"
  CONFIG_EXAMPLE="$SCRIPT_DIR/config.example.json"
  mkdir -p "$SCRIPT_DIR/config" "$SCRIPT_DIR/sessions" "$SCRIPT_DIR/logs" "$SCRIPT_DIR/diagnostics"

  if [ -f "$CONFIG_EXAMPLE" ] && [ ! -d "$CONFIG_FILE" ]; then
    SYNC_ARGS=(--config "$CONFIG_FILE" --example "$CONFIG_EXAMPLE")
    [ "${CONFIG_AUTO_SYNC:-false}" = "true" ] && SYNC_ARGS+=(--patch)
    node "$SCRIPT_DIR/dist/util/ConfigSync.js" sync "${SYNC_ARGS[@]}" || true
    node "$SCRIPT_DIR/dist/util/ConfigEnvOverrides.js" apply --config "$CONFIG_FILE" || true
    ln -sf "$CONFIG_FILE" "$SCRIPT_DIR/config.json"
  fi

  # Mirror upstream cron setup in API_MODE (supports schedule.json override or CRON_SCHEDULE)
  SCHEDULE_OVERRIDE="${SCHEDULE_FILE:-$SCRIPT_DIR/config/schedule.json}"
  if [ -f "$SCHEDULE_OVERRIDE" ]; then
    echo "[zh-entrypoint] Found $SCHEDULE_OVERRIDE - applying schedule override."
    if node "$SCRIPT_DIR/scripts/api/apply-schedule.js"; then
      cron -f &
    fi
  elif [ -n "${CRON_SCHEDULE:-}" ] && [ -f /etc/cron.d/microsoft-rewards-cron.template ]; then
    envsubst < /etc/cron.d/microsoft-rewards-cron.template > /etc/cron.d/microsoft-rewards-cron
    chmod 0644 /etc/cron.d/microsoft-rewards-cron
    crontab /etc/cron.d/microsoft-rewards-cron
    cron -f &
    echo "[zh-entrypoint] Cron started in background (schedule: $CRON_SCHEDULE, TZ: $TZ)"
  fi

  exec node /usr/local/lib/rewards-zh/script/zh-api-proxy.mjs
fi

exec /usr/local/bin/entrypoint-upstream.sh "$@"
