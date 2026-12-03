# Microsoft Rewards ZH（双镜像懒人增强版）

基于上游 [chiihero/Microsoft-Rewards-Script (`V4-china`)](https://github.com/chiihero/Microsoft-Rewards-Script) 与 [mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard) 构建的中文增强 Docker 双镜像方案，支持 **网页可视化配置微软账号与企业微信应用通知**，并通过 GitHub Actions 每天自动检测上游更新、构建多架构（`amd64` / `arm64`）镜像推送到 GHCR。

## 核心特性

- **零 `.env` 文件开箱即用**：只需 1 份 `compose.yaml`，启动后打开网页就能直接配微软账号和企业微信通知，告别 SSH + `nano`。
- **网页端「账号与通知」可视化管理**：
  - 支持增删改微软账号（支持密码登录 / 无密码 Authenticator 批准 / TOTP / 独立代理），保存后**免重启容器即时生效**；
  - 内置企业微信自建应用通知（支持自定义反代域名），提供 **「发送测试消息」** 按钮一键验证，实时推送 **无密码登录两位数验证码 / 运行完成积分汇总 / 异常告警**；
  - 同时完全兼容传统环境变量方式（`ACCOUNT_N_*` / `WECOM_*`）。
- **安全加密存储**：
  - 密码、TOTP、代理凭据、企业微信 Secret 均使用 **AES-256-GCM** 加密落盘（文件权限 `0600`），**写入后永不回显给浏览器**；
  - 支持面板 Basic Auth 登录保护（`DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`）。
- **不惧上游更新的架构**：
  - **脚本镜像** (`ghcr.io/leo1521/microsoft-rewards-zh-script:latest`)：零修改上游代码，外挂轻量代理支持账号加密热重载；
  - **面板镜像** (`ghcr.io/leo1521/microsoft-rewards-zh-dashboard:latest`)：构建时动态向最新 `index.html` 注入中文汉化与设置页，薄封装 `lib/parser.js` 兼容 `V4-china` 中文日志，上游 UI 重构也不会白屏。
- **内置每天不定时运行两次**：默认每天 `01:00–05:00` 与 `13:00–17:00` 随机休眠后执行。

---

## 快速部署（Docker Compose / Unraid）

1. 复制 [compose.yaml](./compose.yaml)（Unraid 用户将 `./data/...` 替换为绝对路径，例如 `/mnt/user/appdata/bing_rewards/...`）。
2. 把其中的 `API_TOKEN` 改成你自己的随机字符串（两个服务保持一致）；如果公网访问，请取消注释并设置 `DASHBOARD_USERNAME` 和 `DASHBOARD_PASSWORD`。
3. 启动服务：
   ```bash
   docker compose up -d
   ```
4. 浏览器打开 `http://<你的NAS-IP>:8890`，点击顶部标签页 **「账号与通知」**：
   - 点击 **「+ 添加账号」** 填入微软邮箱（密码可选，留空即走手机 Authenticator 无密码登录）；
   - 填写企业微信 `CorpID`、`Secret`、`AgentId`（家宽无固定 IP 可填反代域名），点 **「发送测试消息」** 验证通过后保存；
   - 点击顶部 **「开始运行」** 即可体验！

> **定时任务提示**：在面板 **「定时任务」** 页里，保持 **由脚本容器调度（Docker cron）** 开启、**由面板调度** 关闭即可实现随机延迟防风控，避免两处同时启用导致重复运行。

---

## 镜像说明与自动更新

| 镜像 | 地址 | 上游来源 |
| --- | --- | --- |
| 脚本镜像 | `ghcr.io/leo1521/microsoft-rewards-zh-script:latest` | `chiihero/Microsoft-Rewards-Script` (`V4-china`) |
| 面板+通知镜像 | `ghcr.io/leo1521/microsoft-rewards-zh-dashboard:latest` | `mgrimace/rewards-dashboard` (`main`) |

GitHub Actions 每天北京时间 `04:00` 自动检查两个上游仓库：
- 仅在检测到上游新提交或本仓库代码变动时触发对应镜像重建；
- 也可在仓库 **Actions → Build & Sync Upstream Images → Run workflow** 手动触发重建。

---

## 致谢与协议

- 上游脚本：[chiihero/Microsoft-Rewards-Script](https://github.com/chiihero/Microsoft-Rewards-Script) / [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script)
- 上游面板：[mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard)
- 本项目遵循 **GPL-3.0** 开源协议。
