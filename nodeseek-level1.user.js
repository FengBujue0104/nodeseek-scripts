// ==UserScript==
// @name         NodeSeek 一级及以下标记与屏蔽
// @namespace    nodeseek-level1
// @version      1.0.4-cid4
// @description  标记 Lv.0、Lv.1 作者；帖子、评论独立屏蔽开关，默认仅标记；支持热榜联动。
// @author       V3ynix
// @license      MIT
// @homepageURL  https://github.com/V3ynix/nodeseek-level1
// @supportURL   https://github.com/V3ynix/nodeseek-level1/issues
// @downloadURL  https://scripts.fengbujue.com/nodeseek/nodeseek-level1.user.js
// @updateURL    https://scripts.fengbujue.com/nodeseek/nodeseek-level1.meta.js
// @match        https://www.nodeseek.com/*
// @match        https://nodeseek.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * 使用：安装到 Tampermonkey 后刷新 NodeSeek。左下角「Lv.0 / Lv.1 助手」控制屏蔽，默认折叠。
 * 「帖子」仅屏蔽列表主题及热榜；详情页主帖始终显示，保留等级标记。
 * 「评论」只作用于回复。关闭开关立即恢复，站内拉黑列表不会被修改。
 * 等级仅按官方 getInfo 接口 detail.rank 判断，Lv.0 和 Lv.1 纳入范围，未知等级不屏蔽。
 * 同一个 UID 在本页共用查询；临时错误最多重试两次，成功结果缓存 30 分钟。
 * 1.0.4-cid4：详情页主帖与列表主题分开分类；主帖仅标记，不参与屏蔽计数。
 * 1.0.4-cid3：热榜共享帖子开关、账号等级缓存与有界查询队列；未知等级保持显示。
 * 1.0.4-cid2：更新地址改为 https://scripts.fengbujue.com/nodeseek/（仓库 FengBujue0104/nodeseek-scripts），功能不变。
 * 1.0.4-cid1：屏蔽开关面板默认折叠，并移到页面左下角。
 * 1.0.4：全页面查询失败退避恢复，服务异常时降至单路并暂停队列，持续失败仍保留内容。
 * 1.0.3：四路有界查询，移除固定空等；仅更新变化节点，合并统计刷新。
 * 1.0.2：添加 GitHub 安装、更新地址和 MIT 许可元数据。
 * 1.0.1：标记、屏蔽和统计统一覆盖一级及以下；徽标显示实际等级。
 * 1.0.0：一级号标记、独立开关、设置保存、动态页面支持。
 */
(() => {
  'use strict';
  if (document.getElementById('nsl1-panel')) return;

  const SETTINGS_KEY = 'nsl1:settings:v1';
  const CACHE_KEY = 'nsl1:ranks:v1';
  const TTL = 30 * 60 * 1000;
  const SELECTOR = '.post-list-item, .nsk-post > .content-item, .comments > .content-item';
  const records = new Map();
  const ranks = new Map();
  const pending = new Map();
  const queue = [];
  const dirty = new Set();
  let active = 0;
  let concurrency = 4;
  let scanTimer;
  let cacheTimer;
  let statusTimer;
  let pauseUntil = 0;
  let pumpTimer;
  let storageWarning = '';
  let settings = loadSettings();

  function loadSettings() {
    try {
      const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return { posts: value?.posts === true, comments: value?.comments === true };
    } catch {
      return { posts: false, comments: false };
    }
  }

  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || '{}');
    for (const [uid, value] of Object.entries(cached)) {
      if (/^\d+$/.test(uid) && Number.isInteger(value?.rank) && value.rank >= 0 &&
          Number.isFinite(value.time) && Date.now() - value.time < TTL && value.time <= Date.now()) {
        ranks.set(uid, value);
      }
    }
  } catch { /* Storage is optional; unresolved users are queried normally. */ }

  const style = document.createElement('style');
  style.id = 'nsl1-style';
  style.textContent = `
    .nsl1-badge { display:inline-block; margin-left:7px; padding:1px 6px; border-radius:4px;
      font:600 11px/1.7 system-ui,sans-serif; vertical-align:middle; white-space:nowrap;
      color:#9a4900; background:#fff0d1; border:1px solid #efc77f; }
    .nsl1-badge[data-state="unknown"] { color:#666; background:#f1f1f1; border-color:#ccc; }
    html[data-nsl1-posts="true"] .post-list-item[data-nsl1-kind="posts"]:is([data-nsl1-rank="0"],[data-nsl1-rank="1"]),
    html[data-nsl1-comments="true"] .comments > .content-item[data-nsl1-kind="comments"]:is([data-nsl1-rank="0"],[data-nsl1-rank="1"]) {
      display:none !important;
    }
    #nsl1-panel { position:fixed; left:16px; bottom:18px; z-index:10000; box-sizing:border-box;
      width:252px; max-width:calc(100vw - 32px); border:1px solid var(--border-color,#ccc);
      border-radius:10px; background:var(--bg-main-color,#fff); color:var(--text-color,#444);
      box-shadow:0 4px 20px #0002; font:13px/1.6 system-ui,sans-serif; transform-origin:left bottom; }
    #nsl1-panel summary { padding:10px 13px; cursor:pointer; user-select:none; font-weight:600;
      list-style-position:inside; }
    #nsl1-panel summary::-webkit-details-marker { float:left; }
    #nsl1-panel .nsl1-body { padding:0 13px 12px; }
    #nsl1-panel label { display:flex; align-items:center; gap:8px; padding:6px 0; cursor:pointer; }
    #nsl1-panel input { width:16px; height:16px; margin:0; accent-color:#b96916; }
    #nsl1-panel p { margin:6px 0 0; font-size:12px; opacity:.8; }
    #nsl1-status { border-top:1px solid var(--border-color,#ddd); padding-top:8px; }
    @media(prefers-color-scheme:dark) {
      .nsl1-badge { color:#ffd28a; background:#493515; border-color:#8b642d; }
      .nsl1-badge[data-state="unknown"] { color:#ccc; background:#333; border-color:#666; }
    }
  `;
  document.head.append(style);

  const panel = document.createElement('details');
  panel.id = 'nsl1-panel';
  panel.open = false;
  panel.innerHTML = `<summary>Lv.0 / Lv.1 助手 · 标记与屏蔽</summary>
    <div class="nsl1-body">
      <label><input type="checkbox" data-setting="posts">屏蔽一级及以下帖子</label>
      <label><input type="checkbox" data-setting="comments">屏蔽一级及以下评论</label>
      <p>默认仅标记；帖子开关仅作用于列表及热榜，详情页主帖始终显示，评论开关独立。</p>
      <p id="nsl1-status" role="status" aria-live="polite"></p>
    </div>`;
  document.body.append(panel);
  const status = panel.querySelector('#nsl1-status');

  function updateSettings() {
    for (const key of ['posts', 'comments']) {
      document.documentElement.setAttribute(`data-nsl1-${key}`, String(settings[key]));
      panel.querySelector(`[data-setting="${key}"]`).checked = settings[key];
    }
    updateStatus();
  }

  panel.addEventListener('change', event => {
    const key = event.target.dataset.setting;
    if (key !== 'posts' && key !== 'comments') return;
    settings[key] = event.target.checked;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      storageWarning = '';
    } catch {
      storageWarning = '设置未能保存，当前页面仍生效。';
    }
    updateSettings();
  });
  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && (event.key === SETTINGS_KEY || event.key === null)) {
      settings = loadSettings();
      updateSettings();
    }
  });

  function isLowRank(rank) {
    return Number.isInteger(rank) && rank >= 0 && rank <= 1;
  }

  function updateStatus() {
    let posts = 0;
    let comments = 0;
    let main = 0;
    let unknown = 0;
    let waiting = 0;
    for (const [element, record] of records) {
      if (!element.isConnected) continue;
      if (isLowRank(record.rank)) {
        if (record.kind === 'posts') posts++;
        else if (record.kind === 'comments') comments++;
        else main++;
      }
      else if (record.rank === null) unknown++;
      else if (record.rank === undefined) waiting++;
    }
    const hidden = (settings.posts ? posts : 0) + (settings.comments ? comments : 0);
    const text = `本页一级及以下：列表帖子 ${posts} · 评论 ${comments}；已屏蔽 ${hidden} 条。` +
      (main ? ` 主帖 ${main} 条仅标记。` : '') +
      (waiting ? ` 查询中 ${waiting} 条。` : '') +
      (unknown ? ` 等级未知 ${unknown} 条，未屏蔽；刷新可重查。` : '') +
      (storageWarning ? ` ${storageWarning}` : '');
    if (status.textContent !== text) status.textContent = text;
  }

  function scheduleStatus() {
    if (statusTimer !== undefined) return;
    statusTimer = setTimeout(() => {
      statusTimer = undefined;
      updateStatus();
    }, 50);
  }

  function saveCache() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => {
      const entries = [...ranks].filter(([, v]) => Date.now() - v.time < TTL).slice(-500);
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries))); }
      catch { /* Cache failure never affects classification. */ }
    }, 300);
  }

  function getRank(uid) {
    const cached = ranks.get(uid);
    if (cached && Date.now() - cached.time < TTL) return Promise.resolve(cached.rank);
    if (pending.has(uid)) return pending.get(uid);
    const promise = new Promise(resolve => queue.push({ uid, resolve, attempt: 0 }));
    pending.set(uid, promise);
    promise.then(() => { if (pending.get(uid) === promise) pending.delete(uid); });
    pump();
    return promise;
  }

  // 用 DOM 字符串事件跨 userscript 沙箱通信。热榜只在帖子开关开启时查询，
  // 与普通帖子/评论共用同一 UID 缓存、队列及退避，不读取帖子的阅读等级。
  document.addEventListener('nsl1:rank-request:v1', event => {
    let request;
    try { request = JSON.parse(event.detail); } catch { return; }
    const { uid, requestId } = request || {};
    if (typeof uid !== 'string' || !/^\d+$/.test(uid) ||
        typeof requestId !== 'string' || requestId.length > 128) return;
    const reply = rank => document.dispatchEvent(new CustomEvent('nsl1:rank-response:v1', {
      detail: JSON.stringify({ uid, requestId, rank, time: ranks.get(uid)?.time ?? null })
    }));
    if (!settings.posts) { reply(null); return; }
    getRank(uid).then(reply);
  });
  document.documentElement.setAttribute('data-nsl1-rank-bridge', '1');

  function pump() {
    if (pumpTimer !== undefined || !queue.length) return;
    const wait = pauseUntil - Date.now();
    if (wait > 0) {
      pumpTimer = setTimeout(() => {
        pumpTimer = undefined;
        pump();
      }, Math.min(wait, 2147483647));
      return;
    }
    while (active < concurrency && queue.length) {
      const task = queue.shift();
      active++;
      queryRank(task.uid).then(task.resolve, error => {
        const transient = error.status === 429 || (error.status >= 500 && error.status < 600) ||
          error.name === 'TypeError' || error.name === 'AbortError';
        if (transient) {
          concurrency = 1;
          const seconds = Number(error.retryAfter);
          const requestedDelay = error.retryAfter
            ? (Number.isFinite(seconds) ? seconds * 1000 : Date.parse(error.retryAfter) - Date.now()) : 0;
          const delay = Math.max(1000 * 2 ** task.attempt,
            Number.isFinite(requestedDelay) ? requestedDelay : 0);
          pauseUntil = Math.max(pauseUntil, Date.now() + delay);
        }
        if (transient && task.attempt < 2) {
          task.attempt++;
          queue.unshift(task);
        } else {
          console.warn(`[NodeSeek Lv.0 / Lv.1] UID ${task.uid} 等级查询失败，保留内容。`, error);
          task.resolve(null);
        }
      }).finally(() => {
        active--;
        pump();
      });
    }
  }

  async function queryRank(uid) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`/api/account/getInfo/${uid}`, {
        credentials: 'same-origin', signal: controller.signal,
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.status = response.status;
        error.retryAfter = response.headers.get('Retry-After');
        throw error;
      }
      const data = await response.json();
      if (data.success !== true || !Number.isInteger(data.detail?.rank) || data.detail.rank < 0 ||
          String(data.detail.member_id) !== uid) throw new Error('Invalid account rank');
      const rank = data.detail.rank;
      ranks.set(uid, { rank, time: Date.now() });
      saveCache();
      return rank;
    } finally {
      clearTimeout(timer);
    }
  }

  function decorate(element, record) {
    element.setAttribute('data-nsl1-kind', record.kind);
    if (record.rank === undefined) element.removeAttribute('data-nsl1-rank');
    else element.setAttribute('data-nsl1-rank', record.rank === null ? 'unknown' : String(record.rank));
    const target = record.target;
    let badge = record.badge;
    if (!isLowRank(record.rank) && record.rank !== null) {
      badge?.remove();
      record.badge = null;
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'nsl1-badge';
      record.badge = badge;
    }
    const isLow = isLowRank(record.rank);
    const level = `Lv.${record.rank}`;
    const text = isLow ? (record.kind !== 'comments' ? `${level} 发帖` : level) : '等级未知';
    if (badge.textContent !== text) badge.textContent = text;
    badge.dataset.state = isLow ? 'low-level' : 'unknown';
    badge.title = isLow ? (record.kind === 'main' ? `官方账号等级 ${level}；详情页主帖始终显示` : `官方账号等级 ${level}；可用左下角开关屏蔽`) : '等级接口查询失败，未作屏蔽判断';
    if (badge.parentElement !== target) target.append(badge);
  }

  function inspect(element) {
    const listItem = element.matches('.post-list-item');
    const author = listItem
      ? element.querySelector('.info-author a[href^="/space/"]')
      : element.querySelector(':scope > .nsk-content-meta-info .author-info > .author-name[href^="/space/"]');
    const uid = author?.getAttribute('href')?.match(/^\/space\/(\d+)\/?(?:[?#].*)?$/)?.[1];
    const target = listItem ? element.querySelector('.post-title') : author?.parentElement;
    if (!uid || !target) {
      clearRecord(element);
      return;
    }
    const kind = listItem ? 'posts' : element.parentElement.matches('.nsk-post') ? 'main' : 'comments';
    const previous = records.get(element);
    if (previous?.uid === uid && previous.kind === kind) {
      const needsBadge = isLowRank(previous.rank) || previous.rank === null;
      if (previous.target !== target || (needsBadge && previous.badge?.parentElement !== target)) {
        previous.target = target;
        decorate(element, previous);
      }
      return;
    }
    (previous?.badge || element.querySelector('.nsl1-badge'))?.remove();
    const record = { uid, kind, target, rank: undefined };
    records.set(element, record);
    decorate(element, record);
    getRank(uid).then(rank => {
      // Vue may recycle a row while its old author lookup is in flight.
      if (records.get(element) !== record || !element.isConnected) return;
      record.rank = rank;
      decorate(element, record);
      scheduleStatus();
    });
  }

  function clearRecord(element) {
    records.get(element)?.badge?.remove();
    records.delete(element);
    element.removeAttribute('data-nsl1-kind');
    element.removeAttribute('data-nsl1-rank');
  }

  function flush() {
    scanTimer = undefined;
    for (const element of dirty) {
      if (element.isConnected && element.matches(SELECTOR)) inspect(element);
      else clearRecord(element);
    }
    dirty.clear();
    scheduleStatus();
  }

  function collect(element) {
    if (records.has(element) || element.matches(SELECTOR)) dirty.add(element);
    element.querySelectorAll(SELECTOR).forEach(item => dirty.add(item));
  }

  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      const target = mutation.target;
      if (target.closest('#nsl1-panel, .nsl1-badge')) continue;
      if (mutation.type === 'attributes') {
        const item = target.closest(SELECTOR);
        if (item) dirty.add(item);
        continue;
      }
      let changed = false;
      for (const nodes of [mutation.addedNodes, mutation.removedNodes]) {
        for (const node of nodes) {
          if (node.nodeType !== 1 || node.matches('.nsl1-badge')) continue;
          changed = true;
          collect(node);
        }
      }
      if (changed) {
        const item = target.closest(SELECTOR);
        if (item) dirty.add(item);
      }
    }
    if (dirty.size && scanTimer === undefined) scanTimer = setTimeout(flush, 50);
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'id'] });
  updateSettings();
  document.querySelectorAll(SELECTOR).forEach(inspect);
  scheduleStatus();
})();
