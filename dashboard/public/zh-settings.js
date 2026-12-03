// Visual "账号与通知" tab injected non-invasively into rewards-dashboard.
// Manages encrypted Microsoft accounts and Enterprise WeChat (WeCom) app notifications.
(() => {
  'use strict';

  const TAB_ID = 'zh-settings';
  let mounted = false;
  let accounts = [];
  let accountsError = '';
  let editingAccount = null; // null | 'new' | account object
  let wecom = null;
  let authEnabled = true;
  let panelEl = null;
  let tabBtnEl = null;

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  function currentServerId() {
    return document.getElementById('serverSelect')?.value || localStorage.getItem('selectedServerId') || '';
  }

  async function apiJson(url, opts = {}) {
    const headers = { Accept: 'application/json', ...(opts.headers || {}) };
    const sid = currentServerId();
    if (sid) headers['X-Server-ID'] = sid;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store',
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
    if (!res.ok) throw new Error(data.error || `请求失败 (HTTP ${res.status})`);
    return data;
  }

  function showNotice(id, text, ok) {
    const el = panelEl?.querySelector(`#${id}`);
    if (!el) return;
    el.hidden = false;
    el.className = `zh-msg ${ok ? 'zh-msg--ok' : 'zh-msg--err'}`;
    el.textContent = text;
  }

  async function loadAll() {
    accountsError = '';
    const [accRes, wecomRes] = await Promise.allSettled([
      apiJson('/api/zh/accounts'),
      apiJson('/api/zh/wecom'),
    ]);
    if (accRes.status === 'fulfilled') {
      accounts = accRes.value.accounts || [];
    } else {
      accounts = [];
      accountsError = accRes.reason?.message || '无法加载账号列表';
    }
    if (wecomRes.status === 'fulfilled') {
      wecom = wecomRes.value.wecom || null;
      authEnabled = Boolean(wecomRes.value.authEnabled);
    }
    render();
  }

  function renderAccountForm(acc) {
    const isEdit = acc && acc !== 'new';
    const data = isEdit ? acc : {};
    return `
      <form id="zhAccountForm" class="zh-form" data-no-translate>
        <h4>${isEdit ? `编辑账号：${esc(data.email)}` : '添加微软账号'}</h4>
        <div class="zh-grid">
          <label class="field">
            <span>微软邮箱 *</span>
            <input class="input" name="email" type="email" required autocomplete="off"
              placeholder="example@outlook.com" value="${esc(data.email || '')}">
          </label>
          <label class="field">
            <span>登录密码（无密码登录可留空）</span>
            <input class="input" name="password" type="password" autocomplete="new-password"
              placeholder="${data.hasPassword ? '已加密保存（留空保持不变）' : '留空则走 Authenticator 无密码批准'}">
          </label>
          <label class="field">
            <span>TOTP 两步验证密钥（可选）</span>
            <input class="input" name="totpSecret" type="password" autocomplete="off"
              placeholder="${data.hasTotp ? '已加密保存（留空保持不变）' : '可留空'}">
          </label>
          <label class="field">
            <span>恢复邮箱（可选）</span>
            <input class="input" name="recoveryEmail" type="email" autocomplete="off"
              placeholder="${data.hasRecoveryEmail ? '已加密保存（留空保持不变）' : '可留空'}">
          </label>
          <label class="field">
            <span>地区代码（Geo Locale）</span>
            <input class="input" name="geoLocale" autocomplete="off" value="${esc(data.geoLocale || 'CN')}" placeholder="CN / US / auto">
          </label>
          <label class="field">
            <span>语言代码（Lang Code）</span>
            <input class="input" name="langCode" autocomplete="off" value="${esc(data.langCode || 'zh-CN')}" placeholder="zh-CN / en">
          </label>
          <label class="field">
            <span>独立代理地址（可选，如 http://1.2.3.4）</span>
            <input class="input" name="proxyUrl" autocomplete="off" value="${esc(data.proxy?.url || '')}" placeholder="留空不使用代理">
          </label>
          <label class="field">
            <span>代理端口（可选）</span>
            <input class="input" name="proxyPort" autocomplete="off" value="${esc(data.proxy?.port || '')}" placeholder="例如 7890">
          </label>
          <label class="field">
            <span>代理用户名（可选）</span>
            <input class="input" name="proxyUsername" autocomplete="off"
              placeholder="${data.proxy?.hasCredentials ? '已加密保存（留空保持不变）' : '可留空'}">
          </label>
          <label class="field">
            <span>代理密码（可选）</span>
            <input class="input" name="proxyPassword" type="password" autocomplete="new-password"
              placeholder="${data.proxy?.hasCredentials ? '已加密保存（留空保持不变）' : '可留空'}">
          </label>
        </div>
        <div class="zh-checks">
          <label class="zh-check">
            <input type="checkbox" name="saveFingerprintMobile" ${data.saveFingerprintMobile !== false ? 'checked' : ''}>
            <span>持久化移动端指纹</span>
          </label>
          <label class="zh-check">
            <input type="checkbox" name="saveFingerprintDesktop" ${data.saveFingerprintDesktop !== false ? 'checked' : ''}>
            <span>持久化桌面端指纹</span>
          </label>
          ${data.hasPassword ? '<label class="zh-check"><input type="checkbox" name="clearPassword"><span>清除已保存密码（改用无密码登录）</span></label>' : ''}
          ${data.hasTotp ? '<label class="zh-check"><input type="checkbox" name="clearTotp"><span>清除 TOTP 密钥</span></label>' : ''}
          ${data.proxy?.hasCredentials ? '<label class="zh-check"><input type="checkbox" name="clearProxyCredentials"><span>清除代理凭据</span></label>' : ''}
        </div>
        <div class="zh-form-actions">
          <button type="submit" class="btn btn-primary">${isEdit ? '保存并即时生效' : '保存账号并即时生效'}</button>
          <button type="button" class="btn" data-zh-action="cancel-account">取消</button>
        </div>
      </form>
    `;
  }

  function render() {
    if (!panelEl) return;
    const w = wecom || {
      enabled: false,
      corpId: '',
      hasCorpSecret: false,
      agentId: '',
      toUser: '@all',
      apiBase: 'https://qyapi.weixin.qq.com',
      notifyLoginCode: true,
      notifySummary: true,
      notifyErrors: true,
    };

    panelEl.innerHTML = `
      <div class="zh-stack" data-no-translate>
        ${!authEnabled ? `
          <div class="zh-banner-warn">
            <strong>安全提示：</strong>当前面板未开启登录密码保护（<code>DASHBOARD_USERNAME</code> / <code>DASHBOARD_PASSWORD</code> 为空）。仅建议在受信内网中使用；如需公网访问，请务必在 Compose 中开启登录鉴权。
          </div>
        ` : ''}

        <section class="panel">
          <div class="panel-head">
            <h2>微软账号管理（加密存储）</h2>
            <button type="button" class="btn btn-primary" data-zh-action="add-account" ${editingAccount ? 'disabled' : ''}>+ 添加账号</button>
          </div>
          <p class="hint">密码、TOTP 与代理凭据在脚本容器内使用 AES-256-GCM 加密落盘，写入后永不回显；保存后免重启容器自动生效（任务空闲时）。</p>
          <div id="zhAccountMsg" class="zh-msg" hidden></div>
          ${accountsError ? `<div class="zh-msg zh-msg--err">${esc(accountsError)}</div>` : ''}
          ${editingAccount ? renderAccountForm(editingAccount) : ''}
          <div class="zh-card-list">
            ${accounts.length ? accounts.map((a) => `
              <div class="zh-item-row">
                <div class="zh-item-main">
                  <div class="zh-item-title">
                    <span>ACCOUNT_${a.index} · ${esc(a.email)}</span>
                    <span class="zh-badge">${a.source === 'env' ? '环境变量托管' : '网页加密托管'}</span>
                    <span class="zh-badge">${a.hasPassword ? '密码登录' : '无密码/Authenticator'}</span>
                    ${a.hasTotp ? '<span class="zh-badge">TOTP</span>' : ''}
                  </div>
                  <div class="zh-item-meta">
                    地区：${esc(a.geoLocale)} · 语言：${esc(a.langCode)}${a.proxy?.url ? ` · 代理：${esc(a.proxy.url)}${a.proxy.port ? ':' + esc(a.proxy.port) : ''}` : ''}
                  </div>
                </div>
                <div class="zh-item-actions">
                  ${a.source === 'vault' ? `
                    <button type="button" class="btn btn-small" data-zh-action="edit-account" data-id="${esc(a.id)}">编辑</button>
                    <button type="button" class="btn btn-danger btn-small" data-zh-action="delete-account" data-id="${esc(a.id)}" data-email="${esc(a.email)}">删除</button>
                  ` : '<span class="hint">请在 Compose / .env 中管理</span>'}
                </div>
              </div>
            `).join('') : '<p class="empty-note">暂无账号，点击右上角「+ 添加账号」即可开始使用。</p>'}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>企业微信应用通知</h2>
            <span class="zh-badge">${w.enabled ? '已启用' : '未启用'}${w.source === 'env' ? '（来自环境变量）' : ''}</span>
          </div>
          <p class="hint">直接接收无密码登录两位数验证码、每轮积分汇总与异常告警。应用 Secret 加密保存，写入后永不回显。</p>
          <div id="zhWecomMsg" class="zh-msg" hidden></div>
          <form id="zhWecomForm" class="zh-form">
            <div class="zh-checks">
              <label class="zh-check">
                <input type="checkbox" name="enabled" ${w.enabled ? 'checked' : ''}>
                <strong>启用企业微信应用通知</strong>
              </label>
              <label class="zh-check">
                <input type="checkbox" name="notifyLoginCode" ${w.notifyLoginCode ? 'checked' : ''}>
                <span>推送登录验证码</span>
              </label>
              <label class="zh-check">
                <input type="checkbox" name="notifySummary" ${w.notifySummary ? 'checked' : ''}>
                <span>推送运行完成汇总</span>
              </label>
              <label class="zh-check">
                <input type="checkbox" name="notifyErrors" ${w.notifyErrors ? 'checked' : ''}>
                <span>推送异常报错</span>
              </label>
            </div>
            <div class="zh-grid">
              <label class="field">
                <span>企业 ID（CorpID）</span>
                <input class="input" name="corpId" autocomplete="off" value="${esc(w.corpId || '')}" placeholder="wwxxxxxxxxxxxxxxxx">
              </label>
              <label class="field">
                <span>应用 Secret（CorpSecret）</span>
                <input class="input" name="corpSecret" type="password" autocomplete="new-password"
                  placeholder="${w.hasCorpSecret ? '已加密保存（留空保持不变）' : '粘贴应用 Secret'}">
              </label>
              <label class="field">
                <span>应用 AgentId（纯数字）</span>
                <input class="input" name="agentId" autocomplete="off" value="${esc(w.agentId || '')}" placeholder="1000002">
              </label>
              <label class="field">
                <span>接收成员（ToUser）</span>
                <input class="input" name="toUser" autocomplete="off" value="${esc(w.toUser || '@all')}" placeholder="@all">
              </label>
              <label class="field zh-grid-wide">
                <span>企业微信 API 地址（家宽无固定 IP 时可填反代域名）</span>
                <input class="input" name="apiBase" type="url" autocomplete="off" value="${esc(w.apiBase || 'https://qyapi.weixin.qq.com')}" placeholder="https://qyapi.weixin.qq.com">
              </label>
            </div>
            <div class="zh-form-actions">
              <button type="submit" class="btn btn-primary">保存配置并生效</button>
              <button type="button" class="btn" data-zh-action="test-wecom">发送测试消息</button>
            </div>
          </form>
        </section>
      </div>
    `;
  }

  function readWecomForm() {
    const form = panelEl.querySelector('#zhWecomForm');
    const fd = new FormData(form);
    return {
      enabled: fd.has('enabled'),
      notifyLoginCode: fd.has('notifyLoginCode'),
      notifySummary: fd.has('notifySummary'),
      notifyErrors: fd.has('notifyErrors'),
      corpId: String(fd.get('corpId') || '').trim(),
      corpSecret: String(fd.get('corpSecret') || '').trim(),
      agentId: String(fd.get('agentId') || '').trim(),
      toUser: String(fd.get('toUser') || '@all').trim() || '@all',
      apiBase: String(fd.get('apiBase') || 'https://qyapi.weixin.qq.com').trim(),
    };
  }

  function bindEvents() {
    panelEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-zh-action]');
      if (!btn) return;
      const action = btn.dataset.zhAction;

      if (action === 'add-account') {
        editingAccount = 'new';
        render();
        return;
      }
      if (action === 'cancel-account') {
        editingAccount = null;
        render();
        return;
      }
      if (action === 'edit-account') {
        editingAccount = accounts.find((a) => a.id === btn.dataset.id) || null;
        render();
        return;
      }
      if (action === 'delete-account') {
        const email = btn.dataset.email || '';
        if (!window.confirm(`确定要从加密库中删除账号 ${email} 吗？`)) return;
        btn.disabled = true;
        try {
          const res = await apiJson(`/api/zh/accounts/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
          accounts = res.accounts || [];
          editingAccount = null;
          render();
          showNotice('zhAccountMsg', `已删除账号 ${email} 并重新加载脚本服务。`, true);
        } catch (err) {
          btn.disabled = false;
          showNotice('zhAccountMsg', err.message, false);
        }
        return;
      }
      if (action === 'test-wecom') {
        btn.disabled = true;
        const oldText = btn.textContent;
        btn.textContent = '发送中…';
        try {
          const payload = readWecomForm();
          const res = await apiJson('/api/zh/wecom/test', { method: 'POST', body: payload });
          showNotice('zhWecomMsg', res.message || '测试消息发送成功！', true);
        } catch (err) {
          showNotice('zhWecomMsg', err.message, false);
        } finally {
          btn.disabled = false;
          btn.textContent = oldText;
        }
      }
    });

    panelEl.addEventListener('submit', async (e) => {
      if (e.target.id === 'zhAccountForm') {
        e.preventDefault();
        const fd = new FormData(e.target);
        const body = {
          email: String(fd.get('email') || '').trim(),
          password: String(fd.get('password') || '').trim(),
          totpSecret: String(fd.get('totpSecret') || '').trim(),
          recoveryEmail: String(fd.get('recoveryEmail') || '').trim(),
          langCode: String(fd.get('langCode') || 'zh-CN').trim() || 'zh-CN',
          geoLocale: String(fd.get('geoLocale') || 'CN').trim() || 'CN',
          saveFingerprintMobile: fd.has('saveFingerprintMobile'),
          saveFingerprintDesktop: fd.has('saveFingerprintDesktop'),
          clearPassword: fd.has('clearPassword'),
          clearTotp: fd.has('clearTotp'),
          proxy: {
            url: String(fd.get('proxyUrl') || '').trim(),
            port: String(fd.get('proxyPort') || '').trim(),
            username: String(fd.get('proxyUsername') || '').trim(),
            password: String(fd.get('proxyPassword') || '').trim(),
            clearCredentials: fd.has('clearProxyCredentials'),
          },
        };
        const submitBtn = e.target.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const isEdit = editingAccount && editingAccount !== 'new';
          const url = isEdit ? `/api/zh/accounts/${encodeURIComponent(editingAccount.id)}` : '/api/zh/accounts';
          const res = await apiJson(url, { method: isEdit ? 'PUT' : 'POST', body });
          accounts = res.accounts || [];
          editingAccount = null;
          render();
          showNotice('zhAccountMsg', isEdit ? '账号已更新并立即生效。' : '账号已添加并立即生效。', true);
        } catch (err) {
          if (submitBtn) submitBtn.disabled = false;
          showNotice('zhAccountMsg', err.message, false);
        }
        return;
      }

      if (e.target.id === 'zhWecomForm') {
        e.preventDefault();
        const submitBtn = e.target.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const payload = readWecomForm();
          const res = await apiJson('/api/zh/wecom', { method: 'PUT', body: payload });
          wecom = res.wecom;
          render();
          showNotice('zhWecomMsg', res.message || '企业微信配置已保存。', true);
        } catch (err) {
          if (submitBtn) submitBtn.disabled = false;
          showNotice('zhWecomMsg', err.message, false);
        }
      }
    });
  }

  function syncVisibility() {
    if (!tabBtnEl || !panelEl) return;
    const isActive = location.hash.slice(1) === TAB_ID;
    const tabBar = document.getElementById('tabBar');
    const tabPanels = document.getElementById('tabPanels');
    if (!tabBar || !tabPanels) return;

    if (isActive) {
      for (const b of tabBar.querySelectorAll('button[data-tab]')) {
        const on = b.dataset.tab === TAB_ID;
        b.setAttribute('aria-selected', String(on));
        b.classList.toggle('tab--active', on);
      }
      for (const p of tabPanels.querySelectorAll('.tab-panel')) {
        p.hidden = p.id !== `tab-panel-${TAB_ID}`;
      }
      void loadAll();
    } else {
      tabBtnEl.setAttribute('aria-selected', 'false');
      tabBtnEl.classList.remove('tab--active');
      panelEl.hidden = true;
      const targetId = location.hash.slice(1) || 'overview';
      const targetBtn = document.getElementById(`tab-btn-${targetId}`) || tabBar.querySelector('button[data-tab]');
      const targetPanel = document.getElementById(`tab-panel-${targetId}`) || tabPanels.querySelector('.tab-panel');
      if (targetBtn && targetPanel && targetPanel.hidden) {
        targetBtn.setAttribute('aria-selected', 'true');
        targetBtn.classList.add('tab--active');
        targetPanel.hidden = false;
      }
    }
  }

  function mountTab() {
    if (mounted) return;
    const tabBar = document.getElementById('tabBar');
    const tabPanels = document.getElementById('tabPanels');
    if (!tabBar || !tabPanels || tabBar.children.length === 0) return;

    mounted = true;
    tabBtnEl = document.createElement('button');
    tabBtnEl.type = 'button';
    tabBtnEl.role = 'tab';
    tabBtnEl.className = 'tab';
    tabBtnEl.id = `tab-btn-${TAB_ID}`;
    tabBtnEl.dataset.tab = TAB_ID;
    tabBtnEl.setAttribute('aria-controls', `tab-panel-${TAB_ID}`);
    tabBtnEl.setAttribute('aria-selected', 'false');
    tabBtnEl.setAttribute('data-no-translate', '');
    tabBtnEl.textContent = '账号与通知';
    tabBar.appendChild(tabBtnEl);

    panelEl = document.createElement('div');
    panelEl.className = 'tab-panel';
    panelEl.id = `tab-panel-${TAB_ID}`;
    panelEl.role = 'tabpanel';
    panelEl.setAttribute('aria-labelledby', `tab-btn-${TAB_ID}`);
    panelEl.hidden = true;
    tabPanels.appendChild(panelEl);

    bindEvents();
    window.addEventListener('hashchange', () => setTimeout(syncVisibility, 0));
    // Run after upstream app.js handles hash/tab activation on boot.
    setTimeout(syncVisibility, 20);
  }

  function boot() {
    mountTab();
    if (mounted) return;
    const obs = new MutationObserver(() => {
      mountTab();
      if (mounted) obs.disconnect();
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
