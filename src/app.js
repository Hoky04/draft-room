(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(c)); }
  return e;
}

const CFG = window.DRAFT_CONFIG || {};
const ONLINE = CFG.backend === 'local' || (CFG.backend === 'supabase' && !!CFG.url && !!CFG.key);

const ROLES = ['top', 'jng', 'mid', 'bot', 'sup'];
const ROLE_FR = { top: 'Top', jng: 'Jungle', mid: 'Mid', bot: 'Bot', sup: 'Support' };
const ROLE_SVG = {
  top: '<path d="M5 19V5h14"/>',
  jng: '<path d="M7 5c0 6 2 10 5 14M12 4v15M17 5c0 6-2 10-5 14"/>',
  mid: '<path d="M5 19L19 5"/>',
  bot: '<path d="M19 5v14H5"/>',
  sup: '<path d="M12 20V8M12 8c-3-4-6-4-8-3 1 4 4 6 8 7M12 8c3-4 6-4 8-3-1 4-4 6-8 7"/>'
};
const roleIcon = r => h('span', { html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ROLE_SVG[r]}</svg>`, style: 'display:contents' });
const MARK = '<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 27V5h8l3 7 3-7h8v22h-7V15l-4 8-4-8v12z"/></svg>';

/* ordre officiel : 6 bans, 6 picks, 4 bans, 4 picks */
const STEPS = [
  ['ban','blue'],['ban','red'],['ban','blue'],['ban','red'],['ban','blue'],['ban','red'],
  ['pick','blue'],['pick','red'],['pick','red'],['pick','blue'],['pick','blue'],['pick','red'],
  ['ban','red'],['ban','blue'],['ban','red'],['ban','blue'],
  ['pick','red'],['pick','blue'],['pick','blue'],['pick','red']
];
const SIDES = ['blue', 'red'];
const other = k => k === 'A' ? 'B' : 'A';
const sideName = k => k === 'blue' ? 'bleu' : 'rouge';
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
const clone = o => JSON.parse(JSON.stringify(o));
const uid = (n = 10) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join(''); };
const tok = slot => { const a = new Uint8Array(16); crypto.getRandomValues(a); return slot + Array.from(a, b => b.toString(16).padStart(2, '0')).join(''); };

let CH = [], BY = {}, VERSION = '';

/* =====================================================================
   Modèle de série et règles (pures). Tout changement passe par reduce().
   ===================================================================== */
const mkGame = () => ({ blue: null, phase: 'lobby', ready: { A: false, B: false }, log: [], t0: 0,
  perm: { blue: [0, 1, 2, 3, 4], red: [0, 1, 2, 3, 4] }, sr: { blue: false, red: false }, win: null, chooser: null });
const mkTeam = n => ({ name: n, players: ['', '', '', '', ''], joined: false });
function newState(o) {
  return { v: 2, solo: !!o.solo, title: clean(o.title, 60), mode: o.mode, bo: o.bo, fearless: !!o.fearless, timer: o.timer, swap: o.timer ? 30 : 0,
    teams: { A: mkTeam('Équipe A'), B: mkTeam('Équipe B') }, games: [mkGame()], over: false, created: Date.now(), updated: Date.now() };
}
const lastG = s => s.games[s.games.length - 1];
const slotOf = (g, side) => g.blue == null ? null : (side === 'blue' ? g.blue : other(g.blue));
const sideOf = (g, slot) => g.blue === slot ? 'blue' : 'red';
function score(s) { let a = 0, b = 0; s.games.forEach(g => { if (g.win === 'A') a++; if (g.win === 'B') b++; }); return [a, b]; }

function derive(g) {
  const bans = { blue: [], red: [] }, order = { blue: [], red: [] };
  g.log.forEach((a, i) => { const [t, sd] = STEPS[i]; (t === 'ban' ? bans[sd] : order[sd]).push(a.c); });
  const seats = { blue: Array(5).fill(null), red: Array(5).fill(null) };
  const usePerm = g.phase === 'swap' || g.phase === 'done';
  SIDES.forEach(sd => { for (let i = 0; i < 5; i++) seats[sd][i] = (usePerm ? order[sd][g.perm[sd][i]] : order[sd][i]) || null; });
  return { bans, order, seats };
}
const usedIn = g => new Set(g.log.map(a => a.c).filter(Boolean));
function lockedFor(s, gi) {
  const set = new Set(); if (!s.fearless) return set;
  for (let i = 0; i < gi; i++) { const d = derive(s.games[i]); SIDES.forEach(k => d.order[k].forEach(c => c && set.add(c))); }
  return set;
}
function doStep(s, g, c, now) {
  const i = g.log.length; if (i >= STEPS.length) return { err: 'fin' };
  if (STEPS[i][0] === 'pick') { if (!c || !BY[c]) return { err: 'champion' }; }
  else if (c !== '' && !BY[c]) return { err: 'champion' };
  if (c && (usedIn(g).has(c) || lockedFor(s, s.games.indexOf(g)).has(c))) return { err: 'indisponible' };
  g.log.push({ c });
  g.t0 = g.t0 ? now : 0;
  if (g.log.length === STEPS.length) { g.phase = 'swap'; g.t0 = g.t0 ? now : 0; }
  return null;
}
function afterResult(s) {
  const [x, y] = score(s), need = Math.ceil(s.bo / 2);
  s.over = x >= need || y >= need;
  const g = lastG(s);
  if (!s.over && g.phase === 'done' && g.win && s.games.length < s.bo) {
    const n = mkGame();
    if (s.solo) { n.blue = other(g.blue); n.phase = 'ready'; } else { n.phase = 'side'; n.chooser = other(g.win); }
    s.games.push(n);
  }
}
/* retourne {state} ou {err} */
function reduce(s0, a, ctx) {
  const s = clone(s0), g = lastG(s), can = sl => ctx.slots.includes(sl), now = ctx.now;
  s.updated = now;
  switch (a.t) {
    case 'join': {
      if (!can(a.slot)) return { err: 'droit' };
      const tm = s.teams[a.slot];
      tm.name = clean(a.name, 24) || 'Équipe ' + a.slot;
      tm.players = ROLES.map((_, i) => clean((a.players || [])[i], 20));
      tm.joined = true;
      const g0 = s.games[0];
      if (g0.blue == null) {
        if (a.side === 'blue') g0.blue = a.slot; else if (a.side === 'red') g0.blue = other(a.slot); else return { err: 'side' };
      }
      if (s.teams.A.joined && s.teams.B.joined && g0.phase === 'lobby') g0.phase = 'ready';
      return { state: s };
    }
    case 'ready': {
      if (g.phase !== 'ready' || !ctx.slots.length) return { err: 'phase' };
      if (s.solo) { g.ready = { A: true, B: true }; } else { if (!can(a.slot)) return { err: 'droit' }; g.ready[a.slot] = true; }
      if (g.ready.A && g.ready.B) { g.phase = 'draft'; g.t0 = s.solo ? 0 : now; }
      return { state: s };
    }
    case 'step': {
      if (g.phase !== 'draft') return { err: 'phase' };
      const st = STEPS[g.log.length]; if (!st || st[1] !== a.side) return { err: 'tour' };
      if (!can(slotOf(g, a.side))) return { err: 'droit' };
      const e = doStep(s, g, a.c, now); if (e) return e;
      return { state: s };
    }
    case 'expire': {
      if (!ctx.slots.length) return { err: 'droit' };
      if (g.phase === 'draft') {
        if (!s.timer || !g.t0 || now - g.t0 < s.timer * 1000 - 800) return { err: 'trop tot' };
        const e = doStep(s, g, a.c, now); if (e) return e;
        return { state: s };
      }
      if (g.phase === 'swap') {
        if (!s.swap || !g.t0 || now - g.t0 < s.swap * 1000 - 800) return { err: 'trop tot' };
        g.phase = 'done'; return { state: s };
      }
      return { err: 'phase' };
    }
    case 'run': { if (!s.solo || g.phase === 'done' || g.phase === 'ready') return { err: 'phase' }; g.t0 = g.t0 ? 0 : now; return { state: s }; }
    case 'swap': {
      if (g.phase !== 'swap' || !can(slotOf(g, a.side))) return { err: 'droit' };
      const p = g.perm[a.side]; if (!(a.i >= 0 && a.i < 5 && a.j >= 0 && a.j < 5 && a.i !== a.j)) return { err: 'index' };
      [p[a.i], p[a.j]] = [p[a.j], p[a.i]]; g.sr[a.side] = false;
      return { state: s };
    }
    case 'sready': {
      if (g.phase !== 'swap' || !can(slotOf(g, a.side))) return { err: 'droit' };
      g.sr[a.side] = true;
      if (g.sr.blue && g.sr.red) g.phase = 'done';
      return { state: s };
    }
    case 'win': {
      if (!ctx.slots.length) return { err: 'droit' };
      const gg = s.games[a.gi]; if (!gg || gg.phase !== 'done') return { err: 'phase' };
      for (let k = a.gi + 1; k < s.games.length; k++) if (s.games[k].log.length) return { err: 'verrou' };
      gg.win = gg.win === a.w ? null : a.w;
      s.games.length = a.gi + 1;
      afterResult(s);
      return { state: s };
    }
    case 'side': {
      if (g.phase !== 'side' || !can(g.chooser) || a.slot !== g.chooser) return { err: 'droit' };
      g.blue = a.side === 'blue' ? a.slot : other(a.slot); g.phase = 'ready'; g.ready = { A: false, B: false };
      return { state: s };
    }
    case 'edit': {
      const gi = a.gi != null ? a.gi : s.games.length - 1, gg = s.games[gi];
      if (!gg || !['draft', 'swap', 'done'].includes(gg.phase)) return { err: 'phase' };
      if (gi !== s.games.length - 1 && !ctx.boss) return { err: 'droit' };
      if (!can(slotOf(gg, a.side))) return { err: 'droit' };
      let n = -1, li = -1;
      for (let i = 0; i < gg.log.length; i++) { const [t, sd] = STEPS[i]; if (sd === a.side && t === a.kind) { n++; if (n === a.idx) { li = i; break; } } }
      if (li < 0) return { err: 'index' };
      const c = a.c || '';
      if (a.kind === 'pick' && !c) return { err: 'champion' };
      if (c && !BY[c]) return { err: 'champion' };
      if (c && (gg.log[li].c === c || gg.log.some((x, i) => i !== li && x.c === c) || lockedFor(s, gi).has(c))) return { err: 'indisponible' };
      gg.log[li].c = c;
      return { state: s };
    }
    case 'undo': {
      if (!(s.solo || ctx.boss) || !g.log.length || !['draft', 'swap', 'done'].includes(g.phase) || g.win) return { err: 'phase' };
      g.log.pop(); g.phase = 'draft'; g.t0 = g.t0 ? now : 0; g.sr = { blue: false, red: false }; g.perm = { blue: [0, 1, 2, 3, 4], red: [0, 1, 2, 3, 4] };
      return { state: s };
    }
    case 'restart': {
      if (!(s.solo || ctx.boss)) return { err: 'droit' };
      const n = mkGame(); n.blue = g.blue; n.phase = 'ready'; s.games[s.games.length - 1] = n; s.over = false;
      if (!s.solo) { n.ready = { A: true, B: true }; n.phase = 'draft'; n.t0 = s.timer ? now : 0; }
      return { state: s };
    }
  }
  return { err: 'action' };
}

/* =====================================================================
   Serveurs : local (tests, deux onglets) ou Supabase (en ligne)
   ===================================================================== */
const LocalBK = {
  async create(id, state, ta, tb) { localStorage.setItem('dr.srv.' + id, JSON.stringify({ state, rev: 0, ta, tb })); return { ok: true }; },
  async get(id) { const r = localStorage.getItem('dr.srv.' + id); if (!r) return null; const o = JSON.parse(r); return { state: o.state, rev: o.rev }; },
  async act(id, t, rev, state) {
    const r = localStorage.getItem('dr.srv.' + id); if (!r) return { ok: false, denied: true };
    const o = JSON.parse(r); if (t !== o.ta && t !== o.tb) return { ok: false, denied: true };
    if (o.rev !== rev) return { ok: false, conflict: true, rev: o.rev, state: o.state };
    o.state = state; o.rev++; localStorage.setItem('dr.srv.' + id, JSON.stringify(o)); return { ok: true, rev: o.rev };
  },
  sub(id, cb) { const f = e => { if (e.key === 'dr.srv.' + id && e.newValue) { const o = JSON.parse(e.newValue); cb({ state: o.state, rev: o.rev }); } }; addEventListener('storage', f); return () => removeEventListener('storage', f); },
  async now() { return Date.now(); }
};
let sbClient = null;
async function sbInit() {
  if (sbClient) return sbClient;
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
  sbClient = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: false } });
  return sbClient;
}
const SupaBK = {
  async create(id, state, ta, tb) { const c = await sbInit(); const { data, error } = await c.rpc('dr_create_series', { p_id: id, p_state: state, p_ta: ta, p_tb: tb }); if (error) throw error; return data; },
  async get(id) { const c = await sbInit(); const { data, error } = await c.from('dr_series').select('state,rev').eq('id', id).maybeSingle(); if (error) throw error; return data; },
  async act(id, t, rev, state) { const c = await sbInit(); const { data, error } = await c.rpc('dr_act', { p_id: id, p_token: t, p_rev: rev, p_state: state }); if (error) throw error; return data; },
  sub(id, cb) {
    let ch = null;
    sbInit().then(c => { ch = c.channel('s-' + id).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'dr_series', filter: 'id=eq.' + id }, p => cb({ state: p.new.state, rev: p.new.rev })).subscribe(); }).catch(() => {});
    const t = setInterval(async () => { try { const r = await SupaBK.get(id); if (r) cb(r); } catch (e) {} }, 3000);
    return () => { clearInterval(t); if (ch && sbClient) sbClient.removeChannel(ch); };
  },
  async now() { const c = await sbInit(); const { data } = await c.rpc('dr_server_now'); return Number(data); }
};
const BK = CFG.backend === 'local' ? LocalBK : SupaBK;

/* =====================================================================
   Stockage local et état courant
   ===================================================================== */
const KEY = 'draftroom.v2';
let DB = { mine: [], cur: null, seeded: false };
function loadDB() { try { const r = localStorage.getItem(KEY); if (r) DB = Object.assign(DB, JSON.parse(r)); } catch (e) {} }
function saveDB() { try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) {} }

let ST = null, REV = 0, ENT = null, unsub = null, OFFSET = 0, busy = false, loadErr = '';
const nowMs = () => Date.now() + OFFSET;
const mySlots = () => !ENT ? [] : ENT.slot === 'both' ? ['A', 'B'] : (ENT.slot === 'A' || ENT.slot === 'B') ? [ENT.slot] : [];
const isBoss = () => !!ENT && (ENT.mode === 'solo' || ENT.slot === 'A' || ENT.slot === 'both');
const ctrlSlots = () => isBoss() ? ['A', 'B'] : mySlots();
const ctx = () => ({ now: nowMs(), slots: ctrlSlots(), boss: isBoss() });
const mkToken = sl => sl === 'B' ? ENT.tokB : ENT.tokA;

const ui = { view: 'home', sel: null, swapSel: null, hide: false, role: null, q: '', menu: false, setup: false, del: null, filter: 'all', vg: null, expKey: '', edit: null };
let tiles = [], gridEl = null, searchEl = null;

function afterState() {
  if (ENT) { ENT.cache = ST; saveDB(); }
  if (ST && ui.edit && !canEditAt(ui.edit.gi, ui.edit.side)) ui.edit = null;
  if (ui.sel && (!ST || unavailable(ui.sel) || !canSelect())) ui.sel = null;
  ui.swapSel = null;
}
function setState(st, rev) { ST = st; if (rev != null) REV = rev; afterState(); }

async function dispatch(a) {
  if (!ST || !ENT || busy) return;
  busy = true;
  try {
    for (let k = 0; k < 4; k++) {
      const r = reduce(ST, a, ctx());
      if (r.err) { if (k > 0) render(); return r; }
      if (ENT.mode === 'solo') { setState(r.state); render(); return { ok: true }; }
      const prev = ST, prevRev = REV;
      setState(r.state); render();
      let res;
      try { res = await BK.act(ENT.id, mkToken(a.slot && (a.t === 'join' || a.t === 'ready' || a.t === 'side') && mkToken(a.slot) ? a.slot : mySlots()[0]), prevRev, r.state); }
      catch (e) { setState(prev, prevRev); loadErr = 'Connexion au serveur impossible. Réessaie.'; render(); return { err: 'reseau' }; }
      if (res && res.ok) { REV = res.rev; return { ok: true }; }
      if (res && res.conflict) { setState(res.state, res.rev); continue; }
      setState(prev, prevRev); render(); return { err: 'refus' };
    }
  } finally { busy = false; }
}
function onRemote(r) { if (!ST || !r || r.rev <= REV) return; setState(r.state, r.rev); render(); }

async function openEntry(ent) {
  if (unsub) { unsub(); unsub = null; }
  ENT = ent; ui.vg = null; ui.sel = null; ui.swapSel = null; loadErr = '';
  if (ent.mode === 'solo') { ST = ent.cache; REV = 0; ui.view = 'draft'; DB.cur = ent.id; saveDB(); render(); return; }
  ui.view = 'draft'; ST = null; DB.cur = ent.id; render();
  try {
    const t0 = Date.now(); const sn = await BK.now(); const t1 = Date.now(); OFFSET = sn - (t0 + t1) / 2;
    const r = await BK.get(ent.id);
    if (!r) { loadErr = 'Série introuvable. Le lien est peut-être faux ou périmé.'; render(); return; }
    ST = r.state; REV = r.rev; ent.cache = ST; saveDB();
    unsub = BK.sub(ent.id, onRemote);
  } catch (e) { loadErr = 'Connexion au serveur impossible.'; }
  render();
}

/* ---------- aides de lecture ---------- */
const lastIdx = () => ST.games.length - 1;
const viewIdx = () => (ui.vg != null && ui.vg < ST.games.length) ? ui.vg : lastIdx();
const isLive = () => viewIdx() === lastIdx();
function ctl(g, side) { return isLive() && g.blue != null && ctrlSlots().includes(slotOf(g, side)); }
function canEditAt(gi, side) { const g = ST.games[gi]; if (!g || g.blue == null || !['draft', 'swap', 'done'].includes(g.phase)) return false; return gi === lastIdx() ? ctrlSlots().includes(slotOf(g, side)) : isBoss(); }
function curStep() { const g = lastG(ST); return g.phase === 'draft' && g.log.length < STEPS.length ? STEPS[g.log.length] : null; }
function canSelect() { return !!ST && (myTurn() || !!ui.edit); }
function myTurn() { if (!ST) return false; const st = curStep(); return !!st && isLive() && ctl(lastG(ST), st[1]); }
function unavailable(id) { const gi = viewIdx(), g = ST.games[gi]; return usedIn(g).has(id) || lockedFor(ST, gi).has(id); }
function remaining(g) {
  if (g.phase === 'draft' && ST.timer) return g.t0 ? ST.timer - (nowMs() - g.t0) / 1000 : ST.timer;
  if (g.phase === 'swap' && ST.swap) return g.t0 ? ST.swap - (nowMs() - g.t0) / 1000 : ST.swap;
  return null;
}
const total = g => g.phase === 'swap' ? ST.swap : ST.timer;
const baseUrl = () => location.href.split('#')[0];

/* ---------- actions d'interface ---------- */
function select(id) { if (!canSelect() || unavailable(id)) return; ui.sel = ui.sel === id ? null : id; render(); }
function lockSel(skip) {
  if (ui.edit) {
    const e = ui.edit; if (e.kind === 'pick' && !ui.sel) return;
    const c = ui.sel || ''; ui.edit = null; ui.sel = null; dispatch({ t: 'edit', gi: e.gi, side: e.side, kind: e.kind, idx: e.idx, c }); return;
  }
  const st = curStep(); if (!st || !myTurn()) return;
  const c = skip ? '' : (ui.sel || ''); if (st[0] === 'pick' && !c) return;
  ui.sel = null; dispatch({ t: 'step', side: st[1], c });
}
function swapClick(side, i) {
  const g = lastG(ST); if (g.phase !== 'swap' || !ctl(g, side)) return;
  if (!ui.swapSel || ui.swapSel.side !== side) { ui.swapSel = { side, i }; render(); return; }
  if (ui.swapSel.i === i) { ui.swapSel = null; render(); return; }
  const j = ui.swapSel.i; ui.swapSel = null; dispatch({ t: 'swap', side, i, j });
}

/* ---------- chrono ---------- */
setInterval(() => {
  if (ui.view !== 'draft' || !ST || ui.setup) return;
  const g = lastG(ST), rem = remaining(g);
  const n = $('.clock .num'), b = $('.bar i');
  if (rem == null) { if (b) b.style.width = '0%'; return; }
  if (n) { n.textContent = Math.max(0, Math.ceil(rem)); n.classList.toggle('low', rem <= 5); }
  if (b) b.style.width = Math.max(0, Math.min(1, rem / total(g))) * 100 + '%';
  if (rem > 0 || !g.t0 || busy || !mySlots().length) return;
  const key = REV + ':' + g.log.length + ':' + g.phase;
  if (g.phase === 'draft') {
    const st = STEPS[g.log.length], mine = ctl(g, st[1]);
    if (!mine && rem > -2.5) return;
    if (ui.expKey === key + (mine ? 'm' : 'o')) return;
    ui.expKey = key + (mine ? 'm' : 'o');
    let c = '';
    if (mine && ui.sel && !unavailable(ui.sel)) c = ui.sel;
    else if (st[0] === 'pick') { const free = CH.filter(x => !unavailable(x.id)); c = free[Math.floor(Math.random() * free.length)].id; }
    ui.sel = null;
    dispatch({ t: 'expire', c });
  } else if (g.phase === 'swap') {
    if (ui.expKey === key) return; ui.expKey = key;
    dispatch({ t: 'expire' });
  }
}, 250);

/* =====================================================================
   Rendu
   ===================================================================== */
function render() {
  const app = $('#app');
  const keep = ui.view === 'draft' && document.activeElement === searchEl;
  app.replaceChildren();
  app.append(h('div', { class: 'bg' }, h('i'), h('i'), h('i'), h('i')));
  if (ui.view === 'draft' && ENT) app.append(renderSeries()); else { ui.view = 'home'; app.append(renderHome()); }
  if (ui.menu && ui.view === 'draft' && ST) app.append(renderMenu());
  if (ui.setup) app.append(renderSetup());
  if (keep && searchEl) searchEl.focus();
}

function teamName(slot) { return ST.teams[slot].name; }
function emblem(name, small) {
  const ini = (name || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  return h('div', { class: 'emb gen' + (small ? ' sm' : '') }, small ? '' : ini);
}

function renderSeries() {
  if (loadErr && !ST) return h('div', { class: 'home' }, h('div', { class: 'empty' }, loadErr), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { ui.view = 'home'; render(); } }, 'Retour à l\'historique')));
  if (!ST) return h('div', { class: 'home' }, h('div', { class: 'empty' }, 'Chargement de la série…'));
  const slot = mySlots()[0];
  if (ENT.mode === 'online' && (ENT.slot === 'A' || ENT.slot === 'B') && !ST.teams[ENT.slot].joined) return renderJoin();
  return renderDraft();
}

/* ----- arrivée sur le lien : nom de l'équipe et side ----- */
function renderJoin() {
  const slot = ENT.slot, g0 = ST.games[0];
  let side = g0.blue != null ? sideOf(g0, slot) : null;
  const forced = g0.blue != null;
  const nm = h('input', { class: 'inp', id: 'j-name', placeholder: 'Nom de ton équipe', maxlength: 24, autocomplete: 'off' });
  const pls = ROLES.map((r, i) => h('div', { class: 'pl' }, roleIcon(r), h('input', { class: 'inp', id: 'j-p' + i, placeholder: ROLE_FR[r] + ' (facultatif)', maxlength: 20, 'aria-label': 'Joueur ' + ROLE_FR[r] })));
  const err = h('div', { class: 'hint', style: 'color:#ff9aa3', role: 'alert' });
  const sc = h('div', { class: 'sidech' });
  const drawSide = () => sc.replaceChildren(...SIDES.map(k => h('button', { type: 'button', class: `btn ${k}${side === k ? ' on' : ''}`, disabled: forced && side !== k, onclick: () => { if (!forced) { side = k; drawSide(); } } }, 'Côté ' + sideName(k))));
  drawSide();
  const other_ = ST.teams[other(slot)];
  return h('div', { class: 'modal' },
    h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault(); if (!side) { err.textContent = 'Choisis ton côté.'; return; }
      const r = await dispatch({ t: 'join', slot, name: nm.value, players: pls.map(p => $('input', p).value), side });
      if (r && r.err) err.textContent = 'Impossible de rejoindre : ' + r.err + '.';
    } },
      h('h2', null, ST.title || 'Série'),
      h('div', { class: 'sm' }, `${ST.mode === 'officiel' ? 'Match officiel' : 'Scrim'}, BO${ST.bo}${ST.fearless ? ', fearless' : ''}${ST.timer ? ', ' + ST.timer + ' s par action' : ''}`),
      other_.joined ? h('div', { class: 'sm' }, `${other_.name} est déjà là.`) : null,
      h('div', { class: 'fld' }, h('label', { for: 'j-name' }, 'Nom de l\'équipe'), nm),
      h('div', { class: 'fld' }, h('span', { class: 'lab' }, forced ? 'Ton côté (imposé)' : 'Ton côté pour la game 1'), sc),
      h('div', { class: 'fld' }, h('span', { class: 'lab' }, 'Joueurs'), pls),
      err,
      h('div', { class: 'row', style: 'justify-content:flex-end' },
        h('button', { type: 'button', class: 'btn', onclick: () => { ui.view = 'home'; if (unsub) { unsub(); unsub = null; } render(); } }, 'Plus tard'),
        h('button', { type: 'submit', class: 'btn primary big' }, 'Rejoindre la draft'))));
}

/* ----- écran de draft ----- */
function renderDraft() {
  const s = ST, vi = viewIdx(), g = s.games[vi], live = isLive(), d = derive(g), st = live ? curStep() : null;
  const locked = lockedFor(s, vi);
  const bSlot = g.blue == null ? 'A' : g.blue, rSlot = other(bSlot);
  const bt = s.teams[bSlot], rt = s.teams[rSlot];
  const ovPhase = live && (g.phase === 'lobby' || g.phase === 'side' || g.phase === 'ready');
  const hide = ui.hide || ovPhase;

  const gb = h('div', { class: 'gb' }, s.games.map((_, i) => h('button', { class: i === vi ? 'on' : '', onclick: () => { ui.vg = i === lastIdx() ? null : i; ui.sel = null; render(); } }, 'G' + (i + 1))));
  const phaseChip = !live ? 'Game terminée' : ({ lobby: 'En attente', side: 'Choix du côté', ready: 'Prêts ?', draft: `Étape ${Math.min(g.log.length + 1, STEPS.length)}/${STEPS.length}`, swap: 'Échange des champions', done: s.over ? 'Série terminée' : 'Draft terminée' })[g.phase];
  const chipFmt = `${s.mode === 'officiel' ? 'Officiel' : 'Scrim'}${s.fearless ? ' · fearless' : ''} · BO${s.bo}`;
  const me = ENT.slot === 'A' || ENT.slot === 'B' ? teamName(ENT.slot) : (ENT.slot === 'spec' ? 'Spectateur' : null);

  const top = h('div', { class: 'top' + (hide ? ' min' : '') },
    h('div', { class: 'hd' },
      h('div', { class: 'brand', html: MARK + '<b>DRAFT ROOM</b>' }), gb,
      h('div', { class: 'acts' },
        ovPhase ? null : h('button', { class: 'btn', onclick: () => { ui.hide = !ui.hide; render(); } }, ui.hide ? 'Afficher les champions' : 'Masquer les champions'),
        me ? h('span', { class: 'chip me' }, me) : null,
        h('span', { class: 'chip' }, phaseChip),
        h('span', { class: 'chip' }, chipFmt),
        h('button', { class: 'btn', onclick: () => { ui.menu = true; render(); } }, 'Série'))));
  if (!hide) {
    top.append(h('div', { class: 'filters' }, searchEl,
      h('div', { class: 'roles' }, ROLES.map(r => h('button', { class: 'rb' + (ui.role === r ? ' on' : ''), title: ROLE_FR[r], 'aria-label': ROLE_FR[r], onclick: () => { ui.role = ui.role === r ? null : r; render(); } }, roleIcon(r))))));
    top.append(gridEl);
    updateGrid(locked, g);
  }

  const side = (k, t) => h('div', { class: 'side ' + k }, emblem(t.name), h('div', { class: 'nm' }, t.name));
  const spacer = h('div', { class: 'spacer' }, ovPhase ? renderOverlay(g) : null);

  /* bans : écart entre le 2e et le 3e à gauche, entre le 3e et le 4e à droite */
  const banSlot = (k, i) => {
    const id = d.bans[k][i];
    const isNext = st && st[0] === 'ban' && st[1] === k && d.bans[k].length === i;
    const editing = ui.edit && ui.edit.gi === vi && ui.edit.kind === 'ban' && ui.edit.side === k && ui.edit.idx === i;
    const played = i < d.bans[k].length;
    const canEdit = played && canEditAt(vi, k);
    const isAct = isNext || editing;
    const cls = 'ban ' + k + (isAct ? ' act' : '') + (id && !(editing && ui.sel) ? ' f' : '') + (canEdit ? ' can' : '');
    const ev = canEdit ? { role: 'button', tabindex: '0', title: id ? 'Modifier ce ban (' + BY[id].name + ')' : 'Ajouter un ban à la place du passage', onclick: () => { ui.edit = editing ? null : { gi: vi, side: k, kind: 'ban', idx: i }; ui.sel = null; render(); } } : { title: id ? BY[id].name : null };
    if (isAct && ui.sel && canSelect()) return h('div', Object.assign({ class: cls + ' ghost' }, ev), h('img', { src: BY[ui.sel].icon, alt: '' }));
    if (id) return h('div', Object.assign({ class: cls }, ev), h('img', { src: BY[id].icon, alt: BY[id].name }));
    return h('div', Object.assign({ class: cls }, ev));
  };
  const bansBox = k => { const b = h('div', { class: 'bans ' + k }); for (let i = 0; i < 5; i++) { if ((k === 'blue' && i === 2) || (k === 'red' && i === 3)) b.append(h('span', { class: 'gap' })); b.append(banSlot(k, i)); } return b; };
  const stText = !live ? 'Game terminée' : ({
    lobby: 'En attente de l\'adversaire', side: g.chooser ? `${teamName(g.chooser)} choisit son côté` : '', ready: 'En attente des équipes',
    draft: st ? `${s.teams[slotOf(g, st[1])].name} ${st[0] === 'ban' ? 'ban' : 'pick'}…` : '',
    swap: 'Remise en ordre des champions', done: s.over ? 'Série terminée' : 'Draft terminée' })[g.phase];
  const statusEl = h('div', { class: 'status' },
    h('span', { class: 'tn blue' }, emblem(bt.name, true), bt.name),
    h('span', { class: 'st' }, stText),
    h('span', { class: 'tn red' }, rt.name, emblem(rt.name, true)));
  const bansRow = h('div', { class: 'bansrow' }, bansBox('blue'), statusEl, bansBox('red'));

  const rem = live ? remaining(g) : null;
  const bar = h('div', { class: 'bar' }, h('i', { style: `width:${rem != null ? Math.max(0, Math.min(1, rem / total(g))) * 100 : 0}%` }));

  /* picks */
  const pickCard = (k, i) => {
    const t = s.teams[slotOf(g, k) || (k === 'blue' ? 'A' : 'B')], id = d.seats[k][i];
    const nextIdx = d.order[k].length;
    const isAct = st && st[0] === 'pick' && st[1] === k && nextIdx === i;
    const swapMode = live && g.phase === 'swap' && ctl(g, k);
    const picked = swapMode && ui.swapSel && ui.swapSel.side === k && ui.swapSel.i === i;
    const oi = (g.phase === 'swap' || g.phase === 'done') ? g.perm[k][i] : i;
    const canEdit = !!id && canEditAt(vi, k);
    const editing = ui.edit && ui.edit.gi === vi && ui.edit.kind === 'pick' && ui.edit.side === k && ui.edit.idx === oi;
    const el = h('div', { class: `pcard${id ? ' fill' : ''}${isAct || editing ? ' act' : ''}${swapMode ? ' swap' : ''}${picked ? ' swsel' : ''}`,
      onclick: swapMode ? () => swapClick(k, i) : null, title: swapMode ? 'Clique deux champions pour les échanger' : null },
      h('div', { class: 'pn' }, t.players[i] || ROLE_FR[ROLES[i]]),
      h('span', { class: 'rc' }, roleIcon(ROLES[i])));
    if (canEdit) el.append(h('button', { class: 'ed', type: 'button', title: 'Modifier ce pick', 'aria-label': 'Modifier le pick ' + BY[id].name,
      onclick: e => { e.stopPropagation(); ui.edit = editing ? null : { gi: vi, side: k, kind: 'pick', idx: oi }; ui.sel = null; ui.swapSel = null; render(); },
      html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>' }));
    if (editing && ui.sel) { el.classList.add('ghost', 'fill'); el.append(h('img', { class: 'sp', src: BY[ui.sel].splash, alt: '' }), h('div', { class: 'cn' }, BY[ui.sel].name)); }
    else if (id) el.append(h('img', { class: 'sp', src: BY[id].splash, alt: '' }), h('div', { class: 'cn' }, BY[id].name));
    else if (isAct && ui.sel && myTurn()) { el.classList.add('ghost', 'fill'); el.append(h('img', { class: 'sp', src: BY[ui.sel].splash, alt: '' }), h('div', { class: 'cn' }, BY[ui.sel].name)); }
    else el.append(h('div', { class: 'ri' }, roleIcon(ROLES[i])));
    return el;
  };
  const pside = k => h('div', { class: 'pside ' + k }, [0, 1, 2, 3, 4].map(i => pickCard(k, i)));

  const picks = h('div', { class: 'picks' }, pside('blue'), renderClock(g, vi, live, st, rem), pside('red'));
  return h('div', { class: 'stage' }, top, spacer, side('blue', bt), side('red', rt), bansRow, bar, picks);
}

function renderClock(g, vi, live, st, rem) {
  const s = ST, clock = h('div', { class: 'clock' }), col = h('div', { class: 'col' });
  const slots = mySlots();
  const num = r => h('div', { class: 'num' + (r <= 5 ? ' low' : '') }, Math.max(0, Math.ceil(r)));
  const editBox = () => {
    const e = ui.edit; const lbl = e.kind === 'ban' ? (ui.sel ? 'Changer le ban' : 'Retirer le ban') : 'Changer le pick';
    return [h('div', { class: 'hint' }, e.kind === 'ban' ? 'Choisis un autre champion à bannir.' : 'Choisis un autre champion.'),
      h('button', { class: 'btn primary', disabled: e.kind === 'pick' && !ui.sel, onclick: () => lockSel() }, lbl),
      h('button', { class: 'btn', onclick: () => { ui.edit = null; ui.sel = null; render(); } }, 'Annuler')];
  };
  if (!live) {
    clock.append(h('div', { class: 'step' }, g.win ? 'Victoire ' + teamName(g.win) : 'Sans résultat'));
    if (ui.edit) col.append(...editBox());
  } else if (g.phase === 'draft') {
    clock.append(s.timer ? num(rem) : h('div', { class: 'step' }, `${g.log.length + 1} / ${STEPS.length}`));
    if (ui.edit) col.append(...editBox());
    else if (st && myTurn()) {
      col.append(h('button', { class: 'btn primary', disabled: st[0] === 'pick' && !ui.sel, onclick: () => lockSel() }, st[0] === 'ban' ? (ui.sel ? 'Bannir' : 'Passer') : 'Verrouiller'));
      if (st[0] === 'ban' && ui.sel) col.append(h('button', { class: 'btn', onclick: () => { ui.sel = null; render(); } }, 'Annuler'));
    } else if (st) col.append(h('div', { class: 'hint' }, slots.length ? 'Tour de l\'adversaire' : 'En direct'));
    if (s.solo && s.timer) col.append(h('button', { class: 'btn', onclick: () => dispatch({ t: 'run' }) }, g.t0 ? 'Pause' : 'Lancer'));
  } else if (g.phase === 'swap') {
    clock.append(s.swap ? num(rem) : h('div', { class: 'step' }, 'Échange'));
    const mine = SIDES.filter(k => ctl(g, k));
    if (ui.edit) col.append(...editBox());
    else mine.forEach(k => col.append(h('button', { class: 'btn primary', disabled: g.sr[k], onclick: () => dispatch({ t: 'sready', side: k }) }, g.sr[k] ? 'Ordre validé' : (mine.length > 1 ? 'Valider le côté ' + sideName(k) : 'Valider l\'ordre'))));
    if (!ui.edit) col.append(h('div', { class: 'hint' }, mine.length ? 'Clique deux champions pour les échanger.' : 'Les équipes remettent leurs champions dans l\'ordre.'));
  } else if (g.phase === 'done') {
    if (s.over) {
      const [a, b] = score(s);
      clock.append(h('div', { class: 'step' }, 'Série terminée'), h('div', { class: 'num', style: 'font-size:30px' }, `${a} - ${b}`));
    } else clock.append(h('div', { class: 'step' }, 'Résultat'));
    if (ui.edit) col.append(...editBox());
    if (slots.length) ['A', 'B'].forEach(k => col.append(h('button', { class: 'btn' + (g.win === k ? ' primary' : ''), onclick: () => dispatch({ t: 'win', gi: vi, w: k }) }, 'Victoire ' + teamName(k))));
  } else clock.append(h('div', { class: 'step' }, '—'));
  clock.append(col);
  return clock;
}

function renderOverlay(g) {
  const s = ST, slots = mySlots();
  const copyRow = (label, url) => { const i = h('input', { readonly: true, value: url, 'aria-label': label, onfocus: e => e.target.select() }); return h('div', { class: 'lnk' }, h('span', { class: 'lab' }, label), i, h('button', { class: 'btn', onclick: () => copy(url, 'Lien copié', i) }, 'Copier le lien')); };
  if (g.phase === 'lobby') {
    const links = [];
    if (ENT.tokB && !s.teams.B.joined && ENT.slot === 'A') links.push(copyRow('Lien à envoyer à l\'équipe en face', `${baseUrl()}#s=${ENT.id}.${ENT.tokB}`));
    links.push(copyRow('Lien spectateur (lecture seule)', `${baseUrl()}#v=${ENT.id}`));
    return h('div', { class: 'ov' }, h('h2', null, 'En attente de l\'équipe adverse'),
      h('p', null, 'La draft démarre quand les deux équipes ont rejoint et se sont déclarées prêtes.'),
      h('div', { class: 'who' }, ['A', 'B'].map(k => h('span', { class: s.teams[k].joined ? 'ok' : '' }, s.teams[k].joined ? s.teams[k].name : 'Équipe ' + k + ' : pas encore là'))),
      links);
  }
  if (g.phase === 'side') {
    const mine = slots.includes(g.chooser);
    const prev = s.games[s.games.length - 2];
    return h('div', { class: 'ov' }, h('h2', null, `Game ${s.games.length}`),
      h('p', null, `${teamName(prev.win)} a gagné la game ${s.games.length - 1}. ${teamName(g.chooser)} choisit son côté.`),
      mine ? h('div', { class: 'sidech' }, SIDES.map(k => h('button', { class: 'btn ' + k, onclick: () => dispatch({ t: 'side', slot: g.chooser, side: k }) }, 'Côté ' + sideName(k)))) : h('p', null, 'En attente de son choix…'));
  }
  const bt = s.teams[g.blue], rt = s.teams[other(g.blue)];
  const mineNotReady = slots.filter(k => !g.ready[k]);
  return h('div', { class: 'ov' }, h('h2', null, `Game ${s.games.length}`),
    h('div', { class: 'who' }, h('span', { class: 'blue' + (g.ready[g.blue] ? ' ok' : '') }, `${bt.name} (bleu)${g.ready[g.blue] ? ' prêt' : ''}`), h('span', { class: 'red' + (g.ready[other(g.blue)] ? ' ok' : '') }, `${rt.name} (rouge)${g.ready[other(g.blue)] ? ' prêt' : ''}`)),
    s.fearless && s.games.length > 1 ? h('p', null, 'Fearless : les champions joués avant sont verrouillés.') : null,
    mineNotReady.length ? h('button', { class: 'btn primary big', onclick: () => dispatch({ t: 'ready', slot: mineNotReady[0] }) }, s.solo ? 'Lancer la draft' : 'Je suis prêt') : h('p', null, 'En attente de l\'autre équipe…'));
}

function updateGrid(locked, g) {
  const used = usedIn(g), q = norm(ui.q), canPick = canSelect();
  let shown = 0;
  tiles.forEach(t => {
    const c = BY[t.dataset.id];
    const fx = locked.has(c.id), off = fx || used.has(c.id);
    t.classList.toggle('off', off); t.classList.toggle('fx', fx); t.classList.toggle('sel', ui.sel === c.id);
    t.title = fx ? c.name + ' (verrouillé par le fearless)' : '';
    const vis = (!ui.role || c.roles.includes(ui.role)) && (!q || norm(c.name).includes(q) || norm(c.id).includes(q));
    t.hidden = !vis; if (vis) shown++;
  });
  gridEl.style.opacity = canPick ? '' : '.78';
  let no = gridEl.querySelector('.nores');
  if (!shown) { if (!no) gridEl.append(h('div', { class: 'nores' }, 'Aucun champion trouvé.')); } else if (no) no.remove();
}

/* ---------- tiroir « Série » ---------- */
function renderMenu() {
  const s = ST, vi = viewIdx(), g = s.games[vi], d = derive(g);
  const close = () => { ui.menu = false; render(); };
  const gameRows = s.games.map((gm, i) => {
    const bs = gm.blue == null ? null : gm.blue;
    return h('div', { class: 'gr' + (i === vi ? ' cur' : '') },
      h('button', { class: 'btn', onclick: () => { ui.vg = i === lastIdx() ? null : i; render(); } }, 'G' + (i + 1)),
      h('div', { class: 'sm' }, bs ? `${s.teams[bs].name} (bleu) contre ${s.teams[other(bs)].name}` : 'Côtés pas encore choisis'),
      h('div', { class: 'sm' }, gm.win ? 'Victoire ' + teamName(gm.win) : (gm.phase === 'done' ? 'Sans résultat' : 'En cours')));
  });
  const [sa, sb] = score(s);
  const comp = side => {
    const sl = slotOf(g, side); if (!sl) return null; const t = s.teams[sl];
    return h('div', { class: 'sec' }, h('h3', null, `${t.name} (${sideName(side)})`),
      h('table', { class: 'cmp' }, h('tr', null, h('th', null, 'Rôle'), h('th', null, 'Joueur'), h('th', null, 'Champion')),
        ROLES.map((r, i) => h('tr', null, h('td', null, ROLE_FR[r]), h('td', null, t.players[i] || ''), h('td', null, d.seats[side][i] ? BY[d.seats[side][i]].name : '')))),
      h('div', { class: 'sm', style: 'margin-top:6px' }, 'Bans : ' + (d.bans[side].map(c => c ? BY[c].name : 'aucun').join(', ') || 'aucun')));
  };
  const notes = h('textarea', { class: 'nt', id: 'notes', placeholder: 'Tes notes sur cette game : plan de jeu, erreurs de draft, points à revoir…' });
  ENT.notes = ENT.notes || {}; notes.value = ENT.notes[vi] || '';
  notes.addEventListener('input', () => { ENT.notes[vi] = notes.value; saveDB(); });

  const links = [];
  if (ENT.mode === 'online') {
    const lk = (label, url) => { const i = h('input', { readonly: true, value: url, 'aria-label': label, onfocus: e => e.target.select() }); return h('div', { class: 'fld' }, h('span', { class: 'lab' }, label), i, h('button', { class: 'btn', style: 'align-self:flex-start', onclick: () => copy(url, 'Lien copié', i) }, 'Copier')); };
    if (ENT.slot === 'A' || ENT.slot === 'B') links.push(lk('Mon lien d\'équipe (pour revenir sur un autre appareil)', `${baseUrl()}#s=${ENT.id}.${mkToken(ENT.slot)}`));
    if (ENT.tokB && ENT.slot === 'A') links.push(lk('Lien de l\'équipe en face', `${baseUrl()}#s=${ENT.id}.${ENT.tokB}`));
    links.push(lk('Lien spectateur', `${baseUrl()}#v=${ENT.id}`));
  }
  const solo = ENT.mode === 'solo';
  const body = h('div', { class: 'db' },
    h('div', { class: 'sec' }, h('h3', null, 'Série'),
      h('div', { class: 'row', style: 'justify-content:space-between' },
        h('div', null, h('div', { style: 'font-weight:600' }, s.title), h('div', { class: 'sm' }, `${s.mode === 'officiel' ? 'Match officiel' : 'Scrim'}, BO${s.bo}${s.fearless ? ', fearless' : ''}${s.timer ? ', ' + s.timer + ' s' : ', sans chrono'}`)),
        h('div', { class: 'score' }, `${sa} - ${sb}`))),
    links.length ? h('div', { class: 'sec' }, h('h3', null, 'Liens'), h('div', { style: 'display:flex;flex-direction:column;gap:12px' }, links)) : null,
    h('div', { class: 'sec' }, h('h3', null, 'Games'), h('div', { style: 'display:flex;flex-direction:column;gap:8px' }, gameRows),
      h('div', { class: 'sm', style: 'margin-top:6px' }, 'Le résultat se déclare à la fin de chaque draft, au centre de l\'écran.')),
    isBoss() ? h('div', { class: 'sec' }, h('h3', null, 'Game en cours'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', disabled: !lastG(s).log.length || !!lastG(s).win, onclick: () => { ui.sel = null; dispatch({ t: 'undo' }); } }, 'Annuler le dernier choix'),
        h('button', { class: 'btn danger', onclick: () => { ui.sel = null; dispatch({ t: 'restart' }); } }, 'Recommencer la draft'))) : null,
    comp('blue'), comp('red'),
    h('div', { class: 'sec' }, h('h3', null, 'Notes (visibles par toi seul)'), notes),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { ui.menu = false; ui.view = 'home'; if (unsub) { unsub(); unsub = null; } render(); } }, 'Retour à l\'historique')));
  return h('div', null, h('div', { class: 'scrim', onclick: close }),
    h('aside', { class: 'drawer', 'aria-label': 'Série' },
      h('div', { class: 'dh' }, h('span', null, 'Série'), h('button', { class: 'btn', onclick: close }, 'Fermer')), body));
}

/* ---------- accueil / historique ---------- */
function renderHome() {
  const list = DB.mine.filter(e => e.cache && (ui.filter === 'all' || e.cache.mode === ui.filter)).sort((a, b) => b.cache.updated - a.cache.updated);
  const seg = (k, l) => h('button', { class: 'btn' + (ui.filter === k ? ' on' : ''), onclick: () => { ui.filter = k; render(); } }, l);
  const cards = list.map(e => {
    const s = e.cache, [a, b] = score(s), done = s.games.filter(g => g.phase === 'done').length;
    const role = e.mode === 'solo' ? 'Solo' : e.slot === 'spec' ? 'Spectateur' : 'En ligne, ' + (s.teams[e.slot] ? s.teams[e.slot].name : '');
    return h('div', { class: 'card' },
      h('div', null, h('div', { class: 't' }, s.title || 'Série'),
        h('div', { class: 'vs' }, h('b', null, s.teams.A.joined ? s.teams.A.name : 'Équipe A'), 'contre', h('b', null, s.teams.B.joined ? s.teams.B.name : 'Équipe B'),
          h('span', { class: 'tag' }, s.mode === 'officiel' ? 'Officiel' : 'Scrim'), h('span', { class: 'tag' }, 'BO' + s.bo), s.fearless ? h('span', { class: 'tag' }, 'Fearless') : null,
          h('span', { class: 'tag' }, role), e.example ? h('span', { class: 'tag ex' }, 'Exemple') : null),
        h('div', { class: 'sm', style: 'margin-top:6px' }, `Score ${a} - ${b}, ${done} draft${done > 1 ? 's' : ''} terminée${done > 1 ? 's' : ''}, ${new Date(s.updated).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}`)),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => openEntry(e) }, 'Ouvrir'),
        ui.del === e.id
          ? [h('button', { class: 'btn danger', onclick: () => { DB.mine = DB.mine.filter(x => x.id !== e.id); ui.del = null; saveDB(); render(); } }, 'Confirmer la suppression'), h('button', { class: 'btn', onclick: () => { ui.del = null; render(); } }, 'Garder')]
          : h('button', { class: 'btn', onclick: () => { ui.del = e.id; render(); } }, 'Supprimer')));
  });
  return h('div', { class: 'home' },
    h('div', { class: 'hh' }, h('h1', { html: MARK + '<span>DRAFT ROOM</span>' }),
      h('button', { class: 'btn primary big', onclick: () => { ui.setup = true; render(); } }, 'Nouvelle draft')),
    h('div', { class: 'seg' }, seg('all', 'Toutes'), seg('scrim', 'Scrims'), seg('officiel', 'Matchs officiels')),
    h('div', { class: 'list' }, cards.length ? cards : h('div', { class: 'empty' }, 'Aucune série ici. Crée ta première draft avec « Nouvelle draft ».')),
    h('div', { class: 'sm' }, `Champions : version ${VERSION} du jeu.${ONLINE ? '' : ' Mode en ligne indisponible sur cette version.'}`));
}

/* ---------- création ---------- */
function renderSetup() {
  const f = { kind: ONLINE ? 'online' : 'solo', mode: 'scrim', bo: 3, fearless: true, timer: 30 };
  const seg = (key, opts, after) => { const w = h('div', { class: 'seg' }); const draw = () => { w.replaceChildren(...opts.map(([v, l]) => h('button', { type: 'button', class: 'btn' + (f[key] === v ? ' on' : ''), onclick: () => { f[key] = v; draw(); if (after) after(); } }, l))); }; draw(); return w; };
  const title = h('input', { class: 'inp', id: 'f-title', placeholder: 'Ex : Scrim du jeudi', maxlength: 60 });
  const fl = h('input', { type: 'checkbox', id: 'f-fear', checked: true }); fl.addEventListener('change', () => f.fearless = fl.checked);
  const teamsBox = h('div', { class: 'teams' });
  const tcol = k => {
    const nm = h('input', { class: 'inp', id: 'f-n' + k, value: k === 'A' ? 'Équipe Bleue' : 'Équipe Rouge', maxlength: 24, 'aria-label': 'Nom de l\'équipe' });
    const pls = ROLES.map((r, i) => h('div', { class: 'pl' }, roleIcon(r), h('input', { class: 'inp', id: `f-p${k}${i}`, placeholder: ROLE_FR[r], maxlength: 20, 'aria-label': 'Joueur ' + ROLE_FR[r] })));
    return h('div', { class: 'tcol' }, h('div', { class: 'lab' }, k === 'A' ? 'Équipe A (bleu en G1)' : 'Équipe B (rouge en G1)'), nm, pls);
  };
  const drawTeams = () => { teamsBox.replaceChildren(...(f.kind === 'solo' ? [tcol('A'), tcol('B')] : [])); };
  drawTeams();
  const note = h('div', { class: 'sm' });
  const drawNote = () => { note.textContent = f.kind === 'online' ? 'Tu reçois un lien à envoyer à l\'équipe en face. Chaque équipe choisit son nom et son côté en arrivant.' : 'Tu contrôles les deux côtés sur cet appareil.'; };
  drawNote();
  const create = async () => {
    const o = { title: title.value, mode: f.mode, bo: f.bo, fearless: f.fearless, timer: f.timer, solo: f.kind === 'solo' };
    const s = newState(o);
    const id = uid(10);
    if (f.kind === 'solo') {
      ['A', 'B'].forEach(k => { const t = s.teams[k]; t.name = clean($('#f-n' + k).value, 24) || 'Équipe ' + k; t.players = ROLES.map((_, i) => clean($(`#f-p${k}${i}`).value, 20)); t.joined = true; });
      s.games[0].blue = 'A'; s.games[0].phase = 'ready';
      if (!s.title) s.title = `${s.teams.A.name} contre ${s.teams.B.name}`;
      const ent = { id, mode: 'solo', slot: 'both', cache: s, notes: {} };
      DB.mine.push(ent); ui.setup = false; saveDB(); openEntry(ent);
    } else {
      if (!s.title) s.title = 'Série du ' + new Date().toLocaleDateString('fr-FR');
      const ta = tok('A'), tb = tok('B');
      try { await BK.create(id, s, ta, tb); } catch (e) { note.textContent = 'Création impossible : le serveur ne répond pas.'; return; }
      const ent = { id, mode: 'online', slot: 'A', tokA: ta, tokB: tb, cache: s, notes: {} };
      DB.mine.push(ent); ui.setup = false; saveDB(); openEntry(ent);
    }
  };
  return h('div', { class: 'modal', onclick: e => { if (e.target.classList.contains('modal')) { ui.setup = false; render(); } } },
    h('form', { class: 'form', onsubmit: e => { e.preventDefault(); create(); } },
      h('h2', null, 'Nouvelle draft'),
      ONLINE ? h('div', { class: 'fld' }, h('span', { class: 'lab' }, 'Mode'), seg('kind', [['online', 'En ligne (lien pour l\'adversaire)'], ['solo', 'Solo (je contrôle les deux côtés)']], () => { drawTeams(); drawNote(); })) : null,
      note,
      h('div', { class: 'fld' }, h('label', { for: 'f-title' }, 'Nom de la série'), title),
      h('div', { class: 'row', style: 'gap:18px' },
        h('div', { class: 'fld' }, h('span', { class: 'lab' }, 'Type'), seg('mode', [['scrim', 'Scrim'], ['officiel', 'Match officiel']])),
        h('div', { class: 'fld' }, h('span', { class: 'lab' }, 'Format'), seg('bo', [[1, 'BO1'], [3, 'BO3'], [5, 'BO5']])),
        h('div', { class: 'fld' }, h('span', { class: 'lab' }, 'Chrono par action'), seg('timer', [[0, 'Aucun'], [20, '20 s'], [30, '30 s'], [45, '45 s']]))),
      h('label', { class: 'chk', for: 'f-fear' }, fl, 'Fearless : un champion joué dans une game est verrouillé pour les suivantes'),
      teamsBox,
      h('div', { class: 'row', style: 'justify-content:flex-end' },
        h('button', { type: 'button', class: 'btn', onclick: () => { ui.setup = false; render(); } }, 'Annuler'),
        h('button', { type: 'submit', class: 'btn primary big' }, 'Créer'))));
}

/* ---------- utilitaires ---------- */
function copy(text, msg, input) {
  const fallback = () => { if (input) input.select(); toast('Sélectionné, copie avec Ctrl+C'); };
  try { navigator.clipboard.writeText(text).then(() => toast(msg), fallback); } catch (e) { fallback(); }
}
let toastT;
function toast(msg) { const o = $('.toast'); if (o) o.remove(); const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t); clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 2200); }

/* ---------- exemple (solo) ---------- */
function seedExample() {
  const id = n => (CH.find(c => c.name === n) || {}).id || '';
  const s = newState({ solo: true, title: 'Scrim d\'exemple', mode: 'scrim', bo: 3, fearless: true, timer: 30 });
  s.teams.A = { name: 'Équipe Bleue', players: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'], joined: true };
  s.teams.B = { name: 'Équipe Rouge', players: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'], joined: true };
  const g = s.games[0]; g.blue = 'A'; g.phase = 'draft';
  g.log = ['Aatrox', 'Zed', 'Yasuo', 'Sylas', 'Ezreal', 'Azir', 'Ornn', 'Wukong', 'Anivia', 'Viego', 'Ahri', 'Jinx'].map(n => ({ c: id(n) }));
  DB.mine.push({ id: uid(10), mode: 'solo', slot: 'both', cache: s, notes: {}, example: true }); DB.seeded = true; saveDB();
}

/* ---------- démarrage ---------- */
function buildTiles() {
  gridEl = h('div', { class: 'grid', role: 'list' });
  searchEl = h('input', { class: 'search', id: 'q', type: 'search', placeholder: 'Tape un champion, Entrée pour le choisir…', autocomplete: 'off', 'aria-label': 'Rechercher un champion' });
  searchEl.addEventListener('input', () => { ui.q = searchEl.value; if (ST) updateGrid(lockedFor(ST, viewIdx()), ST.games[viewIdx()]); });
  searchEl.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !ST || !canSelect()) return;
    e.preventDefault();
    if (ui.sel) { lockSel(); return; }
    const t = tiles.find(x => !x.hidden && !x.classList.contains('off'));
    if (t) { searchEl.value = ''; ui.q = ''; select(t.dataset.id); searchEl.focus(); }
  });
  const tip = $('#tip');
  tiles = CH.map(c => {
    const b = h('button', { class: 'tile', 'data-id': c.id, 'aria-label': c.name, role: 'listitem' }, h('img', { src: c.icon, alt: '', draggable: 'false' }), h('span', { class: 'slash' }));
    b.addEventListener('click', () => select(c.id));
    b.addEventListener('dblclick', () => { if (canSelect() && !unavailable(c.id)) { ui.sel = c.id; lockSel(); } });
    b.addEventListener('pointerenter', () => { const r = b.getBoundingClientRect(); tip.querySelector('img').src = c.icon; tip.querySelector('span').textContent = c.name; tip.style.display = 'flex'; tip.style.left = Math.min(r.left, innerWidth - 170) + 'px'; tip.style.top = (r.bottom + 6) + 'px'; });
    b.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
    return b;
  });
  gridEl.append(...tiles);
}
document.addEventListener('keydown', e => {
  if (ui.view !== 'draft' || ui.setup || !ST) return;
  const typing = /INPUT|TEXTAREA/.test(document.activeElement.tagName);
  if (e.key === '/' && !typing) { e.preventDefault(); searchEl && searchEl.focus(); }
  else if (e.key === 'Enter' && !typing && ui.sel) { e.preventDefault(); lockSel(); }
  else if (e.key === 'Escape') { if (ui.menu) { ui.menu = false; render(); } else if (ui.edit) { ui.edit = null; ui.sel = null; render(); } else if (ui.sel) { ui.sel = null; render(); } else if (typing) document.activeElement.blur(); }
});

async function openFromHash() {
  const m = location.hash.match(/^#([sv])=([a-z0-9]{10})(?:\.([AB][0-9a-f]{32}))?$/);
  if (!m) return false;
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  if (!ONLINE) { toast('Le mode en ligne n\'est pas disponible sur cette version.'); return false; }
  const [, kind, id, t] = m;
  let ent = DB.mine.find(x => x.id === id);
  if (!ent) ent = { id, mode: 'online', slot: kind === 'v' ? 'spec' : t[0], notes: {}, cache: null };
  if (kind === 's' && t) { ent.slot = t[0]; if (t[0] === 'A') ent.tokA = t; else ent.tokB = t; }
  if (!DB.mine.includes(ent)) DB.mine.push(ent);
  saveDB(); await openEntry(ent);
  if (ENT && ENT.cache) { /* cache rempli par openEntry */ }
  return true;
}

async function boot() {
  const t0 = performance.now();
  loadDB();
  try {
    const r = await fetch('champions.json'); const d = await r.json();
    VERSION = d.version; CH = d.champions; CH.forEach(c => BY[c.id] = c);
  } catch (e) {
    $('#app').append(h('div', { class: 'home' }, h('div', { class: 'empty' }, 'Le fichier champions.json est introuvable. Il doit être publié à côté de cette page.')));
    $('#loader').classList.add('out'); return;
  }
  buildTiles();
  DB.mine = DB.mine.filter(e => e.mode !== 'online' || e.cache || true);
  if (!DB.seeded && !DB.mine.length) seedExample();
  DB.mine.forEach(e => { if (e.cache) e.cache.games.forEach(g => { g.log = (g.log || []).filter(a => a.c === '' || BY[a.c]); }); });
  render();
  await openFromHash();
  const wait = Math.max(0, (matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 900) - (performance.now() - t0));
  setTimeout(() => { $('#loader').classList.add('out'); setTimeout(() => { const l = $('#loader'); if (l) l.remove(); }, 400); }, wait);
}
boot();
})();
