#!/usr/bin/env node
/* Unit tests for the v5.6 board mechanics in src/core.js (sleeping cats, yarn, catnip wildcards, tight shelf)
   and for save compatibility (boards 1-110 deal, serialize and restore exactly as before).
   Run: node tools/test-mechanics.js */
'use strict';
const path = require('path');
const C = require('../src/core.js');
const D = (f) => require(path.join(__dirname, '..', f));
const B = D('data/boards.json'), L = D('data/layouts.json');
const LAY = Object.fromEntries(L.layouts.map((l) => [l.layoutId, l]));
const board = (id) => B.boards.find((b) => b.boardId === id);
const game = (id) => new C.Game(LAY[board(id).layoutId], board(id));
let failed = 0;
function eq(name, got, want) { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { failed++; console.error('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name); }
function ok(name, cond) { eq(name, !!cond, true); }

// ---- classic boards are untouched
ok('boards 1-110 have no mechanic fields', B.boards.filter((b) => b.boardId <= 110).every((b) => !b.sleep && !b.yarn && !b.catnip && !b.shelfSize && !b.mechIntro));
ok('boards 1-110: Game has no mechanics and a 4-slot shelf', [1, 40, 81, 110].every((id) => { const g = game(id); return !g.mech && !g.rules && g.slots === 4 && g.hold === 3; }));
ok('220 boards in 22 chapters', B.boards.length === 220 && B.chapters.length === 22 && B.chapters[21].to === 220);
{ // a pre-v5.6 mid-board save (no nipBind / mech fields) restores exactly
  const g = game(42); for (let k = 0; k < 9; k++) g.tap(g.solution[k]);
  const s = JSON.parse(JSON.stringify(g.serialize())); delete s.nipBind; delete s.mech;
  const r = C.Game.restore(LAY[board(42).layoutId], board(42), s);
  eq('old v2 save restores faces/board/shelf', [r.faces, Array.from(r.present), r.tray, r.moves], [g.faces, Array.from(g.present), g.tray, g.moves]);
  ok('old v2 save: undo still works', r.undo() && r.taps === 8);
}

// ---- rollout cadence
const has = (id, k) => !!(k === 'tight' ? board(id).shelfSize === 3 : board(id)[k]);
ok('ch 12-13 (111-130): sleeping only', B.boards.filter((b) => b.boardId >= 111 && b.boardId <= 130).every((b) => b.sleep && !b.yarn && !b.catnip && !b.shelfSize));
ok('ch 14 (131-140): yarn only', B.boards.filter((b) => b.boardId >= 131 && b.boardId <= 140).every((b) => b.yarn && !b.sleep && !b.catnip && !b.shelfSize));
ok('ch 15 (141-150): yarn + sleeping', B.boards.filter((b) => b.boardId >= 141 && b.boardId <= 150).every((b) => b.yarn && b.sleep && !b.catnip));
ok('ch 16 (151-160): catnip only', B.boards.filter((b) => b.boardId >= 151 && b.boardId <= 160).every((b) => b.catnip === 2 && !b.yarn && !b.sleep && !b.shelfSize));
ok('ch 17 (161-170): catnip with sleeping/yarn', B.boards.filter((b) => b.boardId >= 161 && b.boardId <= 170).every((b) => b.catnip === 2 && (b.sleep || b.yarn) && !b.shelfSize));
ok('tight shelf first appears at 171', B.boards.filter((b) => b.shelfSize).every((b) => b.boardId >= 171) && has(171, 'tight'));
ok('ch 20-22: sleeping + yarn + catnip on every board', B.boards.filter((b) => b.boardId >= 191).every((b) => b.sleep && b.yarn && b.catnip));
ok('board 220 uses all four mechanics', ['sleep', 'yarn', 'catnip', 'tight'].every((k) => has(220, k)));
eq('mechanic intro boards', B.boards.filter((b) => b.mechIntro).map((b) => [b.boardId, b.mechIntro]), [[111, 'sleep'], [131, 'yarn'], [151, 'catnip'], [171, 'tight']]);
ok('positions 1 and 6 of each new chapter are breathers (not Hard)', B.chapters.filter((c) => c.n >= 12).every((c) => !board(c.from).hard && !board(c.from + 5).hard));

// ---- sleeping cats
{
  const g = game(111);
  const sleepers = []; for (let i = 0; i < g.geom.n; i++) if (g.sleep[i]) sleepers.push(i);
  eq('board 111 has 3 sleeping cats', sleepers.length, 3);
  ok('sleepers start face-down', sleepers.every((i) => g.isHidden(i)));
  let woke = -1, wokeAt = -1;
  for (let s = 0; s < g.solution.length && woke < 0; s++) { g.tap(g.solution[s]); const w = sleepers.find((i) => g.present[i] && g.isFree(i)); if (w != null) { woke = w; wokeAt = s; } }
  ok('a sleeper wakes the moment it is free', woke >= 0 && !g.isHidden(woke));
  g.undo();
  ok('undo re-covers it and it falls asleep again', g.isHidden(woke));
  ok('hidden is derived: never a free face-down cat', (() => { for (let i = 0; i < g.geom.n; i++) if (g.isHidden(i) && g.isFree(i)) return false; return true; })());
}

// ---- yarn
{
  const g = game(131);
  const yarn = []; for (let i = 0; i < g.geom.n; i++) if (g.yarn[i]) yarn.push(i);
  eq('board 131 has 2 yarn cats', yarn.length, 2);
  let tested = false;
  for (let s = 0; s < g.solution.length && !tested; s++) {
    const y = yarn.find((i) => g.present[i] && g.isFree(i) && g.yarnLeft(i) > 0 && !g.yarnLoose());
    if (y != null) {
      ok('free yarn cat with matches left cannot be tapped', !g.canTap(y) && g.tap(y) === null);
      const before = g.yarnLeft(y), m0 = g.moves;
      let t = s; while (g.yarnLeft(y) > 0 && t < g.solution.length) { g.tap(g.solution[t]); t++; }
      ok('counter falls with each match and unwraps at 0', g.yarnLeft(y) === 0 && g.moves - m0 === before && g.canTap(y));
      g.undo();
      ok('undo re-wraps it', g.yarnLeft(y) === 1);
      tested = true;
    }
    g.tap(g.solution[s]);
  }
  ok('found a wrapped free yarn cat to test', tested);
}
{ // loosening: every free cat wrapped -> the yarn loosens (no soft-lock)
  const lay = { layoutId: 't', tiles: [[0, 0, 0], [4, 0, 0], [8, 0, 0], [12, 0, 0]] };
  const b = { boardId: 9001, seed: 7, cats: ['tuxedo', 'calico'], copies: { tuxedo: 2, calico: 2 }, bonusSets: [], yarn: { count: 4, max: 3 } };
  const g = new C.Game(lay, b, { faces: ['tuxedo', 'calico', 'tuxedo', 'calico'], mech: { sleep: [], yarn: [[0, 2], [1, 2], [2, 2], [3, 2]] } });
  ok('all free cats wrapped -> loose, every one tappable', g.yarnLoose() && g.legalTaps().length === 4);
  const r = solveMechStart(g);
  ok('solver plays through loosened yarn', r.solved === true);
  const g2 = new C.Game(lay, b, { faces: ['tuxedo', 'calico', 'tuxedo', 'calico'], mech: { sleep: [], yarn: [[0, 1], [1, 1]] } });
  ok('an unwrapped free cat exists -> wrapped ones stay locked', !g2.yarnLoose() && !g2.canTap(0) && g2.canTap(2));
}
function solveMechStart(g) { return C.solveMech(g.geom, g.faces, g.present, g.solveOpts({ rank: null })); }

// ---- catnip wildcards
const flat = (n) => ({ layoutId: 'flat' + n, tiles: Array.from({ length: n }, (_, k) => [k * 4, 0, 0]) });
const nipBoard = { boardId: 9002, seed: 3, cats: ['tuxedo', 'calico'], copies: { tuxedo: 2, calico: 2 }, bonusSets: [], catnip: 2 };
const nipFaces = ['catnip', 'tuxedo', 'calico', 'catnip', 'tuxedo', 'calico'];
const nipGame = () => new C.Game(flat(6), nipBoard, { faces: nipFaces, mech: { sleep: [], yarn: [] } });
{
  const g = nipGame();
  g.tap(1); g.tap(2); // shelf: tuxedo, calico
  const r = g.tap(0);  // catnip takes the OLDEST shelf cat (tuxedo)
  ok('catnip takes the oldest shelf cat', r.broke && r.partner === 1 && g.tray.join() === '2');
  eq('other catnip now plays as that cat', [r.bound, g.keyOf(3)], ['tuxedo', 'tuxedo']);
  ok('bound catnip matches the leftover tuxedo', (() => { g.tap(4); const q = g.tap(3); return q.broke && q.partner === 4; })());
  g.tap(5); ok('board clears, parity intact', g.isWon());
  while (g.canUndo) g.undo();
  eq('undo restores binding and shelf', [g.nipBind, g.tray, g.remaining, g.moves], [null, [], 6, 0]);
}
{
  const g = nipGame();
  g.tap(0); // catnip on an empty shelf waits
  eq('catnip waits on an empty shelf', g.tray, [0]);
  const r = g.tap(2); // next cat pairs with it
  ok('next cat pairs with the waiting catnip', r.broke && r.partner === 0 && g.nipBind === 'calico' && g.keyOf(3) === 'calico');
  g.undo(); g.undo();
  g.tap(0); const q = g.tap(3);
  ok('two catnips match each other', q.broke && g.nipBind === C.NIP_DONE && g.tray.length === 0);
}
{ // random play on every catnip board: parity can never strand a cat
  let bad = 0, steps = 0;
  const rnd = ((a) => () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; })(99);
  for (const b of B.boards.filter((x) => x.catnip)) {
    for (let run = 0; run < 3; run++) {
      const g = new C.Game(LAY[b.layoutId], b);
      let local = 0;
      while (g.remaining && local++ < 3000) {
        if (g.over) { g.revive(); continue; } // keep playing through full shelves to reach catnip moments
        const legal = g.legalTaps(); if (!legal.length) { bad++; break; }
        g.tap(legal[Math.floor(rnd() * legal.length)]); steps++;
        const cnt = new Map(); let wild = 0;
        for (let i = 0; i < g.geom.n; i++) if (g.present[i] || g.tray.includes(i)) { const k = g.keyOf(i); if (k === C.WILD) wild++; else cnt.set(k, (cnt.get(k) || 0) + 1); }
        let odd = 0; for (const v of cnt.values()) odd += v & 1;
        if (odd > wild || (wild - odd) % 2) { bad++; break; }
      }
    }
  }
  ok('catnip parity invariant over ' + steps + ' random taps (with revives) on all catnip boards', bad === 0 && steps > 10000);
}

// ---- tight shelf
{
  const g = game(171);
  eq('board 171: 3 slots, at most 2 waiting', [g.slots, g.hold], [3, 2]);
  const seen = new Set(); const taps = [];
  for (const i of g.legalTaps()) { const k = g.keyOf(i); if (!seen.has(k)) { seen.add(k); taps.push(i); } if (taps.length === 3) break; }
  g.tap(taps[0]); g.tap(taps[1]);
  ok('2 unmatched cats: still playing', !g.over);
  g.tap(taps[2]);
  ok('3rd unmatched cat ends the round', g.over && g.isStuck());
  const back = g.revive();
  ok('revive returns all 3 and play goes on', back.length === 3 && !g.over && g.tray.length === 0);
  const h = game(171).hint({ maxNodes: 60000 });
  ok('hint on a tight board is proven with hold 2', h && h.safe === true);
}

// ---- save / restore / shuffle / finish on mechanics boards
{
  const id = 220, g = game(id);
  for (let s = 0; s < 70; s++) g.tap(g.solution[s]);
  const s = JSON.parse(JSON.stringify(g.serialize()));
  const r = C.Game.restore(LAY[board(id).layoutId], board(id), s);
  eq('restore keeps board, shelf, matches, catnip binding, yarn and sleep spots', [Array.from(r.present), r.tray, r.moves, r.nipBind, Array.from(r.yarn), Array.from(r.sleep)], [Array.from(g.present), g.tray, g.moves, g.nipBind, Array.from(g.yarn), Array.from(g.sleep)]);
  const yarn0 = Array.from(r.yarn).join(), sleep0 = Array.from(r.sleep).join(), faces0 = r.faces.slice();
  ok('shuffle on board 220 finds a proven re-deal', r.shuffle());
  ok('shuffle keeps yarn and sleep spots', Array.from(r.yarn).join() === yarn0 && Array.from(r.sleep).join() === sleep0);
  ok('after shuffle the board is still clearable', r.isSolvable(200000) === true);
  r.undo();
  eq('undo of shuffle restores faces', r.faces, faces0);
  // play the line to the end, using auto-finish when it lights up
  const f = game(id); let used = false;
  for (const t of f.solution) { if (f.canAutoFinish()) { for (const u of f.autoFinishTaps()) f.tap(u); used = true; break; } f.tap(t); }
  ok('auto-finish clears a mechanics board', used && f.isWon());
}
{ // first tap on every mechanic intro board: the hint is proven safe
  for (const id of [111, 131, 151, 171, 220]) { const h = game(id).hint({ maxNodes: 60000 }); ok('hint safe at the start of board ' + id, h && h.safe === true); }
}
console.log(failed ? '\n' + failed + ' failed' : '\nall mechanics tests ok');
process.exit(failed ? 1 : 0);
