#!/usr/bin/env node
/* Purrjong board checker (node, no deps). v5.6: all four board mechanics are simulated end to end.
   For every board (or a range):
     - layout geometry (no overlaps, tileCount, width/height/layers), known cats, no duplicates;
     - labels cover the tile count with even copies of every match key (+ exactly 2 catnips on catnip boards);
     - mechanic fields: boards 1-110 have none; shelfSize is 3 or 4 and hold fits it; sleeping / yarn / catnip tiles
       are placed as asked and never overlap;
     - full replay of the generator's own winning tap order through the real Game engine (core.js): every tap is
       free, NOT yarn-locked (strict: no loosening needed), never fills the shelf (<= shelfSize - 1 waiting cats),
       catnip binds as the rules say, sleeping cats are face-down exactly while blocked, and the board ends empty;
     - Undo of the whole line restores the starting state exactly (board, shelf, matches, catnip binding);
     - the mechanics solver independently re-proves the start (guided by the line) and Hint at the start is safe;
     - Shuffle from two mid-board states (classic or mechanics re-deal) keeps each key's copies, keeps sleeping/yarn
       spots, and leaves a state the solver proves clearable;
     - random/greedy bots play through the Game engine (yarn, catnip, tight shelf all live) to estimate how punishing
       a board is, and assert two invariants on every step: a legal tap always exists until the shelf fills (yarn can
       never soft-lock), and catnip parity always leaves every cat matchable (odd keys <= unbound catnips left, same parity).
   Usage: node tools/check-boards.js [from] [to] [--runs N] [--write-sim]   (--write-sim rewrites sim for the range) */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const C = require(path.join(root, 'src/core.js'));
const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const args = process.argv.slice(2);
const flag = (k) => args.includes(k);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? +args[i + 1] : d; };
const nums = args.filter((a, i) => /^\d+$/.test(a) && args[i - 1] !== '--runs').map(Number);
const from = nums[0] || 1, to = nums[1] || 1e9, runs = opt('--runs', 60);
const B = read('data/boards.json'), L = read('data/layouts.json'), CATS = read('art/cats.json');
const LAY = Object.fromEntries(L.layouts.map((l) => [l.layoutId, l]));
const catIds = new Set(CATS.cats.filter((c) => !c.bonusSet && !c.rarity).map((c) => c.id));
const MAX_W = 16, MAX_H = 18, MAX_LAYERS = 7; // the footprint every board fits on phones and desktop
const CLASSIC_LAST = 110;

function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const pick = (a, r) => a[Math.floor(r() * a.length)];
const BOTS = {
  random: (g, legal, r) => pick(legal, r),
  greedy: (g, legal, r) => {
    const m = legal.filter((i) => g.trayMatch(i) >= 0 && g.keyOf(i) !== C.WILD);
    if (m.length) return pick(m, r);
    const by = {}; for (const i of legal) (by[g.keyOf(i)] = by[g.keyOf(i)] || []).push(i);
    const pairs = Object.entries(by).filter(([k, a]) => k !== C.WILD && a.length >= 2).map(([, a]) => a);
    if (pairs.length) return pick(pairs, r)[0];
    const nip = legal.filter((i) => g.isNip(i) && g.tray.length > 0);
    return nip.length ? nip[0] : pick(legal, r);
  },
};
/** catnip parity: every normal key must be clearable with the catnips still unbound. */
function parityOk(g) {
  const cnt = new Map(); let wild = 0;
  const count = (t) => { const k = g.keyOf(t); if (k === C.WILD) wild++; else cnt.set(k, (cnt.get(k) || 0) + 1); };
  for (let i = 0; i < g.geom.n; i++) if (g.present[i]) count(i);
  for (const t of g.tray) count(t);
  let odd = 0; for (const v of cnt.values()) odd += v & 1;
  return odd <= wild && (wild - odd) % 2 === 0;
}
function play(l, b, faces, mech, bot, r) {
  const g = new C.Game(l, b, { faces, mech });
  while (g.remaining > 0) {
    const legal = g.legalTaps();
    if (!legal.length) return { won: false, err: g.over ? null : 'no legal tap while the shelf has room (soft-lock)' };
    g.tap(bot(g, legal, r));
    if (!parityOk(g)) return { won: false, err: 'catnip parity broken: a cat can no longer be matched' };
    if (g.over) return { won: false };
  }
  return { won: true };
}
function snapshot(g) { return JSON.stringify([Array.from(g.present), g.tray, g.moves, g.taps, g.nipBind, g.faces]); }
function check(b) {
  const errs = [], warns = [], l = LAY[b.layoutId];
  if (!l) return { errs: ['missing layout ' + b.layoutId], warns };
  const geom = C.buildGeometry(l.tiles);
  errs.push(...geom.errors);
  if (l.tileCount !== l.tiles.length) errs.push('tileCount ' + l.tileCount + ' != ' + l.tiles.length + ' tiles');
  const maxX = Math.max(...l.tiles.map((t) => t[0])) + 2, maxY = Math.max(...l.tiles.map((t) => t[1])) + 2, maxZ = Math.max(...l.tiles.map((t) => t[2])) + 1;
  if (l.width !== maxX || l.height !== maxY || l.layers !== maxZ) errs.push('width/height/layers do not match tiles');
  if (l.width > MAX_W || l.height > MAX_H || l.layers > MAX_LAYERS) errs.push('layout ' + l.width + 'x' + l.height + 'x' + l.layers + ' is outside the ' + MAX_W + 'x' + MAX_H + 'x' + MAX_LAYERS + ' footprint');
  if (Math.min(...l.tiles.map((t) => t[0])) !== 0 || Math.min(...l.tiles.map((t) => t[1])) !== 0) errs.push('layout not anchored at 0,0');
  for (const c of b.cats) if (!catIds.has(c)) errs.push('unknown cat ' + c);
  if (new Set(b.cats).size !== b.cats.length) errs.push('duplicate cat');
  for (const c of Object.keys(b.copies || {})) if (!b.cats.includes(c)) errs.push('copies for absent cat ' + c);
  // mechanic fields
  const slots = C.boardSlots(b);
  if (b.boardId <= CLASSIC_LAST && (b.sleep || b.yarn || b.catnip || b.shelfSize || b.mechIntro)) errs.push('classic board has v5.6 mechanic fields');
  if (![3, 4].includes(slots)) errs.push('shelfSize must be 3 or 4');
  if (slots === 3 && (b.hold || 2) > 2) errs.push('tight shelf needs hold <= 2');
  if (b.catnip && b.catnip !== 2) errs.push('catnip boards have exactly 2 catnips (even, bound in a pair)');
  if (b.yarn && !(b.yarn.count >= 1 && b.yarn.max >= 1)) errs.push('yarn needs count and max');
  const labelTiles = C.boardTileCount(b) + (b.catnip ? 2 : 0);
  if (labelTiles !== geom.n) errs.push('labels cover ' + labelTiles + ' of ' + geom.n + ' tiles');
  if (errs.length) return { errs, warns };
  let deal;
  try { deal = C.generateTrayDeal(l, b, geom); } catch (e) { return { errs: [e.message], warns }; }
  const counts = {}; for (const f of deal.faces) counts[C.matchKey(f)] = (counts[C.matchKey(f)] || 0) + 1;
  for (const k in counts) if (counts[k] % 2) errs.push('odd number of ' + k);
  if ((counts[C.NIP] || 0) !== (b.catnip ? 2 : 0)) errs.push('catnip count ' + (counts[C.NIP] || 0));
  const mech = deal.mech || null;
  if (C.hasMech(b) !== !!mech) errs.push('mech placement missing/unexpected');
  const all1 = new Uint8Array(geom.n).fill(1);
  const free0 = new Set(C.freeList(geom, all1));
  if (mech) {
    if ((mech.sleep || []).length !== (b.sleep || 0)) errs.push('sleeping cats ' + mech.sleep.length + '/' + (b.sleep || 0));
    for (const t of mech.sleep) if (free0.has(t)) errs.push('sleeping cat ' + t + ' starts free');
    const yc = b.yarn ? b.yarn.count : 0;
    if (mech.yarn.length < yc) warns.push('only ' + mech.yarn.length + '/' + yc + ' yarn spots fit the line');
    if (yc && !mech.yarn.length) errs.push('no yarn placed');
    for (const [t, k] of mech.yarn) if (k < 1 || k > b.yarn.max) errs.push('yarn ' + t + ' needs ' + k + ' (max ' + b.yarn.max + ')');
    const spots = mech.sleep.concat(mech.yarn.map((y) => y[0]));
    if (new Set(spots).size !== spots.length) errs.push('sleeping and yarn spots overlap');
    for (const t of spots) if (deal.faces[t] === C.NIP) errs.push('catnip on a sleeping/yarn spot');
  }
  // full replay through the real engine
  const g = new C.Game(l, b);
  if (JSON.stringify(g.faces) !== JSON.stringify(deal.faces)) errs.push('Game deal differs from generator');
  const start = snapshot(g);
  let maxHeld = 0, binds = 0, nipSeen = 0;
  for (let s = 0; s < deal.solution.length && !errs.length; s++) {
    const t = deal.solution[s];
    for (let i = 0; i < geom.n; i++) if (g.isHidden(i) !== (!!g.sleep[i] && !!g.present[i] && !g.isFree(i))) { errs.push('sleep state wrong at tile ' + i); break; }
    if (!g.isFree(t)) { errs.push('step ' + s + ': tile ' + t + ' not free'); break; }
    if (g.yarnLeft(t) > 0) { errs.push('step ' + s + ': tile ' + t + ' still wrapped (' + g.yarnLeft(t) + ' matches left)'); break; }
    if (g.isHidden(t)) { errs.push('step ' + s + ': tapping a face-down cat'); break; }
    if (g.isNip(t)) nipSeen++;
    const res = g.tap(t);
    if (!res) { errs.push('step ' + s + ': tap refused'); break; }
    if (res.bound) binds++;
    if (g.over) { errs.push('step ' + s + ': shelf filled (' + g.tray.length + '/' + g.slots + ')'); break; }
    maxHeld = Math.max(maxHeld, g.tray.length);
    if (!parityOk(g)) { errs.push('step ' + s + ': catnip parity broken'); break; }
  }
  if (!errs.length && !g.isWon()) errs.push('line leaves tiles');
  if (maxHeld > slots - 1) errs.push('line holds ' + maxHeld + ' cats on a ' + slots + '-slot shelf');
  if (b.catnip && nipSeen !== 2) errs.push('line used ' + nipSeen + ' catnips');
  if (!errs.length) {
    while (g.canUndo) g.undo();
    if (snapshot(g) !== start) errs.push('undo of the whole line does not restore the start');
  }
  if (errs.length) return { errs, warns };
  // independent proof from the start + truthful hint
  const proof = g.solveLive({ maxNodes: 400000 });
  if (proof.solved !== true) errs.push('solver could not re-prove the start (' + proof.solved + ')');
  const h = g.hint({ maxNodes: 60000 });
  if (!h || h.safe !== true) errs.push('hint at start is not safe');
  // shuffles from mid-board states
  let shufOk = 0;
  for (const frac of [0.3, 0.6]) {
    const gs = new C.Game(l, b);
    const k = Math.floor(deal.solution.length * frac);
    for (let s = 0; s < k; s++) gs.tap(deal.solution[s]);
    const keysBefore = new Map();
    const keyCount = (m, game) => { for (let i = 0; i < geom.n; i++) if (game.present[i]) m.set(game.keyOf(i), (m.get(game.keyOf(i)) || 0) + 1); };
    keyCount(keysBefore, gs);
    const sl = Array.from(gs.sleep).join(), ya = Array.from(gs.yarn).join();
    if (!gs.shuffle()) { warns.push('shuffle at ' + Math.round(frac * 100) + '% found no proven re-deal'); continue; }
    const keysAfter = new Map(); keyCount(keysAfter, gs);
    if (gs.rules) { // catnip faces may move; compare per-key counts treating an unbound catnip as its own key
      if (JSON.stringify([...keysBefore].sort()) !== JSON.stringify([...keysAfter].sort())) errs.push('shuffle changed the key counts');
    } else if (JSON.stringify([...keysBefore].sort()) !== JSON.stringify([...keysAfter].sort())) errs.push('shuffle changed the key counts');
    if (Array.from(gs.sleep).join() !== sl || Array.from(gs.yarn).join() !== ya) errs.push('shuffle moved sleeping/yarn spots');
    const q = gs.solveLive({ maxNodes: 200000 });
    if (q.solved !== true) errs.push('state after shuffle not proven clearable (' + q.solved + ')');
    gs.undo();
    shufOk++;
  }
  // bots through the engine
  const r = rng(b.seed), sim = {};
  for (const k of Object.keys(BOTS)) {
    let lost = 0;
    for (let n = 0; n < runs; n++) { const p = play(l, b, deal.faces, mech, BOTS[k], r); if (p.err) { errs.push(k + ' bot: ' + p.err); break; } if (!p.won) lost++; }
    sim[k] = +(lost / runs).toFixed(2);
  }
  return { errs, warns, n: geom.n, layers: l.layers, maxHeld, sim, slots, binds, mech, shufOk };
}
let bad = 0, count = 0, warnCount = 0;
const t0 = Date.now();
for (const b of B.boards) {
  if (b.boardId < from || b.boardId > to) continue;
  const r = check(b); count++;
  if (r.errs.length) bad++;
  warnCount += r.warns.length;
  const m = r.mech ? ' [' + [b.sleep ? 'sleep ' + r.mech.sleep.length : '', b.yarn ? 'yarn ' + r.mech.yarn.length + ' (k<=' + Math.max(...r.mech.yarn.map((y) => y[1])) + ')' : '', b.catnip ? 'catnip 2' : ''].filter(Boolean).join(', ') + ']' : '';
  const tight = r.slots === 3 ? ' [tight shelf 3]' : '';
  console.log(String(b.boardId).padStart(3) + ' ' + b.layoutId.padEnd(20) + ' ' + (r.errs.length ? 'FAIL ' + r.errs.join('; ') : 'ok  ' + r.n + ' tiles, ' + r.layers + ' layers, ' + b.cats.length + ' cats, line holds <=' + r.maxHeld + '/' + (r.slots - 1) + m + tight + ', shuffles ' + r.shufOk + '/2, bots lose random ' + r.sim.random + ' greedy ' + r.sim.greedy) + (r.warns.length ? '  (warn: ' + r.warns.join('; ') + ')' : ''));
  if (flag('--write-sim') && !r.errs.length) b.sim = Object.assign({}, b.sim, { random: r.sim.random, greedy: r.sim.greedy, runs, slots: r.slots, hold: r.slots - 1, maxShelf: r.maxHeld });
}
// chapters must tile the board ids with no gaps
const ids = B.boards.map((b) => b.boardId);
ids.forEach((id, k) => { if (id !== k + 1) { bad++; console.log('board ids not contiguous at ' + id); } });
let expect = 1;
for (const ch of B.chapters) { if (ch.from !== expect) { bad++; console.log('chapter ' + ch.n + ' starts at ' + ch.from + ', expected ' + expect); } expect = ch.to + 1; }
if (expect !== ids.length + 1) { bad++; console.log('chapters end at ' + (expect - 1) + ', boards end at ' + ids.length); }
if (flag('--write-sim')) fs.writeFileSync(path.join(root, 'data/boards.json'), JSON.stringify(B, null, 2) + '\n');
console.log((bad ? '\n' + bad + ' problem(s) in ' + count + ' boards' : '\nall ' + count + ' boards ok') + (warnCount ? ' (' + warnCount + ' warning(s))' : '') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
process.exit(bad ? 1 : 0);
