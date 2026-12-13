#!/usr/bin/env node
'use strict';
/* Headless Chrome check of the v5.6 board mechanics on desktop (1280x800) and mobile (390x844, touch):
   intro boards 111/131/151/171 and board 220; taps, sleeping reveal, yarn unlock, catnip match, tight shelf,
   undo, hint, shuffle, zero console errors. Run from repo root: node tools/test-ui-mechanics.js [shotsDir]
   Needs google-chrome. */
const { spawn } = require('child_process');
const fs = require('fs'), http = require('http'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
const shots = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(require('os').tmpdir(), 'purrjong-ui-')));
fs.mkdirSync(shots, { recursive: true });
const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || '/').split('?')[0]);
  if (u === '/blank-seed') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>seed</title>'); }
  if (/\.(m4a|mp3|ogg|wav)$/i.test(u)) { res.writeHead(200, { 'content-type': 'audio/mp4', 'content-length': 0 }); return res.end(); }
  let f = path.join(root, u === '/' ? '/index.html' : u);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fetchJson = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); };
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.p = new Map(); this.on = [];
    ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && this.p.has(m.id)) { const q = this.p.get(m.id); this.p.delete(m.id); m.error ? q.rej(new Error(JSON.stringify(m.error))) : q.res(m.result); } else if (m.method) this.on.forEach((f) => f(m)); }; }
  send(method, params) { const id = ++this.id; return new Promise((res, rej) => { this.p.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text); return r.result && r.result.value; }
}
const results = []; const errors = [];
function check(name, ok, info) { results.push({ name, ok: !!ok, info }); console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || info === undefined ? '' : ' ' + JSON.stringify(info))); }

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-ui-'));
  const port = 9231;
  const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio', '--user-data-dir=' + prof, '--remote-debugging-port=' + port, 'about:blank'], { stdio: 'ignore' });
  try {
    let page;
    for (let i = 0; i < 60 && !page; i++) { try { page = (await fetchJson('http://127.0.0.1:' + port + '/json/list')).find((t) => t.type === 'page'); } catch (e) {} if (!page) await wait(150); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    const cdp = new Cdp(ws);
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Log.enable');
    let ctx = '';
    cdp.on.push((m) => {
      if (m.method === 'Runtime.exceptionThrown') errors.push(ctx + ' exception: ' + (m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text));
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(ctx + ' console.error: ' + m.params.args.map((a) => a.value || a.description).join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url || '')) errors.push(ctx + ' log: ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
    });
    const shot = async (name) => { const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(s.data, 'base64')); };
    const idle = async () => { for (let i = 0; i < 100; i++) { if (await cdp.eval('!!(window.__purr && !__purr.busy)')) return; await wait(60); } };
    const click = async (sel) => {
      const p = await cdp.eval('(() => { const e = ' + sel + '; if (!e) return null; e.scrollIntoView({block:"nearest"}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
      if (!p) throw new Error('no element ' + sel);
      if (mobile) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
      else { await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 }); await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 }); }
      await wait(80); await idle();
    };
    const tapTile = (i) => click('__purr.els[' + i + ']');
    const closeTips = async () => { for (let k = 0; k < 4 && await cdp.eval('!!__purr.tipOpen'); k++) { await cdp.eval('__purr.closeTip()'); await wait(250); } };
    const open = async (n, extra) => {
      await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage' });
      if (n === 111 && !(extra || '').includes('raw')) { // a real player arriving at 111: boards 1-110 cleared, older tips already seen
        await cdp.send('Page.navigate', { url: origin + '/blank-seed' }); await wait(300);
        await cdp.eval('(() => { const c = {}, s = {}; for (let i = 1; i <= 110; i++) { c[i] = true; s[i] = 2; } localStorage.setItem("purrjong.v2", JSON.stringify({ v: 4, fish: 500, hints: 2, shuffles: 1, cleared: c, stars: s, best: {}, album: {}, daily: {}, rares: {}, rareState: { pity: 0, last: null }, tipsSeen: { shelf3: true, undim: true, hard: true, seasons: true, lucky: true, rare: true, blocked: true, warn: true }, howtoSeen: true, settings: { showBlocked: false, marks: false, motion: true, sound: false, music: false, sfxVol: 0.7, musicVol: 0.3, haptics: false, track: "rotate", trackIdx: 0, unlockAll: false }, current: null, coachDone: { 1: true, 2: true, 3: true } })); })()');
      }
      await cdp.send('Page.navigate', { url: origin + '/index.html?board=' + n + '&unlockall&fresh&noads' + (extra || '') });
      for (let i = 0; i < 100; i++) { await wait(100); if (await cdp.eval('!!(window.__purr && __purr.game && __purr.board && __purr.board.boardId === ' + n + ')').catch(() => false)) break; }
      await wait(700); await idle();
    };
    // play the generator line one step at a time (the board is untouched so it is still valid)
    const step = async (k) => { await closeTips(); const t = await cdp.eval('__purr.game.solution[' + k + ']'); const b = await cdp.eval('__purr.game.taps'); await tapTile(t); if (await cdp.eval('__purr.game.taps') === b) { console.log('  (tap ignored', ctx, 'k', k, 'tile', t, await cdp.eval('JSON.stringify({tip: __purr.tipOpen && String(__purr.tipOpen).slice(0,40), present: __purr.game.present[' + t + '], free: __purr.game.isFree(' + t + '), can: __purr.game.canTap(' + t + '), busy: __purr.busy, over: __purr.game.over})') + ')'); } return t; };
    var mobile = false;
    for (const vp of [{ tag: 'desktop', w: 1280, h: 800, m: false, s: 1 }, { tag: 'mobile', w: 390, h: 844, m: true, s: 2 }]) {
      mobile = vp.m;
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: vp.s, mobile: vp.m });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: vp.m, maxTouchPoints: vp.m ? 5 : 1 });
      const T = (s) => vp.tag + ': ' + s;

      // ---- 111 sleeping intro
      ctx = T('111'); await open(111, '');
            for (let q = 0; q < 30 && await cdp.eval('__purr.tipOpen !== "sleep"'); q++) { if (await cdp.eval('!!__purr.tipOpen')) { console.log('  other tip first:', await cdp.eval('__purr.tipOpen')); await cdp.eval('__purr.closeTip()'); } await wait(200); }
      check(T('111 intro callout: New: Sleeping cats card'), await cdp.eval('__purr.tipOpen === "sleep" && /New/.test(document.body.innerText)'), await cdp.eval('String(__purr.tipOpen)'));
      await shot(vp.tag + '-111-intro'); await closeTips();
      const sl = await cdp.eval('(() => { const g = __purr.game, o = []; for (let i = 0; i < g.geom.n; i++) if (g.isHidden(i)) o.push(i); return { ids: o, dom: o.every((i) => __purr.els[i].classList.contains("sleeping")), n: document.querySelectorAll(".tile.sleeping").length }; })()');
      check(T('111 sleeping cats drawn face-down'), sl.ids.length === 3 && sl.dom && sl.n === 3, sl);
      check(T('111 mechanic chip row shows Sleeping'), await cdp.eval('!document.getElementById("mechRow").hidden && !!document.querySelector(".mech-chip.mc-sleep")'));
      await shot(vp.tag + '-111-board');
      let woke = -1;
      for (let k = 0; k < 60 && woke < 0; k++) { await step(k); woke = await cdp.eval('(() => { const ids = ' + JSON.stringify(sl.ids) + '; for (const i of ids) if (__purr.game.present[i] && !__purr.game.isHidden(i)) return i; return -1; })()'); }
      await wait(500);
      check(T('111 sleeper wakes (flip) when uncovered'), woke >= 0 && await cdp.eval('!__purr.els[' + woke + '].classList.contains("sleeping")'), woke);
      await shot(vp.tag + '-111-woke');
      await click('document.getElementById("btnUndo")'); await wait(300);
      check(T('111 Undo button puts it back to sleep'), await cdp.eval('__purr.els[' + woke + '].classList.contains("sleeping") && __purr.game.isHidden(' + woke + ')'));
      const th = await cdp.eval('__purr.game.taps');
      await click('document.getElementById("btnHint")'); await wait(400);
      check(T('111 Hint marks a tile that is not asleep'), await cdp.eval('(() => { const h = __purr.hintMarks; const b = (h && (h.board || h.tiles)) || []; const arr = Array.isArray(b) ? b : Array.from(b || []); return arr.length > 0 && arr.every((i) => !__purr.game.isHidden(i)); })()'), await cdp.eval('JSON.stringify(__purr.hintMarks)'));
      await shot(vp.tag + '-111-hint');

      // ---- 131 yarn intro
      ctx = T('131'); await open(131);
      check(T('131 intro callout mentions yarn'), await cdp.eval('!!__purr.tipOpen && /yarn/i.test(document.body.innerText)'));
      await shot(vp.tag + '-131-intro'); await closeTips();
      const yn = await cdp.eval('(() => { const g = __purr.game, o = []; for (let i = 0; i < g.geom.n; i++) if (g.yarn[i]) o.push(i); return o; })()');
      check(T('131 yarn cats wrapped with counters'), yn.length === 2 && await cdp.eval(JSON.stringify(yn) + '.every((i) => __purr.els[i].classList.contains("yarned") && /\\d/.test(__purr.els[i].querySelector(".yarn").textContent))'), yn);
      await shot(vp.tag + '-131-board');
      let locked = -1, k = 0;
      for (; k < 60 && locked < 0; k++) { locked = await cdp.eval('(() => { const g = __purr.game; for (const i of ' + JSON.stringify(yn) + ') if (g.present[i] && g.isFree(i) && g.yarnLocked(i)) return i; return -1; })()'); if (locked < 0) await step(k); }
      if (locked >= 0) {
        const t0 = await cdp.eval('__purr.game.taps'); await tapTile(locked); await wait(300);
        check(T('131 tapping a wrapped cat does nothing (wiggle/tip)'), await cdp.eval('__purr.game.taps') === t0 && await cdp.eval('__purr.game.present[' + locked + ']'));
        await shot(vp.tag + '-131-locked'); await closeTips();
        k--; // the loop advanced k past the step we did not take
        for (let g = 0; g < 40 && await cdp.eval('__purr.game.yarnLocked(' + locked + ')'); g++) { await step(k); k++; }
        await wait(600);
        check(T('131 yarn unwraps after enough matches'), await cdp.eval('!__purr.game.yarnLocked(' + locked + ') && !__purr.els[' + locked + '].classList.contains("yarned")'));
        await shot(vp.tag + '-131-unwrapped');
        await click('document.getElementById("btnUndo")'); await wait(300);
      } else check(T('131 found a free wrapped yarn cat'), false);
      await click('document.getElementById("btnShuffle")'); await wait(900); await closeTips();
      check(T('131 shuffle keeps yarn spots wrapped'), await cdp.eval(JSON.stringify(yn) + '.every((i) => !__purr.game.present[i] || __purr.game.yarn[i] > 0)'));

      // ---- 151 catnip intro
      ctx = T('151'); await open(151);
      check(T('151 intro callout mentions catnip'), await cdp.eval('!!__purr.tipOpen && /catnip/i.test(document.body.innerText)'));
      await shot(vp.tag + '-151-intro'); await closeTips();
      check(T('151 two catnip tiles drawn'), await cdp.eval('document.querySelectorAll(".tile.catnip").length') === 2);
      let bound = false;
      for (let s = 0; s < 80 && !bound; s++) { await step(s); bound = await cdp.eval('!!__purr.game.nipBind'); }
      await wait(600);
      const nb = await cdp.eval('(() => { const g = __purr.game; return { bind: g.nipBind, badge: document.querySelectorAll(".nip-bound").length, shelf: g.tray.length, over: g.over }; })()');
      check(T('151 catnip match: pair cleared, other catnip shows its cat badge'), bound && (nb.bind === '*gone' || nb.badge >= 1) && !nb.over, nb);
      await shot(vp.tag + '-151-bound');
      await click('document.getElementById("btnUndo")'); await wait(400);
      check(T('151 undo un-binds the catnip'), await cdp.eval('!__purr.game.nipBind && document.querySelectorAll(".nip-bound").length === 0'));

      // ---- 171 tight shelf intro
      ctx = T('171'); await open(171);
      check(T('171 intro callout mentions tight shelf'), await cdp.eval('!!__purr.tipOpen && /tight|3 (spots|slots)/i.test(document.body.innerText)'));
      await shot(vp.tag + '-171-intro'); await closeTips();
      const sh = await cdp.eval('({ slots: document.querySelectorAll("#slots .slot").length, tight: document.getElementById("shelf").classList.contains("tight"), gs: __purr.game.slots })');
      check(T('171 shelf has 3 slots, tight style'), sh.slots === 3 && sh.tight && sh.gs === 3, sh);
      for (let s = 0; s < 6; s++) await step(s);
      await shot(vp.tag + '-171-board');
      await click('document.getElementById("btnHint")'); await wait(300);
      check(T('171 hint works on tight shelf'), await cdp.eval('!!__purr.hintMarks'));

      // ---- 220 finale
      ctx = T('220'); await open(220); await closeTips();
      const fin = await cdp.eval('({ chips: [...document.querySelectorAll(".mech-chip")].map((c) => c.dataset.mech), slots: __purr.game.slots, n: __purr.game.geom.n, sleep: document.querySelectorAll(".tile.sleeping").length, yarn: document.querySelectorAll(".tile.yarned").length, nip: document.querySelectorAll(".tile.catnip").length })');
      check(T('220 Nine Lives Throne: 4 mechanic chips, 160 tiles, 3 slots'), fin.chips.length === 4 && fin.n === 160 && fin.slots === 3 && fin.nip === 2 && fin.sleep > 0 && fin.yarn > 0, fin);
      await shot(vp.tag + '-220-board');
      await click('.mech-chip.mc-catnip'.replace(/.*/, 'document.querySelector(".mech-chip.mc-catnip")')); await wait(300);
      check(T('220 tapping a chip re-opens its how-to card'), await cdp.eval('!!__purr.tipOpen'));
      await shot(vp.tag + '-220-chip'); await closeTips();
      for (let s = 0; s < 10; s++) await step(s);
      const f0 = await cdp.eval('JSON.stringify(__purr.game.faces)');
      await click('document.getElementById("btnShuffle")'); await wait(1200); await closeTips();
      check(T('220 shuffle re-deals and stays clearable'), await cdp.eval('JSON.stringify(__purr.game.faces)') !== f0 && await cdp.eval('__purr.game.isSolvable(150000) === true'));
      await shot(vp.tag + '-220-shuffled');
      await click('document.getElementById("btnUndo")'); await wait(400);
      check(T('220 undo of shuffle restores the deal'), await cdp.eval('JSON.stringify(__purr.game.faces)') === f0);
      await click('document.getElementById("btnHint")'); await wait(400);
      check(T('220 hint works'), await cdp.eval('!!__purr.hintMarks'));
    }
    check('zero console errors / exceptions', errors.length === 0, errors.slice(0, 10));
    ws.close();
  } catch (e) { console.error('ERROR', e && e.stack || e); results.push({ name: 'run', ok: false }); }
  finally { chrome.kill('SIGTERM'); server.close(); }
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad ? '\n' + bad + ' failed' : '\nall ' + results.length + ' UI checks ok');
  process.exit(bad ? 1 : 0);
})();
