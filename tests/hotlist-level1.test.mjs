import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const hot = fs.readFileSync(new URL('../nodeseek-hotlist.user.js', import.meta.url), 'utf8');
const low = fs.readFileSync(new URL('../nodeseek-level1.user.js', import.meta.url), 'utf8');
const settings = 'nsl1:settings:v1';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const all = Array.from({ length: 24 }, (_, i) => {
  const id = i + 1;
  return { post: { id, title: 'P' + id, author: 'a' + id, author_id: id === 7 ? 101 : 100 + id, views: 5, comments: 2 }, score: 100 - i };
});
const ranks = {101:0, 103:1, 108:1, 124:0};
const pageHtml = id => '<script id="temp-script" type="application/json">' + Buffer.from(JSON.stringify({pageType:'post',postData:{postId:id,rank:id===4?5:0}})).toString('base64') + '</script>';
const html = '<div class="nsk-panel quick-access"></div><div class="post-list-item"><div class="post-title"><a href="/post-1-1">P1</a></div><div class="info-author"><a href="/space/101">a1</a></div></div>';
async function setup({ order, initial = false, held = false }) {
  const dom = new JSDOM(html, { url:'https://www.nodeseek.com/', runScripts:'outside-only' });
  const w = dom.window;
  w.__config__ = { user:{member_id:9,rank:2}, pageType:'home' };
  w.Response = globalThis.Response; w.TextDecoder = globalThis.TextDecoder; w.AbortController = globalThis.AbortController;
  w.GM_addStyle = css => { const s=w.document.createElement('style'); s.textContent=css; w.document.head.append(s); };
  w.console.warn = () => {};
  w.localStorage.setItem(settings, JSON.stringify({posts:initial,comments:false}));
  const calls = new Map(); let feedCalls=0; let release;
  const hold = held ? new Promise(resolve => {release=resolve;}) : Promise.resolve();
  w.fetch = async url => {
    url=String(url);
    if (url.startsWith('https://api.bimg.eu.org/')) {
      feedCalls++;
      return new w.Response(JSON.stringify({posts:all,updated_at:Date.now()/1000}));
    }
    if (url === '/api/block-list/list') return new w.Response(JSON.stringify({success:true,data:[{block_member_id:102}]}));
    const m=/^\/api\/account\/getInfo\/(\d+)$/.exec(url);
    if (m) {
      const uid=Number(m[1]); calls.set(uid,(calls.get(uid)||0)+1);
      if(uid===103) await hold;
      if(uid===105) return new w.Response('',{status:404});
      if(uid===110) return new w.Response(JSON.stringify({success:true,detail:{member_id:999,rank:0}})); // mismatched uid
      return new w.Response(JSON.stringify({success:true,detail:{member_id:uid,rank:ranks[uid]??3}}));
    }
    const p=/^\/post-(\d+)-1$/.exec(url);
    if (p) return Number(p[1])===9 ? new w.Response('',{status:404}) : new w.Response(pageHtml(Number(p[1])));
    throw new Error('unexpected '+url);
  };
  const titles = () => [...w.document.querySelectorAll('#hot-list-ul li')].map(x=>x.querySelector('.hot-post-title').textContent);
  const visible = () => [...w.document.querySelectorAll('#hot-list-ul li:not(.hot-item-hidden)')].map(x=>x.querySelector('.hot-post-title').textContent);
  const number = () => [...w.document.querySelectorAll('#hot-list-ul li:not(.hot-item-hidden) .hot-rank-num')].map(x=>x.textContent);
  const wait = async (predicate) => {for(let i=0;i<100;i++){if(predicate())return; await delay(30);} throw Error('condition not reached: '+titles().join(','));};
  for(const name of order) { w.eval(name==='low'?low:hot); await delay(30); }
  return {w, calls, titles, visible, number, wait, close:()=>dom.window.close(), feedCalls:()=>feedCalls, release, on:()=>w.document.querySelector('#nsl1-panel [data-setting="posts"]').click(), comments:()=>w.document.querySelector('#nsl1-panel [data-setting="comments"]').click()};
}
const excluded = ['P1','P3','P7','P8'];
const unfiltered = ['P1','P3','P5','P6','P7','P8','P10','P11','P12','P13'];
const filtered = ['P5','P6','P10','P11','P12','P13','P14','P15','P16','P17'];

{
  const r=await setup({order:['low','hot']});
  try {
    await r.wait(()=>JSON.stringify(r.visible())===JSON.stringify(unfiltered));
    assert.equal(r.calls.get(101),1,'normal list lookup only');
    assert.equal(r.calls.size,1,'hotlist makes no author lookup when off');
    r.comments(); await delay(150);
    assert.deepEqual(r.visible(),unfiltered); assert.equal(r.calls.size,1,'comment switch independent');
    r.on();
    await r.wait(()=>JSON.stringify(r.visible())===JSON.stringify(filtered));
    assert.equal(r.calls.get(101),1,'same UID shared across normal list and multiple hot entries');
    assert.deepEqual(r.number(),Array.from({length:10},(_,i)=>String(i+1)));
    assert.ok(r.titles().includes('P5')&&r.titles().includes('P10'),'unknown or mismatched official rank fails open');
    assert.ok(!r.titles().includes('P2')&&!r.titles().includes('P4')&&!r.titles().includes('P9'),'blacklist, read level and unavailable filters remain');
    assert.match(r.w.document.getElementById('hot-last-update').title,/一级及以下作者 4/);
    r.w.document.getElementById('hot-toggle-container').click();
    await r.wait(()=>!r.titles().includes('P24'));
    assert.ok(r.titles().includes('P23'),'expand checks remaining');
    r.on(); await r.wait(()=>excluded.every(t=>r.titles().includes(t))&&r.titles().includes('P24'));
    const before=r.feedCalls(); r.on(); await r.wait(()=>excluded.every(t=>!r.titles().includes(t)));
    assert.equal(r.feedCalls(),before,'toggle rerenders without re-fetching feed');
    for(const id of [1,2]) {
      const old=r.feedCalls();
      r.w.document.querySelector('.hot-tab-item[data-idx="'+id+'"]').click();
      await r.wait(()=>r.feedCalls()>old&&JSON.stringify(r.visible())===JSON.stringify(filtered));
    }
    const old=r.feedCalls(); r.w.document.getElementById('hot-refresh-btn').click();
    await r.wait(()=>r.feedCalls()>old&&JSON.stringify(r.visible())===JSON.stringify(filtered));
    assert.equal(r.calls.get(101),1,'valid UID cache survives refresh and tab switch');
    console.log('toggle, comments independence, blacklist/read-level/unknown, refill, expand, tab, refresh and shared cache OK');
  } finally {r.close();}
}
{
  const r=await setup({order:['hot','low'],initial:true});
  try {
    await r.wait(()=>JSON.stringify(r.visible())===JSON.stringify(filtered));
    r.w.localStorage.setItem(settings,JSON.stringify({posts:false,comments:true}));
    r.w.dispatchEvent(new r.w.StorageEvent('storage',{key:settings,storageArea:r.w.localStorage}));
    await r.wait(()=>JSON.stringify(r.visible())===JSON.stringify(unfiltered));
    console.log('hot-first startup, persisted switch and cross-tab setting OK');
  } finally {r.close();}
}
{
  const r=await setup({order:['hot'],initial:true});
  try {
    await r.wait(()=>JSON.stringify(r.visible())===JSON.stringify(unfiltered));
    assert.equal(r.calls.size,0);
    console.log('standalone hotlist ignores stale setting without companion OK');
  } finally {r.close();}
}
{
  const r=await setup({order:['low','hot'],initial:true,held:true});
  try {
    await r.wait(()=>r.calls.has(103));
    r.on(); // disable while rank response outstanding
    await r.wait(()=>JSON.stringify(r.visible())===JSON.stringify(unfiltered));
    r.release(); await delay(250);
    assert.deepEqual(r.visible(),unfiltered,'late rank cannot hide when off');
    r.on(); await r.wait(()=>JSON.stringify(r.visible())===JSON.stringify(filtered));
    assert.equal(r.calls.get(103),1,'late success remains cached');
    console.log('late response / rapid switch OK');
  } finally {r.close();}
}

// 主帖始终显示；同一低等级作者的列表主题和评论各自独立屏蔽。
// 详情页上一页自动加载后插入的主帖，也必须保留。
{
  const row = (id, uid) => `<div class="content-item" id="${id}"><div class="nsk-content-meta-info"><div class="author-info"><a class="author-name" href="/space/${uid}">a${uid}</a></div></div><div class="content">正文</div></div>`;
  const dom = new JSDOM(`<div class="nsk-post">${row('main',101)}</div><div class="comments">${row('comment',101)}${row('high',102)}</div>` + html,
    { url:'https://www.nodeseek.com/post-1-1', runScripts:'outside-only' });
  const w = dom.window, doc = w.document;
  w.Response = globalThis.Response;
  w.localStorage.setItem(settings, JSON.stringify({posts:true,comments:true}));
  w.fetch = async url => {
    const uid = Number(String(url).split('/').pop());
    return new w.Response(JSON.stringify({success:true,detail:{member_id:uid,rank:uid===101?1:3}}));
  };
  const wait = async pred => {for(let i=0;i<100;i++){if(pred())return;await delay(20);}throw Error('main post test timed out');};
  const display = el => w.getComputedStyle(el).display;
  const get = id => doc.getElementById(id);
  try {
    w.eval(low);
    await wait(()=>get('main').dataset.nsl1Rank==='1' && get('comment').dataset.nsl1Rank==='1' && get('high').dataset.nsl1Rank==='3');
    assert.equal(get('main').dataset.nsl1Kind,'main');
    assert.notEqual(display(get('main')),'none');
    assert.match(get('main').querySelector('.nsl1-badge').textContent,/Lv\.1 发帖/);
    assert.equal(display(get('comment')),'none');
    assert.notEqual(display(get('high')),'none');
    assert.equal(display(doc.querySelector('.post-list-item')),'none');
    await wait(()=>doc.querySelector('#nsl1-status').textContent.includes('已屏蔽 2 条'));
    assert.match(doc.querySelector('#nsl1-status').textContent,/主帖 1 条仅标记/);
    doc.querySelector('#nsl1-panel [data-setting="comments"]').click();
    assert.notEqual(display(get('comment')),'none');
    assert.equal(display(doc.querySelector('.post-list-item')),'none');
    doc.querySelector('#nsl1-panel [data-setting="posts"]').click();
    assert.notEqual(display(doc.querySelector('.post-list-item')),'none');
    assert.notEqual(display(get('main')),'none');
    doc.querySelector('#nsl1-panel [data-setting="posts"]').click();
    doc.querySelector('#nsl1-panel [data-setting="comments"]').click();
    get('main').remove();
    doc.querySelector('.nsk-post').insertAdjacentHTML('beforeend',row('loaded-main',101));
    await wait(()=>get('loaded-main').dataset.nsl1Rank==='1');
    assert.equal(get('loaded-main').dataset.nsl1Kind,'main');
    assert.notEqual(display(get('loaded-main')),'none');
    assert.match(get('loaded-main').querySelector('.nsl1-badge').textContent,/Lv\.1 发帖/);
    console.log('main post stays visible, badge/count/toggles and inserted main post OK');
  } finally {w.close();}
}

console.log('ALL HOTLIST + LEVEL1 TESTS PASSED');
