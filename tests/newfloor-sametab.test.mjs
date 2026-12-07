import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const full = fs.readFileSync(new URL('../nodeseek-pro-max.user.js', import.meta.url), 'utf8');
const slice = (a, b) => { const s = full.indexOf(a), e = full.indexOf(b); assert.ok(s > 0 && e > s, a); return full.slice(s, e); };
const replySrc = slice('    const REPLY_STAY_KEY', '    const __vite_glob_0_cid_replyStay');
const newTabSrc = slice('        const openInNewTabFix = {', '        define(openInNewTabFix);');

// 设置项已登记
assert.match(full, /reply_keep_floor: \{ enabled: true, same_tab: true \}/);
assert.ok(full.includes('「查看 #N 楼」按钮在当前标签页打开'));

function makeDom(path, withFloor) {
  const html = `<ul class="comments">${[11, 12].map(f => `<li class="content-item" id="${f}">#${f}</li>`).join('')}${withFloor ? '<li class="content-item" id="47">#47</li>' : ''}</ul>
  <a id="p1" href="/post-1-1">x</a>`;
  const dom = new JSDOM(`<body>${html}</body>`, { url: 'https://www.nodeseek.com' + path, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  w.requestAnimationFrame = f => setTimeout(f, 0);
  w.Element.prototype.getBoundingClientRect = function () { return { top: 0, bottom: 10, height: 10 }; };
  w.eval(replySrc + ';window.__mod={restoreReplyStay};');
  return w;
}
const rec = { t: Date.now(), path: '/post-123-2', anchor: { floor: 11, offset: 0 }, scrollY: 0, newUrl: '/post-123-5#47' };

// 1) 默认开启：链接不带 target、带同标签标记
{
  const w = makeDom('/post-123-2', false);
  w.__mod.restoreReplyStay(rec, { store: { get: (k, d) => d } });
  const a = w.document.querySelector('#nsx-reply-stay-tip a');
  assert.ok(a); assert.equal(a.getAttribute('href'), '/post-123-5#47');
  assert.equal(a.dataset.nsxSameTab, '1'); assert.equal(a.getAttribute('target'), null);
  // 普通左键：新楼层不在当前页 -> 不拦截，交给浏览器在当前页导航
  const ev = new w.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  a.dispatchEvent(ev); assert.equal(ev.defaultPrevented, false);
  // 被「新标签页打开帖子」改成 _blank 后，修复模块会摘掉 target
  w.document.querySelector('#nsx-reply-stay-tip a').setAttribute('target', '_blank');
  const watchers = [];
  const fix = w.eval('(' + 'function(){' + newTabSrc.replace('const openInNewTabFix', 'var openInNewTabFix') + ';return openInNewTabFix}' + ')')();
  fix.init({ watch: (sel, fn) => watchers.push([sel, fn]), });
  assert.equal(a.getAttribute('target'), null, '同标签链接的 target=_blank 被摘掉');
  assert.equal(w.document.querySelector('#p1').getAttribute('target'), '_blank', '其它帖子链接仍按「新标签页打开帖子」处理');
  console.log('same tab default ok');
}
// 2) 关闭开关：保持原行为（没有同标签标记，由全局设置决定）
{
  const w = makeDom('/post-123-2', false);
  w.__mod.restoreReplyStay(rec, { store: { get: (k, d) => k === 'reply_keep_floor.same_tab' ? false : d } });
  const a = w.document.querySelector('#nsx-reply-stay-tip a');
  assert.equal(a.dataset.nsxSameTab, undefined);
  console.log('switch off ok');
}
// 3) 新楼层已在当前页面（下拉加载拼接）里：直接滚动定位，Ctrl/中键不拦截
{
  const w = makeDom('/post-123-2', true);
  // 页面里已有 #47 时 tip 不会出现；模拟 tip 出现后才被拼接进来
  const w2 = makeDom('/post-123-2', false);
  w2.__mod.restoreReplyStay(rec, { store: { get: (k, d) => d } });
  const a = w2.document.querySelector('#nsx-reply-stay-tip a');
  const li = w2.document.createElement('li'); li.className = 'content-item'; li.id = '47';
  let scrolled = 0; li.scrollIntoView = () => { scrolled++; };
  w2.document.querySelector('ul.comments').append(li);
  const ctrl = new w2.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
  a.dispatchEvent(ctrl); assert.equal(ctrl.defaultPrevented, false); assert.equal(scrolled, 0);
  const mid = new w2.MouseEvent('click', { bubbles: true, cancelable: true, button: 1 });
  a.dispatchEvent(mid); assert.equal(mid.defaultPrevented, false);
  const plain = new w2.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  a.dispatchEvent(plain); assert.equal(plain.defaultPrevented, true); assert.equal(scrolled, 1);
  assert.equal(w2.document.getElementById('nsx-reply-stay-tip'), null);
  console.log('in-page scroll ok');
}
console.log('ALL NEWFLOOR SAMETAB TESTS PASSED');
