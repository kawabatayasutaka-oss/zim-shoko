{
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = n => `<svg class="i"><use href="#i-${n}"/></svg>`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const jaSort = (a, b) => a.localeCompare(b, 'ja', { numeric: true });
const fmtSize = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const fmtDate = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };

/* ---------- 保存（IndexedDB） ---------- */
let db = null;
const memFiles = new Map();            // 保存できなかった本（この画面を開いている間だけ）
let memMeta = { folders: [], books: [], favs: [], hist: [] };
function openDB() {
  return new Promise(res => {
    try {
      const r = indexedDB.open('zim-shoko', 3);
      r.onupgradeneeded = () => {
        const d = r.result, has = n => d.objectStoreNames.contains(n);
        if (!has('folders')) d.createObjectStore('folders', { keyPath: 'id' });
        if (!has('books')) d.createObjectStore('books', { keyPath: 'id' });
        if (!has('files')) d.createObjectStore('files');
        if (!has('favs')) d.createObjectStore('favs', { keyPath: 'id' });
        if (!has('hist')) d.createObjectStore('hist', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
const tx = (store, mode, fn) => new Promise((res, rej) => {
  const t = db.transaction(store, mode), s = t.objectStore(store), r = fn(s);
  t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('abort'));
});
const dbAll = s => db ? tx(s, 'readonly', st => st.getAll()) : Promise.resolve(memMeta[s].slice());
const dbPut = (s, v, k) => db ? tx(s, 'readwrite', st => k === undefined ? st.put(v) : st.put(v, k)) : Promise.resolve(s !== 'files' && (memMeta[s] = memMeta[s].filter(x => x.id !== v.id).concat(v)));
const dbDel = (s, k) => db ? tx(s, 'readwrite', st => st.delete(k)) : Promise.resolve(s !== 'files' && (memMeta[s] = memMeta[s].filter(x => x.id !== k)));
const dbGet = (s, k) => db ? tx(s, 'readonly', st => st.get(k)) : Promise.resolve(undefined);

/* ---------- 状態 ---------- */
const S = { folders: [], books: [], favs: [], hist: [], cur: null };
const FAV = '★', HISTV = '◷', SPECIAL = { [FAV]: 'お気に入り', [HISTV]: '履歴' };
const folderOf = id => S.folders.find(f => f.id === id);
const pathOf = id => { const p = []; let f = folderOf(id); while (f) { p.unshift(f); f = folderOf(f.parent); } return p; };
const bandColor = s => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) >>> 0; return `hsl(${h % 360} 45% 42%)`; };
try { const c = localStorage.getItem('shoko-cur'); if (c) S.cur = c; } catch (e) {}

async function load() {
  [S.folders, S.books, S.favs, S.hist] = await Promise.all([dbAll('folders'), dbAll('books'), dbAll('favs').catch(() => []), dbAll('hist').catch(() => [])]);
  if (S.cur && !SPECIAL[S.cur] && !folderOf(S.cur)) S.cur = null;
  render();
}
/* 端末の「戻る」（Androidの戻るボタン・ジェスチャー）に合わせるための履歴 */
const HIST = (() => { try { return window.top === window; } catch (e) { return false; } })();
/* 「戻れる先」があるあいだ、ブラウザの履歴に印を1つだけ置いておき、戻るが押されたらアプリの中で1段戻す */
let armed = false;
const canBack = () => !!(sheetDone || SEL || !$('reader').classList.contains('hide') || S.cur || $('q').value.trim());
function arm() { if (!HIST || armed || !canBack()) return; try { history.pushState({ zs: 1 }, ''); armed = true; } catch (e) {} }
const depthOf = id => SPECIAL[id] ? 1 : pathOf(id).length;
function setCur(id, fromPop) {
  if (SEL) SEL = null;
  const d = depthOf(id);
  S.cur = id; try { localStorage.setItem('shoko-cur', id || ''); } catch (e) {} $('q').value = ''; render(); scrollTo(0, 0);
}

/* ---------- 本棚の描画 ---------- */
function countIn(fid) {
  const sub = S.folders.filter(f => f.parent === fid);
  return S.books.filter(b => b.folder === fid).length + sub.reduce((n, f) => n + countIn(f.id), 0);
}
function bookRow(b, showPath) {
  const icon = b.icon ? `<img src="${esc(b.icon)}" alt="">` : `<span class="ch">${esc([...b.title][0] || '本')}</span>`;
  const where = showPath ? `<span>${esc(['本棚', ...pathOf(b.folder).map(f => f.name)].join(' › '))}</span>` : '';
  const last = b.last ? `<span class="tag">続きから</span><span>${fmtDate(b.lastAt)}</span>` : '';
  return `<li class="row${selCls('b:' + b.id)}" data-b="${esc(b.id)}" data-k="${esc('b:' + b.id)}"><div class="ic book" style="--band:${bandColor(b.title)}">${icon}</div>
    <div class="meta"><div class="nm">${esc(b.title)}</div><div class="sb">${last}<span>${fmtSize(b.size)}</span>${b.temp ? '<span class="tag">未保存</span>' : ''}${where}</div></div>
    <button class="more" data-mb="${esc(b.id)}" aria-label="${esc(b.title)}の操作">${ico('more')}</button><span class="ck" aria-hidden="true">${ico('check')}</span></li>`;
}
function render() {
  const q = $('q').value.trim().toLowerCase();
  const crumb = SPECIAL[S.cur] ? [{ id: null, name: '本棚' }, { id: S.cur, name: SPECIAL[S.cur] }] : [{ id: null, name: '本棚' }, ...pathOf(S.cur)];
  $('dock').classList.toggle('hide', !!SPECIAL[S.cur] && !q);
  $('crumb').innerHTML = q ? `<b>「${esc($('q').value.trim())}」の検索結果</b>` :
    crumb.map((c, i) => i === crumb.length - 1 ? `<b>${esc(c.name)}</b>` : `<button data-go="${esc(c.id || '')}">${esc(c.name)}</button><span aria-hidden="true">›</span>`).join('');
  let html = '';
  if (q) {
    const hits = S.books.filter(b => (b.title + ' ' + b.name).toLowerCase().includes(q)).sort((a, b) => jaSort(a.title, b.title));
    const fh = S.folders.filter(f => f.name.toLowerCase().includes(q));
    html = fh.map(f => folderRow(f, true)).join('') + hits.map(b => bookRow(b, true)).join('');
    if (!html) html = `<li class="empty">見つかりませんでした。</li>`;
  } else if (S.cur === HISTV) {
    const hv = S.hist.filter(h => S.books.some(b => b.id === h.book)).sort((a, b) => b.at - a.at);
    html = hv.length ? `<li class="hhead"><span>新しい順に${hv.length}件</span><button class="btn" data-clear="1">履歴をすべて消す</button></li>` + hv.map(histRow).join('')
      : `<li class="empty"><strong>履歴はまだありません</strong>本のページを開くと、ここに新しい順に並びます。</li>`;
  } else if (S.cur === FAV) {
    const fv = S.favs.filter(f => S.books.some(b => b.id === f.book)).sort((a, b) => b.added - a.added);
    html = fv.map(favRow).join('') || `<li class="empty"><strong>お気に入りはまだありません</strong>本を読んでいるときに上の星を押すと、そのページがここに入ります。本そのものは、本の「⋯」から登録できます。</li>`;
  } else {
    const fs = S.folders.filter(f => (f.parent || null) === S.cur).sort((a, b) => jaSort(a.name, b.name));
    const bs = S.books.filter(b => (b.folder || null) === S.cur).sort((a, b) => jaSort(a.title, b.title));
    const nf = S.favs.filter(f => S.books.some(b => b.id === f.book)).length;
    const nh = S.hist.filter(h => S.books.some(b => b.id === h.book)).length;
    html = (S.cur === null && nf ? `<li class="row" data-f="${FAV}"><div class="ic fold fav">${ico('star')}</div><div class="meta"><div class="nm">お気に入り</div><div class="sb"><span>${nf}件</span></div></div></li>` : '')
      + (S.cur === null && nh ? `<li class="row" data-f="${HISTV}"><div class="ic fold">${ico('clock')}</div><div class="meta"><div class="nm">履歴</div><div class="sb"><span>${nh}件</span></div></div></li>` : '')
      + fs.map(f => folderRow(f)).join('') + bs.map(b => bookRow(b)).join('');
    if (!html) html = S.cur ? `<li class="empty"><strong>空のフォルダです</strong>下の「ZIMを追加」でこのフォルダに本を入れるか、ほかの本を「移動」で入れられます。</li>`
      : `<li class="empty"><strong>まだ本がありません</strong>「ZIMを追加」でスマホの中の .zim ファイルを選ぶと、この本棚に保存されます。フォルダを作って分類もできます。</li>`;
  }
  $('list').innerHTML = html;
  const keys = visKeys();
  if (SEL) { for (const k of [...SEL]) if (!keys.includes(k)) SEL.delete(k); }
  $('lib').classList.toggle('sel', !!SEL);
  $('selTop').classList.toggle('hide', !!SEL || !keys.length);
  $('dock').classList.toggle('hide', !!SEL || (!!SPECIAL[S.cur] && !q));
  $('selbar').classList.toggle('hide', !SEL);
  arm();
  if (SEL) {
    const n = SEL.size, sp = !q && SPECIAL[S.cur];
    $('selN').textContent = n ? `${n}件を選択中` : '選んでください';
    $('selAll').textContent = n && n === keys.length ? '選択を解除' : 'すべて選択';
    $('selMove').classList.toggle('hide', !!sp);
    $('selDel').textContent = sp === 'お気に入り' ? '外す' : sp === '履歴' ? '消す' : '削除';
    $('selMove').disabled = $('selDel').disabled = !n;
  }
}
/* ---------- まとめて選ぶ ---------- */
let SEL = null;
const selCls = k => SEL && SEL.has(k) ? ' on' : '';
const visKeys = () => [...$('list').querySelectorAll('.row[data-k]')].map(r => r.dataset.k);
function enterSel(k) { if (!SEL) SEL = new Set(); if (k) SEL.add(k); render(); }
function exitSel() { if (!SEL) return; SEL = null; render(); }
function toggleSel(k) { SEL.has(k) ? SEL.delete(k) : SEL.add(k); render(); }
$('selTop').onclick = () => enterSel();
$('selDone').onclick = () => exitSel(false);
$('selAll').onclick = () => { const ks = visKeys(); if (SEL.size === ks.length) SEL.clear(); else ks.forEach(k => SEL.add(k)); render(); };
const selItems = () => { const o = { b: [], f: [], v: [], h: [] }; SEL.forEach(k => o[k[0]].push(k.slice(2))); return o; };
$('selMove').onclick = async () => {
  const o = selItems(); if (!o.b.length && !o.f.length) return;
  const label = [o.b.length && `本${o.b.length}冊`, o.f.length && `フォルダ${o.f.length}つ`].filter(Boolean).join('と');
  const t = await pickFolder(`${label}の移動先`, o.f);
  if (t === undefined) return;
  for (const id of o.b) { const b = S.books.find(x => x.id === id); if (b) { b.folder = t; await dbPut('books', b); } }
  for (const id of o.f) { const f = folderOf(id); if (f) { f.parent = t; await dbPut('folders', f); } }
  flash(`${label}を「${t ? folderOf(t).name : '本棚'}」へ移動しました`);
  exitSel(false);
};
$('selDel').onclick = async () => {
  const o = selItems();
  if (o.v.length || o.h.length) {
    for (const id of o.v) await delFav(id);
    for (const id of o.h) await delHist(id);
    flash(`${o.v.length + o.h.length}件を${o.v.length ? 'お気に入りから外しました' : '履歴から消しました'}`); return exitSel(false);
  }
  if (!o.b.length && !o.f.length) return;
  const label = [o.b.length && `本${o.b.length}冊`, o.f.length && `フォルダ${o.f.length}つ`].filter(Boolean).join('と');
  if (!await confirmSheet(`${label}を削除しますか？`, (o.b.length ? '本はこのアプリの本棚から消えます（スマホの中の元のファイルは残ります）。' : '') + (o.f.length ? '削除するフォルダの中にある、選んでいない本やフォルダは、ひとつ上へ移します。' : ''), '削除')) return;
  for (const id of o.b) {
    await dbDel('books', id); await dbDel('files', id).catch(() => {}); memFiles.delete(id); S.books = S.books.filter(x => x.id !== id);
    for (const f of S.favs.filter(f => f.book === id)) await delFav(f.id);
    for (const h of S.hist.filter(h => h.book === id)) await delHist(h.id);
  }
  const fs = o.f.map(folderOf).filter(Boolean).sort((a, b) => pathOf(b.id).length - pathOf(a.id).length);   // 深いフォルダから
  for (const f of fs) {
    for (const b of S.books.filter(b => b.folder === f.id)) { b.folder = f.parent || null; await dbPut('books', b); }
    for (const c of S.folders.filter(c => c.parent === f.id)) { c.parent = f.parent || null; await dbPut('folders', c); }
    await dbDel('folders', f.id); S.folders = S.folders.filter(x => x.id !== f.id);
  }
  flash(`${label}を削除しました`); showUsage();
  exitSel(false);
};
const fmtTime = t => { const d = new Date(t), n = new Date(), hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === n.toDateString() ? `今日 ${hm}` : `${d.getMonth() + 1}/${d.getDate()} ${hm}`; };
function histRow(h) {
  const b = S.books.find(x => x.id === h.book);
  const icon = b.icon ? `<img src="${esc(b.icon)}" alt="">` : `<span class="ch">${esc([...b.title][0] || '本')}</span>`;
  return `<li class="row${selCls('h:' + h.id)}" data-hist="${esc(h.id)}" data-k="${esc('h:' + h.id)}"><div class="ic book" style="--band:${bandColor(b.title)}">${icon}</div>
    <div class="meta"><div class="nm">${esc(h.title)}</div><div class="sb"><span>${esc(b.title)}</span><span>${fmtTime(h.at)}</span></div></div>
    <button class="more" data-mhist="${esc(h.id)}" aria-label="${esc(h.title)}の操作">${ico('more')}</button><span class="ck" aria-hidden="true">${ico('check')}</span></li>`;
}
function favRow(f) {
  const b = S.books.find(x => x.id === f.book);
  const icon = b.icon ? `<img src="${esc(b.icon)}" alt="">` : `<span class="ch">${esc([...b.title][0] || '本')}</span>`;
  return `<li class="row${selCls('v:' + f.id)}" data-fav="${esc(f.id)}" data-k="${esc('v:' + f.id)}"><div class="ic book" style="--band:${bandColor(b.title)}">${icon}</div>
    <div class="meta"><div class="nm">${esc(f.title)}</div><div class="sb">${f.path ? `<span>${esc(b.title)}</span>` : '<span>本</span>'}<span>${fmtDate(f.added)}</span></div></div>
    <button class="more" data-mfav="${esc(f.id)}" aria-label="${esc(f.title)}の操作">${ico('more')}</button><span class="ck" aria-hidden="true">${ico('check')}</span></li>`;
}
function folderRow(f, showPath) {
  const n = countIn(f.id), subs = S.folders.filter(x => x.parent === f.id).length;
  const where = showPath ? `<span>${esc(['本棚', ...pathOf(f.parent).map(x => x.name)].join(' › '))}</span>` : '';
  return `<li class="row${selCls('f:' + f.id)}" data-f="${esc(f.id)}" data-k="${esc('f:' + f.id)}"><div class="ic fold">${ico('folder')}</div>
    <div class="meta"><div class="nm">${esc(f.name)}</div><div class="sb"><span>${n}冊</span>${subs ? `<span>フォルダ${subs}</span>` : ''}${where}</div></div>
    <button class="more" data-mf="${esc(f.id)}" aria-label="${esc(f.name)}の操作">${ico('more')}</button><span class="ck" aria-hidden="true">${ico('check')}</span></li>`;
}
async function showUsage() {
  try { const e = await navigator.storage.estimate(); $('use').textContent = `使用 ${fmtSize(e.usage || 0)}`; } catch (e) {}
  $('note').textContent = db ? '' : 'この画面では本を保存できないため、閉じると本棚が空に戻ります。';
}

/* ---------- シート ---------- */
let sheetDone = null;
function sheet(html, onOpen) {
  $('sheet').innerHTML = html; $('veil').classList.remove('hide'); arm();
  return new Promise(res => { sheetDone = v => { $('veil').classList.add('hide'); sheetDone = null; res(v); }; if (onOpen) onOpen($('sheet')); });
}
$('veil').addEventListener('click', e => { if (e.target === $('veil') && sheetDone) sheetDone(null); });
$('sheet').addEventListener('click', e => { const o = e.target.closest('[data-v]'); if (o && !o.disabled && sheetDone) sheetDone(o.dataset.v); });
addEventListener('keydown', e => { if (e.key === 'Escape' && sheetDone) sheetDone(null); });
function ask(title, value, okLabel) {
  return sheet(`<h2>${esc(title)}</h2><input class="field" id="ask" value="${esc(value || '')}" autocomplete="off">
    <div class="acts"><button class="btn" data-v="">やめる</button><button class="btn pri" id="askOk">${esc(okLabel || '決定')}</button></div>`, s => {
    const i = s.querySelector('#ask'), ok = () => sheetDone && sheetDone('=' + i.value.trim());
    s.querySelector('#askOk').onclick = ok; i.onkeydown = e => { if (e.key === 'Enter') ok(); };
    setTimeout(() => { i.focus(); i.select(); }, 60);
  }).then(v => v && v.length > 1 ? v.slice(1) : null);
}
const confirmSheet = (title, text, label) => sheet(`<h2>${esc(title)}</h2><p>${esc(text)}</p>
  <div class="acts"><button class="btn" data-v="">やめる</button><button class="btn pri" data-v="ok" style="background:var(--shu);border-color:var(--shu)">${esc(label)}</button></div>`).then(v => v === 'ok');
function toast(msg) { return sheet(`<h2>${esc(msg)}</h2><div class="acts"><button class="btn pri" data-v="ok">OK</button></div>`); }

function pickFolder(title, exclude) {   // exclude: フォルダid（またはその配列）。自分と子孫は選べない
  const bad = new Set();
  const ex = exclude ? [].concat(exclude) : [];
  const mark = id => { bad.add(id); S.folders.filter(f => f.parent === id).forEach(f => mark(f.id)); };
  ex.forEach(mark);
  const rows = [];
  const walk = (pid, d) => S.folders.filter(f => (f.parent || null) === pid).sort((a, b) => jaSort(a.name, b.name)).forEach(f => {
    rows.push(`<button class="opt" data-v="f:${esc(f.id)}" ${bad.has(f.id) ? 'disabled' : ''} style="padding-left:${20 + d * 22}px">${ico('folder')}${esc(f.name)}</button>`); walk(f.id, d + 1);
  });
  walk(null, 1);
  return sheet(`<h2>${esc(title)}</h2><button class="opt" data-v="root">${ico('shelf')}本棚（いちばん上）</button>${rows.join('')}
    <button class="opt" data-v="new">${ico('fplus')}新しいフォルダを作って移動</button>`).then(async v => {
    if (!v) return undefined;
    if (v === 'root') return null;
    if (v === 'new') { const n = await ask('新しいフォルダの名前', '', '作成'); if (!n) return undefined; const f = { id: uid(), name: n, parent: S.cur }; await dbPut('folders', f); S.folders.push(f); return f.id; }
    return v.slice(2);
  });
}

/* ---------- 本棚の操作 ---------- */
$('crumb').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) setCur(b.dataset.go || null); });
$('q').addEventListener('input', render);
let lpT = 0, lpFired = false, lpXY = null;
const lpAct = r => { if (lpFired) return; lpFired = true; if (navigator.vibrate) try { navigator.vibrate(15); } catch (er) {} SEL ? toggleSel(r.dataset.k) : enterSel(r.dataset.k); };
$('list').addEventListener('pointerdown', () => { lpFired = false; });
$('list').addEventListener('touchstart', e => { const r = e.target.closest('.row[data-k]'); clearTimeout(lpT); if (!r || e.target.closest('.more')) return; const t = e.touches[0]; lpXY = [t.clientX, t.clientY]; lpT = setTimeout(() => lpAct(r), 480); }, { passive: true });
$('list').addEventListener('touchmove', e => { if (!lpXY) return; const t = e.touches[0]; if (Math.hypot(t.clientX - lpXY[0], t.clientY - lpXY[1]) > 10) clearTimeout(lpT); }, { passive: true });
['touchend', 'touchcancel'].forEach(t => $('list').addEventListener(t, () => clearTimeout(lpT), { passive: true }));
addEventListener('scroll', () => clearTimeout(lpT), { passive: true });
$('list').addEventListener('contextmenu', e => { const r = e.target.closest('.row[data-k]'); if (!r) return; e.preventDefault(); clearTimeout(lpT); lpAct(r); });
$('list').addEventListener('click', e => {
  if (lpFired) { lpFired = false; return; }                // 長押しの指を離したときのタップは無視
  if (SEL) { const r = e.target.closest('.row[data-k]'); if (r) toggleSel(r.dataset.k); return; }
  if (e.target.closest('[data-clear]')) return clearHist();
  const mh = e.target.closest('[data-mhist]');
  if (mh) return histMenu(mh.dataset.mhist);
  const mb = e.target.closest('[data-mb]'), mf = e.target.closest('[data-mf]'), mv = e.target.closest('[data-mfav]');
  if (mb) return bookMenu(mb.dataset.mb);
  if (mf) return folderMenu(mf.dataset.mf);
  if (mv) return favMenu(mv.dataset.mfav);
  const r = e.target.closest('.row');
  if (r && r.dataset.hist) openHist(r.dataset.hist);
  else if (r && r.dataset.fav) openFav(r.dataset.fav);
  else if (r && r.dataset.f) setCur(r.dataset.f);
  else if (r && r.dataset.b) openBook(r.dataset.b);
});
$('newFolder').onclick = async () => {
  const n = await ask(S.cur ? `「${folderOf(S.cur).name}」の中に作るフォルダの名前` : '新しいフォルダの名前', '', '作成');
  if (!n) return;
  const f = { id: uid(), name: n, parent: S.cur }; await dbPut('folders', f); S.folders.push(f); render();
};
async function bookMenu(id) {
  const b = S.books.find(x => x.id === id);
  const v = await sheet(`<h2>${esc(b.title)}</h2><p>${esc(b.name)}・${fmtSize(b.size)}</p>
    ${b.last ? `<button class="opt" data-v="cont">${ico('text')}続きから読む</button>` : ''}
    <button class="opt" data-v="top">${ico('home')}表紙から開く</button>
    <button class="opt" data-v="ren">${ico('text')}名前を変える</button>
    <button class="opt" data-v="fav">${ico('star')}${favOf(id, null) ? 'お気に入りから外す' : 'お気に入りに登録'}</button>
    <button class="opt" data-v="mv">${ico('folder')}フォルダへ移動</button>
    <button class="opt danger" data-v="del">${ico('x')}本棚から削除</button>`);
  if (v === 'fav') { const f = favOf(id, null); if (f) await delFav(f.id); else await addFav({ book: id, path: null, title: b.title, y: 0 }); render(); flash(f ? 'お気に入りから外しました' : 'お気に入りに登録しました'); }
  if (v === 'cont') openBook(id);
  if (v === 'top') openBook(id, true);
  if (v === 'ren') { const n = await ask('本の名前', b.title, '変更'); if (n) { b.title = n; await dbPut('books', b); render(); } }
  if (v === 'mv') { const t = await pickFolder(`「${b.title}」の移動先`); if (t !== undefined) { b.folder = t; await dbPut('books', b); render(); } }
  if (v === 'del' && await confirmSheet('本を削除しますか？', `「${b.title}」をこのアプリの本棚から消します。スマホの中の元のファイルは残ります。`, '削除')) {
    await dbDel('books', id); await dbDel('files', id).catch(() => {}); memFiles.delete(id); S.books = S.books.filter(x => x.id !== id);
    for (const f of S.favs.filter(f => f.book === id)) await delFav(f.id);
    for (const h of S.hist.filter(h => h.book === id)) await delHist(h.id);
    render(); showUsage();
  }
}
/* ---------- お気に入り ---------- */
const favOf = (book, path) => S.favs.find(f => f.book === book && (f.path || null) === (path || null));
async function addFav(o) { const f = { id: uid(), added: Date.now(), ...o }; await dbPut('favs', f).catch(() => {}); S.favs.push(f); return f; }
async function delFav(id) { await dbDel('favs', id).catch(() => {}); S.favs = S.favs.filter(f => f.id !== id); }
function openFav(id) { const f = S.favs.find(x => x.id === id); if (f) openBook(f.book, f.path ? { path: f.path, y: f.y || 0 } : false); }
async function favMenu(id) {
  const f = S.favs.find(x => x.id === id), b = S.books.find(x => x.id === f.book);
  const v = await sheet(`<h2>${esc(f.title)}</h2><p>${esc(b ? b.title : '')}</p>
    <button class="opt" data-v="open">${ico('text')}開く</button>
    <button class="opt" data-v="ren">${ico('text')}名前を変える</button>
    <button class="opt danger" data-v="del">${ico('x')}お気に入りから外す</button>`);
  if (v === 'open') openFav(id);
  if (v === 'ren') { const n = await ask('お気に入りの名前', f.title, '変更'); if (n) { f.title = n; await dbPut('favs', f).catch(() => {}); render(); } }
  if (v === 'del') { await delFav(id); render(); }
}
/* ---------- 履歴 ---------- */
const HMAX = 300;
async function delHist(id) { await dbDel('hist', id).catch(() => {}); S.hist = S.hist.filter(h => h.id !== id); }
function noteHist(path, title, y) {                       // ページを開いたら記録（同じページは新しい時刻と位置に置き換え）
  if (!R.book) return;
  const id = R.book.id + '|' + path;
  let h = S.hist.find(x => x.id === id);
  if (!h) { h = { id, book: R.book.id, path }; S.hist.push(h); }
  h.title = title || h.title || path; h.at = Date.now(); if (y != null) h.y = y;
  dbPut('hist', h).catch(() => {});
  if (S.hist.length > HMAX) { S.hist.sort((a, b) => b.at - a.at); S.hist.splice(HMAX).forEach(o => dbDel('hist', o.id).catch(() => {})); }
}
function openHist(id) { const h = S.hist.find(x => x.id === id); if (h) openBook(h.book, { path: h.path, y: h.y || 0 }); }
async function histMenu(id) {
  const h = S.hist.find(x => x.id === id), b = S.books.find(x => x.id === h.book);
  const fav = favOf(h.book, h.path);
  const v = await sheet(`<h2>${esc(h.title)}</h2><p>${esc(b ? b.title : '')}・${fmtTime(h.at)}</p>
    <button class="opt" data-v="open">${ico('text')}開く</button>
    <button class="opt" data-v="fav">${ico('star')}${fav ? 'お気に入りから外す' : 'お気に入りに登録'}</button>
    <button class="opt danger" data-v="del">${ico('x')}履歴から消す</button>`);
  if (v === 'open') openHist(id);
  if (v === 'fav') { if (fav) await delFav(fav.id); else await addFav({ book: h.book, path: h.path, title: h.title, y: h.y || 0 }); flash(fav ? 'お気に入りから外しました' : 'お気に入りに登録しました'); render(); }
  if (v === 'del') { await delHist(id); render(); }
}
async function clearHist() {
  if (!await confirmSheet('履歴をすべて消しますか？', '開いたページの記録を消します。本やお気に入りは消えません。', 'すべて消す')) return;
  for (const h of S.hist.slice()) await delHist(h.id);
  setCur(null);
}
let flashT = 0;
function flash(msg) { const el = $('flash'); el.textContent = msg; el.classList.remove('hide'); clearTimeout(flashT); flashT = setTimeout(() => el.classList.add('hide'), 1800); }
async function folderMenu(id) {
  const f = folderOf(id);
  const v = await sheet(`<h2>${esc(f.name)}</h2><p>${countIn(id)}冊</p>
    <button class="opt" data-v="ren">${ico('text')}名前を変える</button>
    <button class="opt" data-v="mv">${ico('folder')}別のフォルダへ移動</button>
    <button class="opt danger" data-v="del">${ico('x')}フォルダを削除</button>`);
  if (v === 'ren') { const n = await ask('フォルダの名前', f.name, '変更'); if (n) { f.name = n; await dbPut('folders', f); render(); } }
  if (v === 'mv') { const t = await pickFolder(`「${f.name}」の移動先`, id); if (t !== undefined) { f.parent = t; await dbPut('folders', f); render(); } }
  if (v === 'del' && await confirmSheet('フォルダを削除しますか？', `「${f.name}」を消します。中の本とフォルダは消さずに、ひとつ上（${f.parent ? folderOf(f.parent).name : '本棚'}）へ移します。`, '削除')) {
    for (const b of S.books.filter(b => b.folder === id)) { b.folder = f.parent || null; await dbPut('books', b); }
    for (const c of S.folders.filter(c => c.parent === id)) { c.parent = f.parent || null; await dbPut('folders', c); }
    await dbDel('folders', id); S.folders = S.folders.filter(x => x.id !== id); render();
  }
}

/* ---------- ZIMの追加 ---------- */
$('addZim').onclick = () => $('file').click();
const toDataURL = (bytes, type) => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(''); fr.readAsDataURL(new Blob([bytes], { type })); });
$('file').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (err) {}
  const fails = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    sheet(`<h2>追加しています（${i + 1}/${files.length}）</h2><p>${esc(f.name)}・${fmtSize(f.size)}<br>大きなファイルは保存に時間がかかります。</p>`);
    try {
      const z = await Zim.open(f);
      const title = (await z.metaText('Title')) || f.name.replace(/\.zim$/i, '');
      let icon = '', ill = await z.meta('Illustration_48x48@1').catch(() => null);
      if (!ill) for (const p of ['-/favicon', 'I/favicon.png']) { const e2 = await z.get(p).catch(() => null); if (e2 && /image/.test(e2.mime)) { ill = await z.data(e2); break; } }
      if (ill) icon = await toDataURL(ill, 'image/png');
      const b = { id: uid(), name: f.name, title, size: f.size, folder: S.cur, added: Date.now(), icon, last: null, lastAt: 0 };
      try { await dbPut('files', f, b.id); } catch (err) { b.temp = true; memFiles.set(b.id, f); }
      if (!db) { b.temp = true; memFiles.set(b.id, f); }
      await dbPut('books', b); S.books.push(b);
    } catch (err) { fails.push(`${f.name}：${err.message || err}`); }
  }
  if (sheetDone) sheetDone(null);
  render(); showUsage();
  if (fails.length) toast('追加できなかったファイルがあります：' + fails.join(' / '));
  else if (S.books.some(b => b.temp && memFiles.has(b.id))) toast('容量が足りないなどの理由で保存できなかった本があります。「未保存」の本は、この画面を閉じるまで読めます。');
};

/* ---------- 読書画面 ---------- */
const R = { book: null, zim: null, urls: new Map(), hist: [], cur: null, token: 0 };
let frame = $('frame');
/* ページを切り替えるたびに枠を作り直す（ブラウザの履歴が増えて、端末の「戻る」と食い違わないように） */
function setFrame(html) {
  const nf = frame.cloneNode(false);
  nf.addEventListener('load', hook);
  nf.srcdoc = html;
  frame.replaceWith(nf); frame = nf;
}
const ZB = 'https://zim.invalid/';
const encPath = p => p.split('/').map(encodeURIComponent).join('/');
function resolveRef(ref, base) {
  let u; try { u = new URL(ref, ZB + encPath(base)); } catch (e) { return null; }
  if (u.origin !== new URL(ZB).origin) return { ext: u.href };
  let p; try { p = decodeURIComponent(u.pathname.slice(1)); } catch (e) { p = u.pathname.slice(1); }
  return { path: p, hash: u.hash ? decodeURIComponent(u.hash.slice(1)) : '' };
}
async function resURL(path) {
  if (R.urls.has(path)) return R.urls.get(path);
  const p = (async () => {
    const e = await R.zim.get(path); if (!e) return '';
    let d = await R.zim.data(e), mime = e.mime;
    if (/css/.test(mime)) d = new TextEncoder().encode(await fixCSS(new TextDecoder().decode(d), e.path));
    return URL.createObjectURL(new Blob([d], { type: mime }));
  })().catch(() => '');
  R.urls.set(path, p); return p;
}
async function fixCSS(css, base) {
  const refs = [...css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)];
  const map = new Map();
  await Promise.all(refs.map(async m => { const r = resolveRef(m[2], base); if (r && r.path && !/^data:/.test(m[2])) map.set(m[2], await resURL(r.path)); }));
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, u) => map.get(u) ? `url("${map.get(u)}")` : all);
}
async function openBook(id, opt) {
  const fromTop = opt === true, at = opt && typeof opt === 'object' ? opt : null;
  const b = S.books.find(x => x.id === id);
  let blob = memFiles.get(id) || await dbGet('files', id).catch(() => null);
  if (!blob) return toast('この本のデータが見つかりません。もう一度「ZIMを追加」してください。');
  try { R.zim = await Zim.open(blob); } catch (e) { return toast('開けませんでした：' + e.message); }
  R.book = b; R.hist = []; R.urls.forEach(p => p.then(u => u && URL.revokeObjectURL(u))); R.urls.clear();
  $('rTitle').textContent = b.title;
  $('reader').classList.remove('hide'); document.body.style.overflow = 'hidden'; arm();
  let start = null, y = 0;
  if (at) { start = at.path; y = at.y || 0; }
  else if (!fromTop && b.last) { start = b.last; y = b.lastY || 0; }
  const m = await R.zim.main().catch(() => null);
  if (!start) { start = m ? m.path : null; y = 0; }
  if (!start) return toast('表紙のページが見つかりませんでした。');
  const se = await R.zim.get(start).catch(() => null);
  if (m && se && se.path !== m.path) R.hist = [{ path: m.path, hash: '', y: 0 }];   // 戻るで、まず本のトップ（表紙・目次）へ
  go(start, '', 'open', y);
}
function saveY() {
  if (!R.book || !R.cur || R.loading) return;
  try { R.book.lastY = Math.round(frame.contentWindow.scrollY); } catch (e) { return; }
  dbPut('books', R.book).catch(() => {});
  const h = S.hist.find(x => x.id === R.book.id + '|' + R.cur.path);
  if (h) { h.y = R.book.lastY; dbPut('hist', h).catch(() => {}); }
}
function closeBook(fromPop) {
  saveY();
  $('reader').classList.add('hide'); document.body.style.overflow = '';
  setFrame('<!DOCTYPE html><title></title>'); R.zim = null; R.cur = null; render();
}
function doBack(fromPop) {
  const fq = R.cur && R.cur.fromFind;                       // 「タイトルで探す」から来たページなら、検索結果に戻る
  const h = R.hist.pop();
  if (!h) return closeBook(fromPop);                       // 元のページがなければ本棚へ
  R.backSnap = h.snap;
  go(h.path, '', 'back', h.y).then(() => { if (fq != null) openFind(fq); });   // 前のページの、読んでいた位置へ
}
/* ページを離れるときに、検索欄の文字や、スクリプトが書き足した検索結果などを覚えておく */
function snapPage() {
  let doc; try { doc = frame.contentDocument; } catch (e) { return null; }
  if (!doc || !doc.body) return null;
  const vals = [...doc.querySelectorAll('input,textarea,select')].map((el, i) => [el.id || el.name || 'i' + i, el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value]).filter(v => v[1] !== '' && v[1] !== false);
  const fill = [], orig = R.orig || new Map();
  for (const el of doc.querySelectorAll('[id]')) {
    if (/^(P|H[1-6]|LI|SECTION|ARTICLE|BLOCKQUOTE)$/.test(el.tagName)) continue;
    const n = el.innerHTML.length;
    if (n && n < 400000 && orig.has(el.id) && orig.get(el.id) !== n) fill.push([el.id, el.innerHTML]);
  }
  return vals.length || fill.length ? { vals, fill } : null;
}
function restorePage(w, doc, sn) {
  [...doc.querySelectorAll('input,textarea,select')].forEach((el, i) => {
    const v = sn.vals.find(x => x[0] === (el.id || el.name || 'i' + i)); if (!v) return;
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = v[1]; else el.value = v[1];
    ['input', 'change'].forEach(t => el.dispatchEvent(new w.Event(t, { bubbles: true })));
  });
  setTimeout(() => sn.fill.forEach(([id, html]) => { const el = doc.getElementById(id); if (el && !el.innerHTML.trim()) el.innerHTML = html; }), 200);
}
addEventListener('popstate', () => {
  armed = false;
  if (sheetDone) sheetDone(null);
  else if (SEL && $('reader').classList.contains('hide')) exitSel();
  else if (!$('reader').classList.contains('hide')) doBack(true);
  else if ($('q').value.trim()) { $('q').value = ''; render(); }
  else if (S.cur) setCur(SPECIAL[S.cur] ? null : (folderOf(S.cur) || {}).parent || null, true);
  arm();
});
async function go(path, hash, push, y) {
  const tok = ++R.token;
  R.loading = true;
  $('load').classList.remove('hide');
  try {
    const e = await R.zim.get(path);
    if (!e) { $('load').classList.add('hide'); R.loading = false; return toast('ページが見つかりません：' + path); }
    if (!/html/.test(e.mime)) { $('load').classList.add('hide'); R.loading = false; return toast('この種類のファイルは表示できません（' + e.mime + '）'); }
    const html = await R.zim.text(e);
    const doc = await buildDoc(html, e.path, hash);
    if (tok !== R.token) return;
    if (push === true && R.cur) { let cy = 0; try { cy = frame.contentWindow.scrollY; } catch (er) {} R.hist.push({ ...R.cur, y: cy, snap: snapPage() }); }
    R.cur = { path: e.path, hash, fromFind: R.nextFind != null ? R.nextFind : null };
    R.nextFind = null;
    R.pendingSnap = push === 'back' ? R.backSnap || null : null; R.backSnap = null;
    R.nextOrig = R.builtOrig;
    R.pendingY = y > 0 ? y : null;
    setFrame(doc);
    $('rBack').setAttribute('aria-label', R.hist.length ? '前のページへ戻る' : '本棚へ戻る');
    R.book.last = e.path; R.book.lastY = R.pendingY || 0; R.book.lastAt = Date.now(); dbPut('books', R.book).catch(() => {});
    setStar();
  } catch (err) { $('load').classList.add('hide'); R.loading = false; toast('表示できませんでした：' + (err.message || err)); }
}
async function buildDoc(html, base, hash) {
  const d = new DOMParser().parseFromString(html, 'text/html');
  d.querySelectorAll('base,meta[http-equiv]').forEach(x => x.remove());
  const jobs = [];
  const swap = (el, attr) => { const v = el.getAttribute(attr); if (!v || /^(data|blob|https?|mailto|tel|javascript):/i.test(v)) return; const r = resolveRef(v, base); if (r && r.path) jobs.push(resURL(r.path).then(u => el.setAttribute(attr, u || ''))); };
  d.querySelectorAll('img[src],source[src],video[src],audio[src],track[src],input[src]').forEach(el => swap(el, 'src'));
  d.querySelectorAll('video[poster]').forEach(el => swap(el, 'poster'));
  d.querySelectorAll('image[href],use[href]').forEach(el => swap(el, 'href'));
  d.querySelectorAll('image').forEach(el => el.hasAttribute('xlink:href') && swap(el, 'xlink:href'));
  d.querySelectorAll('[srcset]').forEach(el => {
    const parts = el.getAttribute('srcset').split(',').map(s => s.trim()).filter(Boolean);
    jobs.push(Promise.all(parts.map(async s => { const [u, ...w] = s.split(/\s+/); const r = resolveRef(u, base); const b = r && r.path ? await resURL(r.path) : u; return [b, ...w].join(' '); })).then(a => el.setAttribute('srcset', a.join(', '))));
  });
  d.querySelectorAll('[style]').forEach(el => { if (/url\(/.test(el.getAttribute('style'))) jobs.push(fixCSS(el.getAttribute('style'), base).then(c => el.setAttribute('style', c))); });
  d.querySelectorAll('style').forEach(el => jobs.push(fixCSS(el.textContent, base).then(c => { el.textContent = c; })));
  d.querySelectorAll('link[href]').forEach(el => {
    const rel = (el.getAttribute('rel') || '').toLowerCase(), r = resolveRef(el.getAttribute('href'), base);
    if (!/stylesheet/.test(rel) || !r || !r.path) { if (!/stylesheet/.test(rel)) el.remove(); return; }
    jobs.push(R.zim.get(r.path).then(async e => { if (!e) return el.remove(); const st = d.createElement('style'); if (el.media) st.media = el.media; st.textContent = await fixCSS(await R.zim.text(e), e.path); el.replaceWith(st); }));
  });
  d.querySelectorAll('script[src]').forEach(el => {
    const r = resolveRef(el.getAttribute('src'), base);
    if (!r || !r.path) return el.remove();
    jobs.push(R.zim.get(r.path).then(async e => { const s = d.createElement('script'); if (e) s.textContent = (await R.zim.text(e)).replace(/<\/script/gi, '<\\/script'); for (const a of el.attributes) if (!/^(src|integrity|crossorigin|async|defer)$/.test(a.name)) s.setAttribute(a.name, a.value); el.replaceWith(s); }));
  });
  d.querySelectorAll('a[href]').forEach(a => { if (/^https?:/i.test(a.getAttribute('href'))) a.setAttribute('target', '_blank'); });
  await Promise.all(jobs);
  const fc = fontCSS();
  if (fc) { const st = d.createElement('style'); st.textContent = fc; (d.head || d.documentElement).appendChild(st); }
  const pre = d.createElement('script');
  pre.textContent = hash ? `try{location.replace(location.href.split('#')[0]+'#'+${JSON.stringify(encodeURIComponent(hash))})}catch(e){}` : '';
  (d.head || d.documentElement).prepend(pre);
  R.builtOrig = new Map([...d.querySelectorAll('[id]')].map(el => [el.id, el.innerHTML.length]));
  return '<!DOCTYPE html>' + d.documentElement.outerHTML;
}
function hook() {
  let w, doc;
  try { w = frame.contentWindow; doc = frame.contentDocument; } catch (e) { return; }
  if (!doc || !R.zim) return;
  if (!/^about:srcdoc/.test(w.location.href)) { if (R.cur) go(R.cur.path, R.cur.hash, false); return; }   // 迷子になったら戻す
  $('load').classList.add('hide'); R.loading = false;
  const t = doc.title; if (t) $('rTitle').textContent = t;
  if (R.cur) noteHist(R.cur.path, t, R.pendingY != null ? R.pendingY : 0);
  R.orig = R.nextOrig || new Map();
  if (R.pendingSnap) { const sn = R.pendingSnap; R.pendingSnap = null; setTimeout(() => { try { restorePage(w, doc, sn); } catch (e) {} }, 30); }
  if (R.pendingY != null) {                                   // 戻ったときに、読んでいた位置へ（画像の読み込みなどで崩れても直す）
    const y = R.pendingY; R.pendingY = null; let stop = false;
    const cancel = () => { stop = true; };
    ['touchstart', 'wheel', 'keydown'].forEach(t => w.addEventListener(t, cancel, { once: true, passive: true }));
    [0, 60, 180, 400, 800, 1400, 2200].forEach(ms => setTimeout(() => { if (!stop && Math.abs(w.scrollY - y) > 2) w.scrollTo(0, y); }, ms));
  }
  else if (R.cur && R.cur.hash) setTimeout(() => { const el = doc.getElementById(R.cur.hash) || doc.getElementsByName(R.cur.hash)[0]; if (el && w.scrollY < 2) el.scrollIntoView({ block: 'start' }); }, 60);
  let st = 0;
  w.addEventListener('scroll', () => { clearTimeout(st); st = setTimeout(() => { if (frame.contentWindow === w && !R.loading) saveY(); }, 600); }, { passive: true });
  doc.addEventListener('click', e => {
    if (e.defaultPrevented || e.button) return;
    const a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
    const raw = a.getAttribute('href');
    if (/^(mailto|tel|javascript):/i.test(raw)) return;
    if (/^https?:/i.test(raw)) return;                 // 外部リンクは新しいタブで
    e.preventDefault();
    if (raw[0] === '#') { const id = decodeURIComponent(raw.slice(1)); const el = doc.getElementById(id) || doc.getElementsByName(id)[0]; try { w.location.replace(w.location.href.split('#')[0] + '#' + encodeURIComponent(id)); } catch (er) { if (el) el.scrollIntoView({ block: 'start' }); } R.cur.hash = id; return; }
    const r = resolveRef(raw, R.cur.path);
    if (r && r.path) go(r.path, r.hash, true);
  });
  if (w.navigation && w.navigation.addEventListener) {           // Android Chrome: スクリプトによるページ移動も受け止める
    const dir = location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
    w.navigation.addEventListener('navigate', ev => {
      const u = ev.destination.url;
      if (/^about:/.test(u) || !ev.cancelable || ev.hashChange) return;
      if (u.startsWith(dir)) { ev.preventDefault(); const r = resolveRef(u.slice(dir.length), R.cur.path); if (r && r.path) go(r.path, r.hash, true); }
    });
  }
}
frame.addEventListener('load', hook);
$('rBack').onclick = () => doBack(false);
$('rShelf').onclick = () => closeBook(false);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveY(); });
function setStar() { const on = !!(R.book && R.cur && favOf(R.book.id, R.cur.path)); $('rStar').classList.toggle('on', on); $('rStar').setAttribute('aria-label', on ? 'お気に入りから外す' : 'このページをお気に入りに登録'); }
$('rStar').onclick = async () => {
  if (!R.book || !R.cur) return;
  const f = favOf(R.book.id, R.cur.path);
  if (f) { await delFav(f.id); flash('お気に入りから外しました'); }
  else {
    let y = 0, t = ''; try { y = Math.round(frame.contentWindow.scrollY); t = frame.contentDocument.title; } catch (e) {}
    await addFav({ book: R.book.id, path: R.cur.path, title: t || $('rTitle').textContent || R.cur.path, y });
    flash('このページをお気に入りに登録しました');
  }
  setStar();
};
$('rHome').onclick = async () => { const m = await R.zim.main(); if (m) go(m.path, '', true); };
$('rFind').onclick = () => openFind('');
async function openFind(q0) {
  const hasSearch = await R.zim.get(R.zim.contentNs + '/search').catch(() => null);
  sheet(`<h2>タイトルで探す</h2><input class="field" id="tq" type="search" placeholder="ページ名のはじめの文字" autocomplete="off">
    ${hasSearch && /html/.test(hasSearch.mime) ? `<button class="opt" data-v="${esc('p:' + hasSearch.path)}">${ico('text')}この本の「本文検索」ページを開く</button>` : ''}
    <ul class="res" id="tr">${bookFavs()}</ul>`, s => {
    const i = s.querySelector('#tq'); let tm = 0, tok = 0;
    i.oninput = () => { clearTimeout(tm); tm = setTimeout(async () => {
      const q = i.value.trim(), my = ++tok; if (!q) { s.querySelector('#tr').innerHTML = bookFavs(); return; }
      const r = await R.zim.titleSearch(q, 30).catch(() => []);
      if (my !== tok) return;
      s.querySelector('#tr').innerHTML = r.length ? r.map(x => `<li><button class="opt" data-v="${esc('p:' + x.path)}">${esc(x.title)}</button></li>`).join('') : '<li><p>見つかりませんでした。</p></li>';
    }, 220); };
    if (q0) { i.value = q0; i.oninput(); } else setTimeout(() => i.focus(), 60);
  }).then(v => {
    const q = (($('sheet').querySelector('#tq') || {}).value || '').trim();
    if (v && v.startsWith('p:')) { R.nextFind = q ? q : (v.slice(2) === (hasSearch && hasSearch.path) ? null : ''); go(v.slice(2), '', true); }
    if (v && v.startsWith('f:')) { const f = S.favs.find(x => x.id === v.slice(2)); if (f) go(f.path, '', true, f.y || 0); }
    if (v && v.startsWith('h:')) { const h = S.hist.find(x => x.id === v.slice(2)); if (h) go(h.path, '', true, h.y || 0); }
  });
}
function bookFavs() {
  const fv = S.favs.filter(f => R.book && f.book === R.book.id && f.path).sort((a, b) => b.added - a.added);
  const hv = S.hist.filter(h => R.book && h.book === R.book.id && !(R.cur && h.path === R.cur.path)).sort((a, b) => b.at - a.at).slice(0, 8);
  return (fv.length ? `<li><p>この本のお気に入り</p></li>` + fv.map(f => `<li><button class="opt" data-v="${esc('f:' + f.id)}">${ico('star')}${esc(f.title)}</button></li>`).join('') : '')
    + (hv.length ? `<li><p>この本で最近見たページ</p></li>` + hv.map(h => `<li><button class="opt" data-v="${esc('h:' + h.id)}">${ico('clock')}${esc(h.title)}</button></li>`).join('') : '');
}

/* ---------- 文字の書体（UDフォント） ---------- */
const FONTS = {
  '': { name: '本の指定どおり', note: '本やページが決めている書体で表示します' },
  udmin: { name: 'UD明朝（BIZ UD明朝）', note: '読み間違えにくい明朝体。小説や読み物に', reg: 'BIZUDMincho-Regular', bold: 'BIZUDMincho-Bold', fb: 'serif' },
  udgo: { name: 'UDゴシック（BIZ UDゴシック）', note: '形がはっきりしたゴシック体。小さい文字や辞書に', reg: 'BIZUDGothic-Regular', bold: 'BIZUDGothic-Bold', fb: 'sans-serif' }
};
let fontKey = ''; try { fontKey = localStorage.getItem('shoko-font') || ''; } catch (e) {}
if (!FONTS[fontKey]) fontKey = '';
const fontURL = n => new URL('fonts/' + n + '.woff2', location.href).href;
function fontCSS() {
  const f = FONTS[fontKey]; if (!f || !f.reg) return '';
  return `@font-face{font-family:"ZS UD";src:url("${fontURL(f.reg)}") format("woff2");font-weight:100 500;font-display:swap}
@font-face{font-family:"ZS UD";src:url("${fontURL(f.bold)}") format("woff2");font-weight:600 900;font-display:swap}
body,body *:not(pre):not(code):not(kbd):not(samp):not(tt){font-family:"ZS UD",${f.fb}!important}`;
}
function warmFont() { const f = FONTS[fontKey]; if (f && f.reg) fetch(fontURL(f.reg)).catch(() => {}); }
$('rFont').onclick = async () => {
  const v = await sheet(`<h2>文字の書体</h2><p>本文の書体を切り替えます。すべての本に使われます。</p>` +
    Object.entries(FONTS).map(([k, f]) => `<button class="opt fopt${k === fontKey ? ' cur' : ''}" data-v="ft:${k}"><b>${esc(f.name)}</b><small>${esc(f.note)}</small></button>`).join('') +
    `<p>UDフォントは、初めて使うときに2〜4MBを読み込みます。そのあとはオフラインでも使えます。</p>`);
  if (!v || !v.startsWith('ft:')) return;
  fontKey = v.slice(3); try { localStorage.setItem('shoko-font', fontKey); } catch (e) {}
  warmFont();
  if (R.cur) { let y = 0; try { y = frame.contentWindow.scrollY; } catch (e) {} go(R.cur.path, '', false, y); }
  flash(FONTS[fontKey].name + 'にしました');
};

/* ---------- 起動 ---------- */
warmFont();
try { if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {}
(async () => {
  db = await openDB();
  if (db) { try { await dbAll('books'); } catch (e) { db = null; } }
  await load(); showUsage();
})();
}
