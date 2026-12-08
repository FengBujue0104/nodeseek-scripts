import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const full = fs.readFileSync(new URL('../nodeseek-pro-max.user.js', import.meta.url), 'utf8');
const a = full.indexOf('/* NSX-PREV-BEGIN */'), b = full.indexOf('/* NSX-PREV-END */');
assert.ok(a > 0 && b > a, 'prev block found');
const block = full.slice(a, b);
assert.match(full, /\/\/ @version\s+1\.1\.5-cid7\n/);
assert.match(full, /loading_prev: \{ enabled: false \}/);
assert.ok(full.includes('setupAutoPrev(ctx, profile, { blockByLevel });'));

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64');
const postHtml = (pid, n) => {
  const base = (n - 1) * 10, ids = Array.from({ length: 10 }, (_, i) => base + i + 1);
  const comments = (n === 1 ? [{ floorIndex: 0 }] : []).concat(ids.map(f => ({ floorIndex: f })));
  return `<body><div class="nsk-post-wrapper"><div class="nsk-post"><div class="post-title"><h1>T</h1></div>${n === 1 ? '<div id="0" class="content-item">OP</div>' : ''}</div></div>
  <div class="comment-container"><div class="nsk-pager post-top-pager"><a class="pager-prev" href="/post-${pid}-${n - 1}">p</a></div>
  <ul class="comments">${ids.map(f => `<li id="${f}" class="content-item">#${f}</li>`).join('')}</ul></div>
  <script id="temp-script" type="application/json">${b64({ postData: { comments } })}</script></body>`;
};
const listHtml = ids => `<body><ul class="topic-carousel-panel"><li>x</li></ul><ul class="post-list">${ids.map(i => `<li class="post-list-item"><div class="post-title"><a href="/post-${i}-1">p${i}</a></div></li>`).join('')}</ul><div class="nsk-pager pager-top"><a class="pager-prev" href="/page-1">p</a></div></body>`;

function make(path, html, pages, { isPost = true, enabled = true } = {}) {
  const dom = new JSDOM(html, { url: 'https://www.nodeseek.com' + path, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  w.eval(block + ';window.__m={nsxPrevHref,nsxPageKey,setupAutoPrev};');
  const calls = [];
  const cfg = { 'loading_prev.enabled': enabled };
  const ctx = {
    isPost, uw: w, store: { get: (k, d) => k in cfg ? cfg[k] : d }, env: { error: () => { } },
    net: { get: async u => { calls.push(u); const h = pages(new URL(u, 'https://www.nodeseek.com').pathname); if (h === 'FAIL') throw new Error('net'); return h; } }
  };
  return { w, ctx, calls, cfg };
}

// 1) 上一页地址推导
{
  const { w } = make('/post-1-2', postHtml(1, 2), () => '');
  const f = w.__m.nsxPrevHref;
  assert.equal(f('https://www.nodeseek.com/post-9-5', true), 'https://www.nodeseek.com/post-9-4');
  assert.equal(f('https://www.nodeseek.com/post-9-1', true), null);
  assert.equal(f('https://www.nodeseek.com/post-9', true), null);
  assert.equal(f('https://www.nodeseek.com/page-3', false), 'https://www.nodeseek.com/page-2');
  assert.equal(f('https://www.nodeseek.com/categories/tech/page-2', false), 'https://www.nodeseek.com/categories/tech/page-1');
  assert.equal(f('https://www.nodeseek.com/page-1', false), null);
  assert.equal(f('https://www.nodeseek.com/', false), null);
  assert.equal(f('https://www.nodeseek.com/categories/tech', false), null);
  assert.equal(f('https://www.nodeseek.com/search?q=a', false), undefined);
  console.log('prev href ok');
}

// 2) 帖子页：第 3 页 -> 2 页 -> 1 页（含楼主帖），去重、顺序、数据同步、状态栏、不重复加载
{
  const { w, ctx, calls } = make('/post-1-3', postHtml(1, 3), p => postHtml(1, +p.split('-')[2]));
  w.__config__ = { postData: { comments: Array.from({ length: 10 }, (_, i) => ({ floorIndex: 21 + i })) } };
  const h = w.__m.setupAutoPrev(ctx, { list: 'ul.comments' }, { nativeAnchor: true });
  assert.match(w.document.getElementById('nsx-prev-status').textContent, /第 2 页/);
  assert.equal(w.document.querySelector('ul.comments').children[0].dataset.nsxPage, 'https://www.nodeseek.com/post-1-3');
  await Promise.all([h.loadPrev(true), h.loadPrev(true)]); // 并发只加载一次
  assert.deepEqual(calls, ['https://www.nodeseek.com/post-1-2']);
  let ids = [...w.document.querySelectorAll('ul.comments>li')].map(e => e.id).join(',');
  assert.equal(ids, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].join(','));
  assert.equal(w.document.querySelector('ul.comments li').dataset.nsxPage, 'https://www.nodeseek.com/post-1-2');
  assert.equal(w.__config__.postData.comments.length, 20);
  assert.match(w.document.getElementById('nsx-prev-status').textContent, /第 1 页/);
  assert.equal(w.document.querySelector('.comment-container .nsx-prev-status, #nsx-prev-status').nextSibling, w.document.querySelector('ul.comments'));
  await h.loadPrev(true);
  assert.deepEqual(calls, ['https://www.nodeseek.com/post-1-2', 'https://www.nodeseek.com/post-1-1']);
  ids = [...w.document.querySelectorAll('ul.comments>li')].map(e => e.id);
  assert.equal(ids.length, 30); assert.equal(ids[0], '1'); assert.equal(new Set(ids).size, 30);
  assert.ok(w.document.querySelector('.nsk-post > #0.content-item, .nsk-post #0'), '补上楼主帖');
  assert.equal(w.document.querySelector('.nsk-post').children[1].id, '0');
  assert.equal(w.__config__.postData.comments.length, 31);
  assert.equal(h.state.prevHref, null);
  assert.equal(w.document.getElementById('nsx-prev-status').textContent, '已到第一页');
  await h.loadPrev(true); assert.equal(calls.length, 2, '第一页之后不再请求');
  console.log('post prepend ok');
}

// 3) 已有 #id 的评论不重复插入（页面偏移）
{
  const dupPage = n => postHtml(1, n).replace('<li id="11"', '<li id="21"'); // 上一页里混入了当前页已有的 #21
  const { w, ctx } = make('/post-1-3', postHtml(1, 3), p => dupPage(+p.split('-')[2]));
  const h = w.__m.setupAutoPrev(ctx, { list: 'ul.comments' }, {});
  await h.loadPrev(true);
  assert.equal(w.document.querySelectorAll('li[id="21"]').length, 1);
  assert.equal(w.document.querySelectorAll('ul.comments>li').length, 19);
  console.log('dedupe ok');
}

// 4) 失败：显示重试，不自动循环；手动重试可恢复
{
  let fail = true;
  const { w, ctx, calls } = make('/post-1-2', postHtml(1, 2), p => fail ? 'FAIL' : postHtml(1, 1));
  const h = w.__m.setupAutoPrev(ctx, { list: 'ul.comments' }, {});
  await h.loadPrev(false);
  assert.equal(h.state.failed, true); assert.match(w.document.getElementById('nsx-prev-status').textContent, /加载失败，点击重试/);
  await h.loadPrev(false); assert.equal(calls.length, 1, '自动模式不重试');
  fail = false;
  w.document.getElementById('nsx-prev-status').click();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.length, 2); assert.equal(h.state.failed, false);
  // 返回的不是评论页（例如 Cloudflare 质询）
  console.log('failure/retry ok');
  const x = make('/post-1-2', postHtml(1, 2), p => '<html>Just a moment</html>');
  const hx = x.w.__m.setupAutoPrev(x.ctx, { list: 'ul.comments' }, {});
  await hx.loadPrev(false); assert.equal(hx.state.failed, true);
  assert.equal(x.w.document.querySelectorAll('ul.comments>li').length, 10, '页面未被改动');
}

// 5) 开关关闭：不显示状态栏、不请求；第 1 页不显示
{
  const o = make('/post-1-3', postHtml(1, 3), p => postHtml(1, 2), { enabled: false });
  const h = o.w.__m.setupAutoPrev(o.ctx, { list: 'ul.comments' }, {});
  assert.equal(o.w.document.getElementById('nsx-prev-status'), null);
  await h.loadPrev(true); assert.equal(o.calls.length, 0);
  const p1 = make('/post-1-1', postHtml(1, 1), () => '');
  p1.w.__m.setupAutoPrev(p1.ctx, { list: 'ul.comments' }, {});
  assert.equal(p1.w.document.getElementById('nsx-prev-status'), null);
  console.log('disabled / first page ok');
}

// 6) 列表页：忽略 topic-carousel-panel，按帖子链接去重，地址栏随可见页同步
{
  const { w, ctx, calls } = make('/page-3', listHtml([201, 202, 203]), p => listHtml([101, 102, 202]), { isPost: false });
  const sel = 'ul.post-list:not(.topic-carousel-panel)';
  const h = w.__m.setupAutoPrev(ctx, { list: sel }, {});
  await h.loadPrev(true);
  assert.deepEqual(calls, ['https://www.nodeseek.com/page-2']);
  const hrefs = [...w.document.querySelectorAll('ul.post-list .post-title a')].map(e => e.getAttribute('href'));
  assert.deepEqual(hrefs, ['/post-101-1', '/post-102-1', '/post-201-1', '/post-202-1', '/post-203-1']);
  assert.equal(w.document.querySelector('ul.topic-carousel-panel').children.length, 1);
  assert.match(w.document.getElementById('nsx-prev-status').textContent, /第 1 页/);
  console.log('list prepend ok');
}
console.log('ALL PREV LOAD TESTS PASSED');
