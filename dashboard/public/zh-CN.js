// Local, deterministic UI localization. No external translation service.
(() => {
  'use strict';
  const dictionary = new Map();
  const normalize = text => text.replace(/\s+/g, ' ').trim();
  const raw = document.currentScript?.dataset.dictionary || '/zh-CN.tsv';
  const exact = text => dictionary.get(normalize(text));
  const configKeyLabels = {
    headless: 'Headless browser',
    continueOnBotWarning: 'Continue on bot warning',
    contintueOnBotWarning: 'Continue on bot warning (legacy spelling)',
    errorDiagnostics: 'Error diagnostics',
    ensureStreakProtection: 'Ensure streak protection',
    autoClaimPunchcardRewards: 'Auto-claim punchcard rewards',
    skipNonPointTasks: 'Skip non-point tasks',
    searchOnBingLocalQueries: 'Local queries for ExploreOnBing',
    'workers.doDailySet': 'Daily set',
    'workers.doClaimBonusPoints': 'Claim bonus points',
    'workers.doMorePromotions': 'More activities',
    'workers.doPunchCards': 'Punch cards',
    'workers.doAppPromotions': 'App promotions',
    'workers.doDesktopSearch': 'Desktop search',
    'workers.doMobileSearch': 'Mobile search',
    'workers.doBonusSearches': 'Bonus searches',
    'workers.doDailyCheckIn': 'Daily check-in',
    'workers.doReadToEarn': 'Read to earn',
    'workers.doActivateSearchPerk': 'Activate search perk',
    'workers.doVisualSearch': 'Visual search',
    'activities.urlReward': 'URL reward',
    'activities.searchOnBing': 'ExploreOnBing',
    'searchSettings.scrollRandomResults': 'Scroll random results',
    'searchSettings.clickRandomResults': 'Click random results',
    'searchSettings.runOnZeroPoints': 'Run on zero points',
    'searchSettings.useAccountLocale': 'Use account locale',
    'searchSettings.parallelSearching': 'Parallel searching',
    'searchSettings.clusterSearch': 'Cluster search',
    'experimental.apiSearch': 'API search',
    'experimental.apiSearchOnBing': 'API ExploreOnBing',
    'experimental.blockMedia': 'Block media',
    'experimental.edgeBrowsing': 'Edge browsing',
    'experimental.browserSearchApiReport': 'Browser search API report',
    debugLogs: 'Debug logs',
    'consoleLogFilter.enabled': 'Console log filter',
    'proxy.queryEngine': 'Proxy query engine requests',
    'proxy.ignoreCertificateErrors': 'Ignore certificate errors',
    'webhook.discord.enabled': 'Discord webhook',
    'webhook.telegram.enabled': 'Telegram webhook',
    'webhook.ntfy.enabled': 'ntfy webhook',
    'webhook.webhookLogFilter.enabled': 'Webhook log filter',
    sessionPath: 'Session path',
    rewardsMode: 'Rewards mode',
    clusters: 'Clusters',
    globalTimeout: 'Global timeout',
    accountDelay: 'Delay before next account',
    taskDelay: 'Delay between tasks',
    'searchSettings.maxBonusSearches': 'Max bonus searches',
    'searchSettings.maxSearchOnBingAttempts': 'Max Explore on Bing attempts',
    'searchSettings.searchResultVisitTime': 'Search result visit time',
    'searchSettings.searchDelay': 'Delay between searches',
    'searchSettings.readDelay': 'Delay for reading',
    'searchSettings.queryEngines': 'Query sources',
    'consoleLogFilter.mode': 'Console filter mode',
    'consoleLogFilter.levels': 'Console filter levels',
    'consoleLogFilter.keywords': 'Console filter keywords',
    'consoleLogFilter.regexPatterns': 'Console filter regex patterns',
    'webhook.discord.url': 'Discord webhook URL',
    'webhook.telegram.botToken': 'Telegram bot token',
    'webhook.telegram.chatId': 'Telegram chat ID',
    'webhook.ntfy.url': 'ntfy server URL',
    'webhook.ntfy.topic': 'ntfy topic',
    'webhook.ntfy.token': 'ntfy auth token',
    'webhook.ntfy.title': 'ntfy notification title',
    'webhook.ntfy.tags': 'ntfy tags',
    'webhook.ntfy.priority': 'ntfy priority',
    'webhook.webhookLogFilter.mode': 'Webhook filter mode',
    'webhook.webhookLogFilter.levels': 'Webhook filter levels',
    'webhook.webhookLogFilter.keywords': 'Webhook filter keywords',
    'webhook.webhookLogFilter.regexPatterns': 'Webhook filter regex patterns',
    'points goal': 'Points goal',
    prewarmDesktopLogin: '预热桌面端登录',
    'webhook.pushplus.enabled': 'PushPlus 推送通知',
    'webhook.serverchan.enabled': 'Server酱 推送通知',
    'webhook.clawbot.enabled': 'ClawBot 推送通知',
    'humanize.enabled': '拟人化防风控模式',
    'humanize.skipWhenCompletedToday': '今日已完成时跳过',
  };
  const v4CnSwitchLabels = {
    prewarmDesktopLogin: '预热桌面端登录',
    'webhook.pushplus.enabled': 'PushPlus 推送通知',
    'webhook.serverchan.enabled': 'Server酱 推送通知',
    'webhook.clawbot.enabled': 'ClawBot 推送通知',
    'humanize.enabled': '拟人化防风控模式',
    'humanize.skipWhenCompletedToday': '今日已完成时跳过',
  };
  const translateConfigKey = key => {
    const direct = configKeyLabels[key];
    if (direct) return exact(direct) || direct;
    const sub = /^(.+)\.(min|max)$/.exec(key);
    if (sub && configKeyLabels[sub[1]]) {
      const base = exact(configKeyLabels[sub[1]]) || configKeyLabels[sub[1]];
      return `${base}（${sub[2] === 'min' ? '最短' : '最长'}）`;
    }
    return key;
  };
  const translateConfigValue = val => {
    if (val === 'true') return '开启';
    if (val === 'false') return '关闭';
    const items = /^(\d+) items?$/.exec(val);
    if (items) return `${items[1]} 项`;
    return exact(val) || val;
  };
  const dayNamesZh = { Sun: '周日', Mon: '周一', Tue: '周二', Wed: '周三', Thu: '周四', Fri: '周五', Sat: '周六' };
  const formatCronTimes = text => text
    .replace(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/g, (_, h, m, p) => `${String((Number(h) % 12) + (p === 'PM' ? 12 : 0)).padStart(2, '0')}:${m}`)
    .replace(/,\s+and\s+/g, ' 和 ')
    .replace(/\s+and\s+/g, ' 和 ')
    .replace(/,\s+/g, '、');
  const formatCronDays = text => text
    .replace(/^Weekdays$/i, '工作日')
    .replace(/^Weekends$/i, '周末')
    .replace(/^Every (\d+) day\(s\) of the week$/i, '每周每隔 $1 天')
    .replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\b/g, d => dayNamesZh[d] || d)
    .replace(/,\s+/g, '、');
  const actionLabels = {
    start: '开始运行',
    run: '开始运行',
    stop: '停止运行',
    restart: '重新运行',
    cancel: '取消运行',
  };
  const rules = [
    [/^Saved: recommended webhook filter\. Applies on the next run\.$/, '已保存：推荐的 Webhook 过滤规则，下次运行时生效。'],
    [/^Saved: (\d+) fields?\. Applies on the next run\.$/, '已保存 $1 项配置更改，下次运行时生效。'],
    [/^Saved: (.+?) → (.+?)\. Applies on the next run\.$/, (_, k, v) => `已保存：${translateConfigKey(k)} → ${translateConfigValue(v)}，下次运行时生效。`],
    [/^Saved: (.+?)\. Applies on the next run\.$/, (_, v) => `已保存：${exact(v) || v}，下次运行时生效。`],
    [/^Synced (\d+) fields?\. Applies on the next run\.$/, '已同步 $1 个配置字段，下次运行时生效。'],
    [/^Schedule armed \((.+)\)\.$/, (_, t) => `定时任务已启用（${translate(t)}）。`],
    [/^Schedule disabled \((.+)\)\.$/, (_, t) => `定时任务已停用（${translate(t)}）。`],
    [/^Buffer filled to ([\d,]+) lines\.$/, '日志缓存已加载至 $1 行。'],
    [/^([a-zA-Z0-9_-]+) sent\.$/, (_, a) => `已发送「${actionLabels[a.toLowerCase()] || a}」指令。`],
    [/^Not valid JSON: (.+)$/, 'JSON 格式无效：$1'],
    [/^(\d[\d,]*) lines buffered$/, '$1 条日志已缓存'],
    [/^(\d[\d,]*) of (\d[\d,]*) done$/, '已完成 $1 / $2 项'],
    [/^(\d+) need(?:s)? attention$/, '$1 项需要处理'],
    [/^(\d+) unverified$/, '$1 项未验证'],
    [/^(\d+) unverifiable$/, '$1 项未验证'],
    [/^(\d+) locked$/, '$1 项未解锁'],
    [/^(\d+) protection days? left$/, '剩余保护 $1 天'],
    [/^(\d+) days? left$/, '剩余 $1 天'],
    [/^(\d+) days? current streak$/, '当前连续 $1 天'],
    [/^(\d+) days?$/, '$1 天'],
    [/^Level (\d+)$/, '等级 $1'],
    [/^(\d+)d ago$/, '$1 天前'],
    [/^(\d+)h (\d+)m ago$/, '$1 小时 $2 分钟前'],
    [/^(\d+)d (\d+)h ago$/, '$1 天 $2 小时前'],
    [/^(\d+)h ago$/, '$1 小时前'],
    [/^(\d+)m ago$/, '$1 分钟前'],
    [/^(.+) \((just now)\)$/, '$1（刚刚）'],
    [/^(\d+)\/(\d+) done$/, '已完成 $1 / $2 个账号'],
    [/^([+\-]?[\d,.]+)\s*points$/, '$1 积分'],
    [/^([+\-]?[\d,.]+)\s*pts today$/, '今日 $1 积分'],
    [/^(.+?\d.*?) today$/, '今日 $1'],
    [/^([+\-]?[\d,.]+)\s*pts earned$/, '获得 $1 积分'],
    [/^([\d,]+) pts available in the mobile app$/, '移动端 App 还有 $1 积分可领'],
    [/^([+\-\d,.]+)\s*pts$/, '$1 积分'],
    [/^PC ([\d,]+) · Mobile ([\d,]+)(?: · Bonus ([\d,]+))?$/, (_, d, m, b) => `桌面 ${d} · 移动 ${m}${b ? ` · 额外 ${b}` : ''}`],
    [/^Gained, but the script did not tie these to an activity; about ([\d,]+) lines up with the unreported activities above \(balance change\)$/, '已获得积分，但脚本未归属到具体活动；约 $1 分与上方未报告积分的活动余额变化对应'],
    [/^(\d+) accounts processed$/, '已处理 $1 个账号'],
    [/^(\d+)\/(\d+) accounts$/, '$1 / $2 个账号'],
    [/^([+\-]?[\d,.]+) points over (\d+) days$/, '$2 天内获得 $1 积分'],
    [/^(\d+) days? with a run$/, '$1 天有运行记录'],
    [/^(\d+) captures? in (.+)$/, '$2 中有 $1 份快照'],
    [/^Sessions cleared for (.+)\.$/, '已清除 $1 的登录会话。'],
    [/^Clear stored sessions for (.+)\? This logs the account out immediately — it will need to sign back in \(and re-approve 2FA if used\) on its next run\.$/, '清除 $1 的登录会话？此账号会立即注销，下次运行需要重新登录并完成两步验证。'],
    [/^(\d+)h (\d+)m$/, '$1 小时 $2 分钟'],
    [/^(\d+)m (\d+)s$/, '$1 分 $2 秒'],
    [/^(\d+)h$/, '$1 小时'],
    [/^(\d+)m$/, '$1 分钟'],
    [/^(\d+)s$/, '$1 秒'],
    [/^next account in ~([\d]+)s(.*)$/, '约 $1 秒后开始下一个账号$2'],
    [/^Started ACCOUNT_(\d+) only \((.+)\)\.$/, '已单独启动账号 ACCOUNT_$1（$2）。'],
    [/^Started (\d+)\/(\d+) selected accounts\.$/, '已启动所选的 $1 / $2 个账号。'],
    [/^Removed (.+) from the dashboard\.$/, '已从面板移除 $1。'],
    [/^Failed: (.+)$/, '失败：$1'],
    [/^Every (\d+) minutes?$/i, '每 $1 分钟'],
    [/^Every (\d+) hours?$/i, '每 $1 小时'],
    [/^Every day at (.+)$/i, (_, t) => `每天 ${formatCronTimes(t)}`],
    [/^Daily at (.+)$/i, (_, t) => `每天 ${formatCronTimes(t)}`],
    [/^(Weekdays|Weekends|Every \d+ day\(s\) of the week|(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)(?:,\s*(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat))*) at (.+)$/, (_, d, t) => `${formatCronDays(d)} ${formatCronTimes(t)}`],
    [/^At (\d\d:\d\d)(.*)$/, '在 $1$2'],
    [/^Show items$/, '显示子项'], [/^Hide items$/, '隐藏子项'],
    [/^Clear (mobile|desktop|both) sessions?$/i, (_, p) => `清除${p.toLowerCase() === 'mobile' ? '移动端' : p.toLowerCase() === 'desktop' ? '桌面端' : '两端'}登录会话`],
    [/^Script: (.+)$/, '脚本：$1'],
    [/^Microsoft Rewards Script:(.+)$/, '积分脚本：$1'],
    [/^Expires in (\d+)s$/, '$1 秒后过期'],
    [/^Login approval needed for (.+): select number (\d+)\. Expires in 60 seconds\.$/, '$1 需要批准登录，请选择数字 $2，60 秒后过期。'],
    [/^Login approval needed on (.+) for (.+): select number (\d+)\. Expires in 60 seconds\.$/, '服务器 $1 上的 $2 需要批准登录，请选择数字 $3，60 秒后过期。'],
    [/^Microsoft Rewards Dashboard:(.+)$/, '微软积分面板：$1'],
    [/^Theme: (.+)$/, '主题：$1'],
    [/^Edit (.+)$/, '编辑 $1'],
    [/^Reorder (.+)$/, '调整 $1 顺序'],
    [/^Export (.+)$/, '导出 $1'],
    [/^Confirm remove (.+)$/, '确认移除 $1'],
    [/^Remove (.+)$/, '移除 $1'],
    [/^Checked (.+)$/, '检查于 $1'],
    [/^Export saved in the data directory as (.+)\. Automatic run settings are preserved\.$/, '已导出到数据目录：$1（已保留自动运行设置）。'],
    [/^Run only ACCOUNT_(\d+)$/, '仅运行 ACCOUNT_$1'],
    [/^Select ACCOUNT_(\d+) for a batch run$/, '选择 ACCOUNT_$1 参与批量运行'],
    [/^(\d+) servers scheduled$/, '已为 $1 台服务器设置定时任务'],
    [/^Started selected accounts on (\d+) server\(s\)\.$/, '已在 $1 台服务器上启动所选账号。'],
    [/^Some runs failed: (.+)$/, '部分任务启动失败：$1'],
    [/^Unable to validate cron: (.+)$/, '无法校验 Cron 表达式：$1'],
    [/^Control API returned HTTP (\d+)\.$/, '控制 API 返回 HTTP $1。'],
    [/^Status unavailable \((.+)\)$/, '状态不可用（$1）'],
    [/^(.+) \(removed\)$/, '$1（已移除）'],
    [/^(.+) \(disabled\)$/, '$1（已禁用）'],
    [/^Est\. ~(.+) left$/, (_, d) => `预计剩余约 ${translate(d)}`],
    [/^starts in (.+)$/, (_, d) => `约 ${translate(d)}后开始`],
    [/^(\d+) clusters?$/, '$1 个并发组'],
    [/^Is worth \((.+)\)$/, '对应面值（$1）'],
    [/^Points per 1 (.+)$/, '每 1 $1 所需积分'],
    [/^([\d,.]+) pts per (.+)$/, '$1 积分 / $2'],
    [/^e\.g\. (.+)$/, '例如 $1'],
  ];
  const fragments = [
    [' — fire runs on the schedule below', ' — 按以下计划执行任务'],
    ['Two schedulers are available — pick the one that fits your setup', '有两种调度方式，请选择一种'],
    ['Both schedulers are currently enabled — runs may double-fire. Disable one of them below.', '两处调度均已启用，可能重复运行。请关闭其中一处。'],
    ['The control API exposes full local email addresses but never sends passwords, recovery addresses, TOTP secrets, or proxy credentials.', '控制 API 可显示完整邮箱地址，但不会发送密码、恢复邮箱、TOTP 密钥或代理凭据。'],
    ['The control API hasn’t recorded any runs yet. Runs it launches itself (manually or on a schedule) show up here.', '控制 API 尚未记录运行。通过 API 手动或定时启动的任务会显示在此处。'],
    ['No error captures — nothing has gone wrong badly enough to be worth a screenshot. Captures need', '暂无错误快照。需要在脚本配置中启用'],
    ['enabled in the bot’s config.', '才能保存快照。'],
    ['Enable viewing of sensitive secrets. Requires', '允许查看敏感密钥，需要启用'],
    ['Config writes are disabled on the control API. Set', '控制 API 未开启配置写入。请在脚本容器环境变量中设置'],
    ['in the bot’s environment and restart it.', '并重启容器。'],
    ['The control API refused to reveal secrets. Set', '控制 API 拒绝显示密钥。请设置'],
    [') on it to enable this.', '）以启用此功能。'],
    ['(and an', '（以及'],
    ['That change would write', '此更改会将'],
    ['on the control API and tick “Reveal secrets” first.', '（控制 API 设置）并先勾选“显示密钥”。'],
    ['on the control API.', '（控制 API 设置）。'],
    ['over a real secret. Enable', '覆盖真实密钥。请启用'],
    ['(authenticated)', '（已认证）'], ['(estimated)', '（估算）'],
    ['(latest)', '（最新）'], ['(for example punch card steps)', '（例如打卡步骤）'],
  ];
  function translate(text) {
    const n = normalize(text);
    if (!n || !/[A-Za-z]/.test(n)) return text;
    let translated = exact(n);
    if (!translated) {
      for (const [pattern, replacement] of rules) {
        if (pattern.test(n)) { translated = n.replace(pattern, replacement); break; }
      }
    }
    if (!translated) {
      const resets = n.match(/^Resets in (.+?)( \(estimated\))?$/);
      if (resets) translated = `距离重置还有 ${translate(resets[1])}${resets[2] ? '（估算）' : ''}`;
    }
    if (!translated) {
      const serverConfirm = n.match(/^(.+?) Server: (.+)$/);
      if (serverConfirm) {
        const left = translate(serverConfirm[1]);
        if (left !== serverConfirm[1]) translated = `${left}\n\n服务器：${translate(serverConfirm[2])}`;
      }
    }
    if (!translated) {
      const batchConfirm = n.match(/^Start selected accounts on these servers\?\s+(.+)$/);
      if (batchConfirm) translated = `在以下服务器启动所选账号？\n\n${batchConfirm[1]}`;
    }
    if (!translated) {
      const testRes = n.match(/^(.+?): (Connected and authenticated\.|Control API .+|Unexpected Control API response\.)$/);
      if (testRes) translated = `${translate(testRes[1])}：${translate(testRes[2])}`;
    }
    if (!translated) {
      let out = n;
      for (const [a, b] of fragments) out = out.replace(a.trim(), b.trim());
      if (out !== n) translated = out;
    }
    if (!translated && n.includes(' · ')) {
      const out = n.split(' · ').map(part => translate(part)).join(' · ');
      if (out !== n) translated = out;
    }
    if (!translated) {
      const prefix = n.match(/^([^A-Za-z]+)([A-Za-z][\s\S]*)$/);
      if (prefix) {
        const rest = translate(prefix[2]);
        if (rest !== prefix[2]) translated = prefix[1] + rest;
      }
    }
    if (!translated) {
      const delay = n.match(/^(.+) — (min|max)$/);
      if (delay && exact(delay[1])) translated = exact(delay[1]) + (delay[2] === 'min' ? ' — 最短' : ' — 最长');
      const last = n.match(/^Last Run: (.+)$/);
      if (last) translated = '上次运行：' + translate(last[1]);
      const relative = n.match(/^(run starts in|started|next run) (.+)$/);
      if (relative) translated = ({'run starts in':'任务开始倒计时：','started':'开始于：','next run':'下次运行：'})[relative[1]] + translate(relative[2]);
      const footer = n.match(/^微软积分面板：(.*)$/);
      if (footer && exact(footer[1])) translated = '微软积分面板：' + exact(footer[1]);
    }
    if (!translated) return text;
    translated = translated.replace(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/g, (_, h, m, p) => `${String((Number(h) % 12) + (p === 'PM' ? 12 : 0)).padStart(2, '0')}:${m}`);
    translated = translated.replace(/\bjust now\b/g, '刚刚').replace(/\bDevelopment\b/g, '开发版');
    return text.replace(/\S[\s\S]*\S|\S/, translated);
  }
  const skip = 'script,style,pre,code,textarea,input,.log-line,.act-item-name,.log-account,.log-tag,[data-no-translate],[translate="no"]';
  function scan(root) {
    if (root.nodeType === Node.TEXT_NODE) {
      if (!root.parentElement?.closest(skip)) {
        let value = root.nodeValue;
        // Upstream util.js fmtRelative() returns "just now" for future nextRunAt timestamps.
        if (root.parentElement?.id === 'schedNext') {
          value = value.replace(/\s*(?:\(just now\)|（刚刚）)\s*$/, '');
        }
        // Contextual glue word in webhookFilterTipHtml(): "Set <strong>Webhook log filter</strong> to <em>on</em>..."
        if (normalize(value) === 'to' && root.parentElement?.classList?.contains('cfg-tip')) {
          value = value.replace('to', '为');
        }
        value = translate(value);
        if (value !== root.nodeValue) root.nodeValue = value;
      }
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.tagName === 'INPUT' || root.tagName === 'TEXTAREA') {
      if (!root.closest('[data-no-translate],[translate="no"]')) {
        for (const name of ['placeholder', 'aria-label', 'title']) {
          if (!root.hasAttribute(name)) continue;
          const old = root.getAttribute(name);
          const value = translate(old);
          if (old !== value) root.setAttribute(name, value);
        }
      }
      return;
    }
    if (root.closest(skip)) return;
    if (root.classList?.contains('switch')) {
      const input = root.querySelector?.('input[data-path]');
      const key = input?.getAttribute?.('data-path');
      if (key) {
        let customLabel = v4CnSwitchLabels[key];
        if (!customLabel && !configKeyLabels[key] && key.endsWith('.enabled')) {
          const parentKey = key.slice(0, -'.enabled'.length).split('.').pop();
          if (parentKey) customLabel = `${parentKey} 启用`;
        }
        if (customLabel) {
          input.setAttribute('aria-label', customLabel);
          const labelEl = root.querySelector?.('.cfg-help-label');
          if (labelEl) {
            labelEl.textContent = customLabel;
            if (!labelEl.getAttribute('title')) labelEl.setAttribute('title', key);
            labelEl.setAttribute('data-no-translate', '1');
          }
        }
      }
    }
    for (const name of ['title', 'aria-label', 'placeholder', 'alt']) {
      if (!root.hasAttribute(name)) continue;
      const old = root.getAttribute(name);
      const value = translate(old);
      if (old !== value) root.setAttribute(name, value);
    }
    for (const child of [...root.childNodes]) scan(child);
  }
  async function init() {
    try {
      const response = await fetch(raw, { cache: 'no-store' });
      if (!response.ok) throw new Error('dictionary unavailable');
      for (const line of (await response.text()).split(/\r?\n/)) {
        const tab = line.indexOf('\t');
        if (tab > 0) dictionary.set(normalize(line.slice(0, tab)), line.slice(tab + 1));
      }
      document.documentElement.lang = 'zh-CN';
      document.title = '微软积分管理面板';
      const originalConfirm = window.confirm.bind(window);
      window.confirm = message => originalConfirm(translate(String(message)));
      const originalAlert = window.alert.bind(window);
      window.alert = message => originalAlert(translate(String(message)));
      window.rewardsZh = Object.freeze({ translate });
      scan(document.body);
      const roots = new Set();
      let scheduled = false;
      const observer = new MutationObserver(records => {
        for (const record of records) {
          if (record.type === 'characterData') roots.add(record.target);
          else if (record.type === 'attributes') roots.add(record.target);
          else for (const child of record.addedNodes) roots.add(child);
        }
        if (!scheduled && roots.size) {
          scheduled = true;
          requestAnimationFrame(() => {
            scheduled = false;
            const pending = [...roots]; roots.clear();
            for (const root of pending) if (root.isConnected) scan(root);
          });
        }
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['title', 'aria-label', 'placeholder', 'alt'] });
    } catch {
      console.error('[zh-CN] 中文词典加载失败。');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
