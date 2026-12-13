/* Purrjong browser prototype UI. Rules live in core.js; this file is view + persistence + juice.
   v4: Vita-style shelf play (tap a free cat onto a 4-slot shelf; two matching cats break), Vita-style undo,
   synthesized SFX + offline-rendered music (src/audio.js), haptics (src/haptics.js).
   v5.6: board mechanics on boards 111-220 (sleeping cats, yarn-wrapped cats, catnip wildcards, tight-shelf boards).
   The rules live in core.js; this file draws them, explains each once, and shows a chip row for the active ones. */
(function () {
  'use strict';
  const D = window.PURRJONG_DATA, C = window.PurrjongCore;
  const LAYOUTS = Object.fromEntries(D.layouts.layouts.map((l) => [l.layoutId, l]));
  const BOARDS = D.boards.boards;
  const CATS = Object.fromEntries(D.cats.cats.map((c) => [c.id, c]));
  const SUIT_LETTER = { garden: 'G', teahouse: 'T', nightmarket: 'N', festival: 'F', grove: 'B', pond: 'K', blossom: 'H', snowy: 'Y', moonlit: 'M' };
  const RS = window.PurrRares;
  const PG = window.PurrProgress; // v5.4 level locks (src/progress.js)
  const MZ = window.PurrMonetize, MCFG = D.monetize || { interstitial: { enabled: false }, rewarded: { placements: {} }, products: [] };
  // v5 chapters: boards 1-30 become chapters 1-3 (their old scenes); chapters 4-8 are boards 31-80; chapters 9-11 (boards 81-110) revisit the night market, grove and moon scenes.
  // v5.5.1: boards 1–80 stay open for everyone; board 81 opens after 80 is cleared (see src/progress.js).
  const CHAPTERS = D.boards.chapters || [{ n: 1, id: 'garden', name: 'Tea Garden', scene: 'garden', from: 1, to: BOARDS.length, newCats: [] }];
  const chapterOf = (id) => CHAPTERS.find((c) => id >= c.from && id <= c.to) || CHAPTERS[0];
  const SCENES = ['garden', 'teahouse', 'nightmarket', 'grove', 'pond', 'blossom', 'snowy', 'moonlit'];
  // per-suit tile numbers for helper marks (suit letter + index within the suit)
  const SUIT_NUM = {};
  for (const c of D.cats.cats) if (c.suit) { SUIT_NUM[c.suit] = SUIT_NUM[c.suit] || []; SUIT_NUM[c.suit].push(c.id); }
  const $ = (id) => document.getElementById(id);
  const app = $('app');
  const params = new URLSearchParams(location.search);
  const STORE = 'purrjong.v2';
  // Older keys we still read (the live game has only ever written purrjong.v2; these are a safety net).
  const STORE_LEGACY = ['purrjong.v1', 'purrjong', 'purrjong.profile'];
  const noSave = params.has('fresh');
  // Economy v3 ("harder" retune): help is scarce. See README "Fish economy".
  const HELP_COST = 60;          // fish per hint or shuffle once the free stock is gone
  const UNDO_FREE = 3;           // free undos per board
  const UNDO_COST = 15;          // fish per undo after that
  const REVIVE_COST = 60;        // fish per revive after the free one on each board (native: rewarded ad)
  const PAY = { clear: 8, noHelp: 4, chainMax: 3, daily: 12 };
  const DIM_UNTIL = 5;           // blocked tiles are dimmed on boards 1-5 unless the player opts in
  const PROFILE_VERSION = 4;
  const A = window.PurrAudio || { play() {}, set() {}, unlock() {}, startMusic() {}, stopMusic() {} };
  const H = window.PurrHaptics || { fire() {}, set() {} };

  // ---------------------------------------------------------------- profile + save
  const defaults = () => ({ v: PROFILE_VERSION, fish: 20, hints: 1, shuffles: 1, cleared: {}, stars: {}, best: {}, album: {}, daily: {}, rares: {}, rareState: { pity: 0, last: null }, tipsSeen: {}, howtoSeen: false, monetize: MZ.freshState(), settings: { showBlocked: false, marks: false, motion: false, sound: true, music: true, sfxVol: 0.7, musicVol: 0.3, haptics: true, track: 'rotate', trackIdx: 0, unlockAll: false }, current: null, coachDone: {} });
  let migratedNote = '';
  let loadFailed = false; // if a save exists but cannot be parsed, never overwrite it with a blank profile
  let needsPersist = false; // loaded from a legacy key, or cleared was rebuilt from stars/best
  function readRawSave() {
    if (typeof localStorage === 'undefined') return { raw: null, key: null };
    for (const key of [STORE].concat(STORE_LEGACY)) {
      try {
        const raw = localStorage.getItem(key);
        if (raw) return { raw, key };
      } catch (e) { /* private mode, etc. */ }
    }
    return { raw: null, key: null };
  }
  // Stars and best times are only written on a win, same as cleared; use them if cleared was missing.
  function recoverCleared(p) {
    p.cleared = p.cleared || {};
    for (const src of [p.stars, p.best]) {
      if (!src || typeof src !== 'object') continue;
      for (const k of Object.keys(src)) if (Number(k) >= 1 && src[k]) p.cleared[k] = p.cleared[k] || true;
    }
    return p;
  }
  let P = (function load() {
    if (noSave) return defaults();
    const found = readRawSave();
    if (!found.raw) return defaults();
    try {
      const s = JSON.parse(found.raw);
      if (!s || typeof s !== 'object') throw new Error('save is not an object');
      const p = Object.assign(defaults(), s);
      p.settings = Object.assign(defaults().settings, s.settings || {});
      p.stars = p.stars || {};
      // v5 (rare cats): new fields default safely on older saves; nothing else changes
      p.rares = p.rares || {}; p.rareState = Object.assign({ pity: 0, last: null }, p.rareState || {});
      p.tipsSeen = p.tipsSeen || {}; p.howtoSeen = !!p.howtoSeen; // v5.1 onboarding: older saves see the intro before board 1
      p.monetize = MZ.normalize(s.monetize); // v5.3: purchases + ad pacing (older saves: nothing owned, fresh pacing)
      if ((s.v || 0) < 3) {
        // v3 retune: boards were re-dealt (old mid-board saves no longer fit) and help got scarce.
        p.hints = Math.min(p.hints, 1); p.shuffles = Math.min(p.shuffles, 1); p.fish = Math.min(p.fish, HELP_COST);
        delete p.settings.dim; p.settings.showBlocked = false;
      }
      if ((s.v || 0) < PROFILE_VERSION) {
        // v4 shelf play: boards re-dealt for the tray (mid-board saves dropped). Cleared boards, stars,
        // album, fish and stock are kept. Sound was opt-in before; it now has music + SFX on by default.
        p.current = null;
        p.settings.sound = true; p.settings.music = true;
        p.v = PROFILE_VERSION;
        migratedNote = 'New: the cat shelf! Boards were re-dealt for shelf play. Your cleared boards and stars are kept.';
      }
      if (p.current && (!p.current.state || p.current.state.v !== 2)) p.current = null; // pre-tray save shape
      const before = Object.keys(p.cleared || {}).length;
      recoverCleared(p);
      if (found.key !== STORE || Object.keys(p.cleared).length > before) needsPersist = true;
      return p;
    } catch (e) {
      // Keep the raw bytes under a sidecar key and refuse to save over them.
      loadFailed = true;
      try { localStorage.setItem(STORE + '.broken', found.raw); } catch (e2) { /* ignore */ }
      return defaults();
    }
  })();
  function save() {
    if (loadFailed) return; // do not replace an unreadable existing save with a fresh blank profile
    if (P.monetize) MZ.touch(P.monetize, Date.now());
    if (!noSave) try { localStorage.setItem(STORE, JSON.stringify(P)); } catch (e) { /* ignore */ }
  }
  // ---- v5.3 monetization (src/monetize.js, data/monetize.json): mock providers on the web, real SDKs natively
  P.monetize = MZ.normalize(P.monetize);
  MZ.startSession(P.monetize, MCFG, Date.now());
  const MON = MZ.createMonetization({
    config: MCFG, state: () => P.monetize, save: () => save(), noAds: params.has('noads'), speed: params.has('adfast') ? 0.06 : 1,
    onAdStart: () => { clockTick(); try { A.stopMusic(true); } catch (e) { /* */ } },
    onAdEnd: () => { clockTick(); try { if (P.settings.music) A.startMusic(); } catch (e) { /* */ } },
  });
  // ---- v5.5.1 level locks: boards 1–80 always open; 81+ open when the previous board is cleared (src/progress.js)
  const DEV_OK = !!MCFG.testMode || params.has('dev');
  const unlockAll = () => params.has('unlockall') || (DEV_OK && !!P.settings.unlockAll);
  const lockOpts = () => ({ unlockAll: unlockAll(), total: BOARDS.length });
  const boardOpen = (id) => PG.isUnlocked(P.cleared, id, lockOpts());
  const dailyOpen = () => PG.dailyUnlocked(P.cleared, P.daily, lockOpts());
  let justUnlocked = null; // board opened by the last win: animated on the win card, then once on the board list
  const LOCK_SVG = '<svg class="padlock" viewBox="0 0 24 24" aria-hidden="true"><path class="shackle" d="M7.6 11.2V8.3a4.4 4.4 0 0 1 8.8 0v2.9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><rect x="4.4" y="10.6" width="15.2" height="11" rx="3.2" fill="currentColor"/><circle cx="12" cy="15.4" r="1.7" fill="#FFFBF2"/><path d="M12 16.4v2.3" stroke="#FFFBF2" stroke-width="1.7" stroke-linecap="round"/></svg>';
  /** A locked thing was tapped: gentle wiggle, a soft haptic and a toast that says what opens it. */
  function lockedNudge(el, msg) {
    sfx('blocked'); buzz('blocked'); toast(msg, 2200);
    if (el && el.animate && !RM()) el.animate([{ transform: 'none' }, { transform: 'translateX(-5px) rotate(-1.5deg)' }, { transform: 'translateX(5px) rotate(1.5deg)' }, { transform: 'translateX(-3px) rotate(-1deg)' }, { transform: 'translateX(2px)' }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
  }
  /** Dimming blocked tiles makes boards much easier: tutorial boards only, or by choice. */
  function dimOn() {
    if (P.settings.showBlocked) return true;
    return !!(board && !board.isDaily && board.boardId <= DIM_UNTIL);
  }
  const mqReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  /** Reduced motion: the in-game setting or the system preference. */
  const RM = () => !!P.settings.motion || mqReduce.matches;
  function applySettings() {
    app.classList.toggle('dim', dimOn());
    app.classList.toggle('marks', !!P.settings.marks);
    app.classList.toggle('reduce-motion', RM());
    $('optBlocked').checked = !!P.settings.showBlocked; $('optMarks').checked = !!P.settings.marks; $('optMotion').checked = !!P.settings.motion;
    $('optSound').checked = !!P.settings.sound; $('optMusic').checked = !!P.settings.music; $('optHaptics').checked = !!P.settings.haptics;
    $('volSound').value = Math.round((P.settings.sfxVol == null ? 0.7 : P.settings.sfxVol) * 100);
    $('volMusic').value = Math.round((P.settings.musicVol == null ? 0.3 : P.settings.musicVol) * 100);
    $('volSound').disabled = !P.settings.sound; $('volMusic').disabled = !P.settings.music;
    const hn = $('optHapticsNote');
    if (hn) hn.textContent = H.supported ? 'Taps, matches and a full shelf' : 'Not available in this browser';
    A.set({ sound: !!P.settings.sound, music: !!P.settings.music, sfxVol: P.settings.sfxVol == null ? 0.7 : P.settings.sfxVol, musicVol: P.settings.musicVol == null ? 0.3 : P.settings.musicVol, track: P.settings.track || 'rotate', trackIdx: P.settings.trackIdx | 0 });
    const ot = $('optTrack');
    if (ot) {
      if (!ot.options.length) ot.innerHTML = '<option value="rotate">Rotate all</option>' + (A.tracks || []).map((t) => `<option value="${t.id}">${t.name}</option>`).join('');
      ot.value = P.settings.track || 'rotate'; ot.disabled = !P.settings.music;
      trackNote();
    }
    H.set(!!P.settings.haptics);
    const note = $('optBlockedNote');
    if (note) note.textContent = (board && !board.isDaily && board.boardId <= DIM_UNTIL && !P.settings.showBlocked) ? `Shown on boards 1–${DIM_UNTIL} while you learn` : 'Off by default from board 6: harder';
  }
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', () => applySettings());

  // ---------------------------------------------------------------- sound + haptics (src/audio.js, src/haptics.js)
  const sfx = (name, arg) => A.play(name, arg);
  function trackNote() {
    const n = $('optTrackNote'); if (!n) return;
    const id = A.current, t = (A.tracks || []).find((x) => x.id === id);
    n.textContent = t ? `Now playing: ${t.name}` : (P.settings.track === 'rotate' || !P.settings.track ? 'A new track each level' : '');
  }
  A.onTrack = (idx) => { P.settings.trackIdx = idx; save(); trackNote(); };
  const buzz = (name) => H.fire(name);
  // iOS only plays the switch tick inside a user gesture. WebKit forwards a gesture to timers started within
  // it (up to ~1 s), so when the shelf is idle the tap handler schedules the land / break / full / win ticks
  // for the moment the animation reaches them, instead of firing them later from animation callbacks.
  const pre = { full: -1, win: false };
  const buzzLater = (name, ms) => { if (ms <= 0) buzz(name); else setTimeout(() => buzz(name), ms); };
  // iOS needs the AudioContext started inside a real gesture: touchend / click / pointerup (not pointerdown)
  const unlockAudio = () => { A.unlock(); if (P.settings.music) A.startMusic(); };
  for (const ev of ['touchend', 'pointerup', 'click', 'keydown']) document.addEventListener(ev, unlockAudio, { capture: true, passive: true });

  // ---------------------------------------------------------------- scenes + ambient petals
  function setScene(id) {
    const el = $('scene'); if (!el) return;
    el.classList.remove(...SCENES);
    if (SCENES.includes(id) && id !== 'garden') el.classList.add(id);
  }
  function sceneForBoard(b) {
    if (b && b.scene) return b.scene;
    if (!b) return 'garden';
    if (typeof b.boardId === 'number') return chapterOf(b.boardId).scene;
    if (b.boardId >= 20) return 'nightmarket';
    if (b.boardId >= 10) return 'teahouse';
    return 'garden';
  }
  function startAmbience() {
    const a = $('ambience'); if (!a || P.settings.motion) { if (a) a.innerHTML = ''; return; }
    if (a.childElementCount) return;
    for (let i = 0; i < 8; i++) {
      const d = document.createElement('div'); d.className = 'drift';
      d.innerHTML = '<svg viewBox="-8 -8 16 16"><path d="M0,6 C-6,2 -6,-5 -2.5,-7 L0,-4.5 L2.5,-7 C6,-5 6,2 0,6 Z" fill="#F2B8C2" stroke="#2B2A28" stroke-width=".7" stroke-opacity=".35"/></svg>';
      d.style.left = (8 + Math.random() * 84) + '%';
      d.style.animationDuration = (10 + Math.random() * 14) + 's';
      d.style.animationDelay = (Math.random() * 10) + 's';
      d.style.setProperty('--dx', (Math.random() * 60 - 30) + 'px');
      d.style.setProperty('--r', (Math.random() * 400 - 200) + 'deg');
      a.appendChild(d);
    }
  }

  function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dailyBoardDef() {
    // Mid-size seeded daily from the board 12–19 layout pool (68–92 tiles)
    const pool = BOARDS.filter((b) => b.boardId >= 12 && b.boardId <= 19);
    const key = todayKey();
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
    const base = pool[Math.abs(h) % pool.length];
    const seed = (Math.abs(h) >>> 0) ^ 0xD41A2026;
    return Object.assign({}, base, {
      boardId: 'daily',
      name: 'Daily',
      seed,
      trapDensity: 0.7,
      hard: false,
      introduces: 'Daily puzzle',
      tip: 'Same board worldwide today. Three free undos.',
      isDaily: true,
    });
  }

  // ---------------------------------------------------------------- helpers
  const art = (face) => (face === C.NIP ? 'art/catnip.svg' : `art/cats/${face}.svg`);
  /** Art for a match key (a bound catnip plays as this): a cat id, or a bonus set shown by its first member. */
  const keyArt = (k) => art(C.BONUS_SETS[k] ? C.BONUS_SETS[k][0] : k);
  const keyName = (k) => (C.BONUS_SETS[k] ? (k === 'seasons' ? 'any Season cat' : 'any Lucky cat') : ((CATS[k] || {}).name || k));
  let toastTimer = 0;
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms || 2200);
  }
  // Tips live in the header (over the board title), never over the board, so they can't hide a hinted cat.
  let tipTimer = 0;
  function tip(msg, ms) {
    const t = $('tip'); t.textContent = msg; t.classList.add('show');
    t.parentElement.classList.add('tipping');
    clearTimeout(tipTimer); tipTimer = setTimeout(hideTip, ms || 3500);
  }
  function hideTip() { clearTimeout(tipTimer); const t = $('tip'); t.classList.remove('show'); t.parentElement.classList.remove('tipping'); }
  function show(name) { for (const s of ['home', 'album', 'play']) $(s).hidden = s !== name; $('fly').hidden = name !== 'play'; }
  function purse() { return `<span>🐟 ${P.fish}</span>`; }
  function markFor(face) {
    const c = CATS[face]; if (!c) return '';
    if (c.bonusSet) return c.bonusSet === 'seasons' ? 'S' : 'L';
    if (c.rarity) return '★';
    return (SUIT_LETTER[c.suit] || '') + ((SUIT_NUM[c.suit] || []).indexOf(c.id) + 1);
  }

  // ---------------------------------------------------------------- home
  function shapeSVG(l) {
    const sx = 1, sy = 4 / 3;
    let r = '';
    for (const [x, y, z] of l.tiles) {
      const fill = ['#CFE3D6', '#8FC0AB', '#5E9C86', '#3F7563'][z] || '#3F7563';
      r += `<rect x="${x * sx - z * 0.35 + 0.1}" y="${y * sy - z * 0.35 + 0.1}" width="${2 * sx - 0.2}" height="${2 * sy - 0.2}" rx="0.3" fill="${fill}" stroke="#2B2A28" stroke-opacity=".35" stroke-width=".12"/>`;
    }
    return `<svg class="shape" viewBox="-0.8 -0.8 ${l.width * sx + 1.6} ${l.height * sy + 1.6}" preserveAspectRatio="xMidYMid meet">${r}</svg>`;
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function boardCard(b, next) {
    const l = LAYOUTS[b.layoutId];
    if (!boardOpen(b.boardId)) {
      // locked: padlock, dimmed + blurred layout preview, no stats
      return `<button class="bcard locked" data-board="${b.boardId}" data-locked="1" aria-label="Board ${b.boardId}, locked. ${PG.lockReason(b.boardId)}">
        <div class="num">${b.boardId}</div><div class="lock-prev">${shapeSVG(l)}</div><span class="lock-badge">${LOCK_SVG}</span><div class="nm">Locked</div></button>`;
    }
    const opening = justUnlocked === b.boardId;
    const cleared = P.cleared[b.boardId];
    const inProgress = P.current && P.current.boardId === b.boardId;
    const lucky = (b.bonusSets || []).includes('lucky');
    const seasons = (b.bonusSets || []).includes('seasons');
    const bonusLabel = lucky ? ' + Lucky' : seasons ? ' + Seasons' : '';
    const st = (P.stars && P.stars[b.boardId]) || 0;
    const bt = P.best && P.best[b.boardId];
    // one status pill, never two: a board in progress says Resume (even a cleared one being replayed), else Next
    const badge = inProgress ? '<span class="bpill resume">▶ Resume</span>' : !cleared && b.boardId === next ? '<span class="bpill">Next</span>' : '';
    return `<button class="bcard${seasons ? ' seasons' : ''}${lucky ? ' lucky' : ''}${cleared ? ' done' : ''}${!cleared && b.boardId === next ? ' is-next' : ''}${opening ? ' unlocking' : ''}" data-board="${b.boardId}">
        ${opening ? `<span class="lock-pop" aria-hidden="true">${LOCK_SVG}</span>` : ''}${cleared ? '<div class="mini-seal">Cleared</div>' : ''}
        <div class="num">${b.boardId}</div>${shapeSVG(l)}<div class="nm">${l.name}</div>
        <div class="meta">${plural(l.tileCount, 'tile')} · ${plural(l.layers, 'layer')}${bonusLabel}</div>${mechIcons(b)}${cleared || b.hard || badge ? `<div class="bfoot">${badge}${cleared ? `<span class="stars" aria-label="${st} of 3 stars">${starStr(st)}</span>` : ''}${b.hard ? '<span class="hard-badge">Hard</span>' : ''}</div>` : ''}${bt ? `<div class="btime" aria-label="Best time ${fmtTime(bt)}">⏱ ${fmtTime(bt)}</div>` : ''}</button>`;
  }
  /** v5.6 mechanic chips (board cards, the play screen): only boards that use them show any. */
  const MECHS = [
    { id: 'tight', on: (b) => C.boardSlots(b) < C.TRAY_SLOTS, ico: '🧺', name: 'Tight shelf', short: 'Tight Shelf · 3 slots' },
    { id: 'sleep', on: (b) => !!b.sleep, ico: '💤', name: 'Sleeping cats', short: 'Sleeping' },
    { id: 'yarn', on: (b) => !!b.yarn, ico: '🧶', name: 'Yarn-wrapped cats', short: 'Yarn' },
    { id: 'catnip', on: (b) => !!b.catnip, ico: '🌿', name: 'Catnip wildcards', short: 'Catnip' },
  ];
  const boardMechs = (b) => (b ? MECHS.filter((m) => m.on(b)) : []);
  function mechIcons(b) {
    const ms = boardMechs(b);
    return ms.length ? `<div class="mech-icons" aria-label="${ms.map((m) => m.name).join(', ')}">${ms.map((m) => `<i class="mi mi-${m.id}" title="${m.name}">${m.ico}</i>`).join('')}</div>` : '';
  }
  function albumTotals() {
    const metAll = params.has('albumAll');
    const commons = D.cats.cats.filter((c) => !c.rarity), rares = D.cats.cats.filter((c) => c.rarity);
    return {
      common: commons.filter((c) => metAll || (P.album[c.id] || 0) > 0).length, commonTotal: commons.length,
      rare: rares.filter((c) => metAll || (P.rares[c.id] || 0) > 0).length, rareTotal: rares.length,
    };
  }
  function renderHome() {
    const next = homeTarget().id;
    const curCh = chapterOf(next || BOARDS.length);
    setScene(curCh.scene);
    startAmbience();
    $('purseHome').innerHTML = purse();
    const clearedCount = Object.keys(P.cleared).filter((k) => String(k) !== 'daily' && P.cleared[k]).length;
    renderHero(next, curCh);
    $('boardGrid').innerHTML = CHAPTERS.map((ch) => {
      const bs = BOARDS.filter((b) => b.boardId >= ch.from && b.boardId <= ch.to);
      const done = bs.filter((b) => P.cleared[b.boardId]).length;
      const stars = bs.reduce((a, b) => a + ((P.stars && P.stars[b.boardId]) || 0), 0);
      const lk = PG.chapterLock(ch, P.cleared, lockOpts());
      // locked chapters tease their cats as blurred silhouettes only (never a met face or a name)
      const cats = (ch.newCats || []).map((id) => `<img src="${art(id)}" alt="" class="${!lk.locked && (P.album[id] || 0) > 0 ? '' : 'unmet'}">`).join('');
      const fresh = !lk.locked && ch.n >= 4 && done === 0;
      const opening = justUnlocked != null && justUnlocked === ch.from;
      return `<section class="chapter${lk.locked ? ' is-locked' : ''}" id="chapter-${ch.n}" data-chapter="${ch.n}">
        <header class="chap chap-${ch.scene}${lk.locked ? ' locked' : ''}${opening ? ' opening' : ''}" style="--scene:url('${new URL(`art/scenes/${ch.scene}.svg`, location.href).href}')">
          <div class="chap-body"><small>Chapter ${ch.n}${fresh ? ' <i class="chap-new">New</i>' : ''}</small><b>${ch.name}</b>${ch.mechNote ? `<i class="chap-mech">${ch.mechNote}</i>` : ''}
          ${lk.locked ? `<span class="chap-lock">${LOCK_SVG}Unlocks after Board ${lk.after}</span>` : `<span>Boards ${ch.from}–${ch.to} · ${done}/${bs.length} cleared · <em>★ ${stars}/${bs.length * 3}</em></span>`}</div>
          ${cats ? `<div class="chap-cats${lk.locked ? ' locked' : ''}" aria-label="${lk.locked ? 'Cats you will meet in this chapter' : 'New cats'}">${cats}</div>` : ''}
          ${lk.locked ? '' : `<div class="chap-bar"><i style="width:${Math.round((done / bs.length) * 100)}%"></i></div>`}
        </header>
        <div class="chap-grid">${bs.map((b) => boardCard(b, next)).join('')}</div></section>`;
    }).join('');
    const tot = albumTotals();
    $('albumCount').textContent = `${tot.common}/${tot.commonTotal} · ★${tot.rare}`;
    // the hero's Play button continues where you are, so home opens at the top (no pinned chapter label to go stale)
    const sc = $('homeScroll'); if (sc) sc.scrollTop = 0;
    // a board the last win opened: scroll it into view, padlock pops open and the card brightens (once)
    if (justUnlocked != null) {
      const el = $('boardGrid').querySelector(`[data-board="${justUnlocked}"]`);
      justUnlocked = null;
      if (el) {
        requestAnimationFrame(() => { try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* */ } });
        setTimeout(() => { sfx('star', 4); buzz('match'); }, RM() ? 0 : 520);
      }
    }
    // Daily: opens after board 6 (PG.DAILY_AFTER, see src/progress.js); before that a locked teaser card
    const dailyBtn = $('btnDaily');
    if (dailyBtn) {
      const unlocked = dailyOpen();
      dailyBtn.hidden = false;
      dailyBtn.classList.toggle('locked', !unlocked);
      dailyBtn.dataset.locked = unlocked ? '' : '1';
      if (!unlocked) {
        const d = new Date();
        $('dailyMon').textContent = d.toLocaleString('en-US', { month: 'short' }).toUpperCase();
        $('dailyDay').textContent = String(d.getDate());
        $('dailyLabel').textContent = "Today's puzzle";
        $('dailyMeta').textContent = `Unlocks after Board ${PG.DAILY_AFTER}`;
        dailyBtn.querySelector('.daily-go').innerHTML = LOCK_SVG;
        dailyBtn.classList.remove('done');
      } else {
        const key = todayKey();
        const done = !!(P.daily && P.daily[key]);
        dailyBtn.classList.toggle('done', done);
        const d = new Date();
        $('dailyMon').textContent = d.toLocaleString('en-US', { month: 'short' }).toUpperCase();
        $('dailyDay').textContent = done ? '✓' : String(d.getDate());
        $('dailyLabel').textContent = done ? 'Daily cleared!' : "Today's puzzle";
        $('dailyMeta').textContent = done ? 'A new one tomorrow · replay for fun' : `Same board for everyone · +${PAY.daily} bonus fish`;
        dailyBtn.querySelector('.daily-go').textContent = P.current && P.current.isDaily ? 'Resume' : done ? 'Replay' : 'Play';
      }
    }
  }
  /** Home hero: the current chapter's scene, and one big button that continues (resume, else the next board). */
  function homeTarget() {
    // v5.5.1: the first board unlocked by progress that isn't cleared yet (resumed if it's the board in progress).
    // The developer "Unlock all boards" override doesn't move it: it follows real progress.
    const t = PG.playTarget(P.cleared, BOARDS.length);
    if (P.current && !P.current.isDaily && P.current.boardId === t.id) return { id: t.id, resume: true };
    return t.replay ? { id: t.id, replay: true } : { id: t.id };
  }
  function renderHero(next, curCh) {
    const t = homeTarget();
    const b = t.daily ? null : BOARDS.find((x) => x.boardId === t.id), ch = b ? chapterOf(b.boardId) : curCh;
    $('heroScene').style.setProperty('--hero-scene', `url('${new URL(`art/scenes/${ch.scene}.svg`, location.href).href}')`);
    $('hero').dataset.scene = ch.scene;
    $('playLabel').textContent = t.daily ? "Resume today's Daily" : t.resume ? `Resume Board ${t.id}` : t.replay ? `Replay Board ${t.id}` : `Play Board ${t.id}`;
    $('playMeta').textContent = t.daily ? 'Pick up where you left off' : `${LAYOUTS[b.layoutId].name} · Chapter ${ch.n}: ${ch.name}${b.hard ? ' · Hard' : ''}`;
    $('btnPlay').classList.toggle('resume', !!(t.resume || t.daily));
  }
  $('boardGrid').addEventListener('click', (e) => {
    const c = e.target.closest('[data-board]'); if (!c) return;
    const id = Number(c.dataset.board);
    if (!boardOpen(id)) { lockedNudge(c, PG.lockReason(id)); return; }
    startBoard(id);
  });

  function starStr(n) { return '<b>' + '★'.repeat(n) + '</b>' + '☆'.repeat(3 - n); }
  /** 3 = no hints, shuffles or undos; 2 = no hints or shuffles; 1 = cleared. */
  function starsFor(cur) { return cur.usedHelp ? 1 : cur.usedUndo ? 2 : 3; }

  // ---------------------------------------------------------------- album
  function renderAlbum() {
    const metAll = params.has('albumAll');
    // v5.4 locks: a group whose first board is still locked shows sealed cards ("Unlocks after Board N"), not hints
    const firstBoardOf = (set) => (BOARDS.find((b) => (b.bonusSets || []).includes(set)) || {}).boardId;
    const suits = (D.cats.suits || []).map((x) => [x.name + (x.chapter ? ` · Chapter ${x.chapter}` : ''), (c) => c.suit === x.id, x.chapter ? (CHAPTERS.find((ch) => ch.n === x.chapter) || {}).from : null]);
    const groups = suits.concat([['Seasons', (c) => c.bonusSet === 'seasons', firstBoardOf('seasons')], ['Lucky', (c) => c.bonusSet === 'lucky', firstBoardOf('lucky')]]);
    let html = groups.map(([name, f, from]) => {
      const cs = D.cats.cats.filter(f);
      const n = cs.filter((c) => metAll || (P.album[c.id] || 0) > 0).length;
      const sealed = !metAll && from > 1 && !boardOpen(from) && n === 0;
      return `<h4${sealed ? ' class="sealed-h"' : ''}>${name} ${sealed ? `<small class="lock-note">${LOCK_SVG}Unlocks after Board ${from - 1}</small>` : `<small>${n}/${cs.length}</small>`}</h4><div class="album-grid">${cs.map((c) => {
        const k = P.album[c.id] || 0; const isMet = k > 0 || metAll;
        if (sealed) return `<div class="acard locked sealed"><img src="${art(c.id)}" alt=""><div><b>???</b><small>Unlocks after Board ${from - 1}.</small></div></div>`;
        return `<div class="acard${isMet ? '' : ' locked'}"><img src="${art(c.id)}" alt=""><div><b>${isMet ? c.name : '???'}</b><small>${isMet ? c.bio : 'Match this cat to meet them.'}</small>${isMet ? `<span class="stamp">● met${k >= 50 ? ' ● 50' : ''}${k >= 200 ? ' ● 200' : ''}</span>` : ''}</div></div>`;
      }).join('')}</div>`;
    }).join('');
    // Rare cats: collection hunt. Undiscovered ones show as silhouettes with their tier.
    const tiers = (D.cats.rarities || []).slice().reverse();
    const rareCats = D.cats.cats.filter((c) => c.rarity);
    const found = rareCats.filter((c) => metAll || (P.rares[c.id] || 0) > 0).length;
    const odds = RS ? RS.odds({}) : null;
    const raresSealed = !metAll && RS && !boardOpen(RS.FIRST_BOARD);
    html = `<div class="rare-head"><h4>Rare cats <small>${found}/${rareCats.length} found</small></h4>
      <p>Rare cats sometimes sneak onto a board (from board 4). Match one to collect it.${odds ? ` Odds per board: Rare ${Math.round(odds.rare * 100)}% · Epic ${Math.round(odds.epic * 100)}% · Legendary ${Math.round(odds.legendary * 100)}%, a bit more on Hard boards and the longer you go without one.` : ''}</p></div>` +
      tiers.map((t) => {
        const cs = rareCats.filter((c) => c.rarity === t.id);
        return `<h5 class="tier-h tier-${t.id}">${t.name}</h5><div class="album-grid rare-grid">${cs.map((c) => {
          const k = P.rares[c.id] || 0, isMet = k > 0 || metAll;
          return `<div class="acard rcard tier-${c.rarity}${isMet ? '' : ' locked'}${!isMet && raresSealed ? ' sealed' : ''}"><img src="${art(c.id)}" alt=""><div><i class="tier-chip">${t.name}</i><b>${isMet ? c.name : '?'}</b><small>${isMet ? c.bio : raresSealed ? `Rare cats appear from Board ${RS.FIRST_BOARD}. Beat Board ${RS.FIRST_BOARD - 1} first.` : 'Not found yet. Keep playing!'}</small>${isMet ? `<span class="stamp">Matched ×${k}</span>` : ''}</div></div>`;
        }).join('')}</div>`;
      }).join('') + html;
    $('albumList').innerHTML = html;
    const tot = albumTotals();
    $('albumMet').textContent = `${tot.common}/${tot.commonTotal} cats · ${tot.rare}/${tot.rareTotal} rare`;
  }

  // ---------------------------------------------------------------- play state
  let game = null, board = null, layout = null, els = [], M = null, busy = false;
  let lastMatchAt = 0, combo = 0, blockedTipShown = false, coachStage = 0, warnedAt = -1, startGen = 0;
  // ---- collectible rare cats: a cosmetic skin over one cat of the board (src/rares.js). Rules never see it.
  let rare = null; // { id, tier, base } for the current board
  const skin = (face) => (rare && face === rare.base ? rare.id : face);
  const isRareFace = (face) => !!(rare && face === rare.base);
  function rollRare(keep) {
    if (!RS) return null;
    const force = params.get('rare');
    if (force) return RS.roll(board, game.faces, P.rareState, Math.random, { force });
    if (keep) return keep.rare; // Retry keeps this board's roll (no re-roll fishing, no lost rare)
    if (P.monetize.pendingRare > 0 && RS.eligible(board)) { // Starter Pack: a guaranteed rare, one you don't have yet if possible
      const pool = RS.ROSTER.rare.filter((id) => !((P.rares[id] || 0) > 0)), list = pool.length ? pool : RS.ROSTER.rare;
      const got = RS.roll(board, game.faces, P.rareState, Math.random, { force: list[Math.floor(Math.random() * list.length)] });
      if (got) { P.monetize.pendingRare--; RS.afterRoll(P.rareState, board, got); return got; }
    }
    const got = RS.roll(board, game.faces, P.rareState, Math.random);
    RS.afterRoll(P.rareState, board, got);
    return got;
  }
  const hiddenBoard = new Set();  // present in the rules but drawn elsewhere (flying back from the shelf)
  const lifted = new Set();       // tapped, waiting in the animation queue (drawn lifted on the board)

  // motion tokens: one easing family, consistent timings (ms)
  const EASE = { out: 'cubic-bezier(.22, 1, .36, 1)', inOut: 'cubic-bezier(.65, 0, .35, 1)', spring: 'cubic-bezier(.34, 1.56, .64, 1)', in: 'cubic-bezier(.55, 0, 1, .45)' };
  const T = { fly: 300, slide: 210, land: 170, squash: 90, pop: 210, back: 300, enter: 380 };
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** WAAPI with a promise that always settles (also when cancelled or when animations are off). */
  function anim(el, frames, opts) {
    if (!el.animate) return Promise.resolve();
    const a = el.animate(frames, opts);
    // watchdog: never let a stalled animation (backgrounded tab, iOS quirks) block the queue or the sheets
    const max = ((opts && opts.duration) || 0) + ((opts && opts.delay) || 0) + 400;
    return Promise.race([a.finished.then(() => a, () => a), wait(max).then(() => a)]);
  }

  // ---------------------------------------------------------------- board timer
  // Active play time only: starts at the first tap, pauses while the app is hidden, a sheet is open or the
  // board is not on screen. Stored in P.current.ms so a resumed board keeps its clock. Real local time only:
  // no fake percentiles or leaderboards (that is the native Game Center plan, see README).
  let clockAt = null;
  const fmtTime = (ms, tenths) => {
    const t = Math.max(0, ms || 0), s = Math.floor(t / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    const base = (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
    return tenths ? base + '.' + Math.floor((t % 1000) / 100) : base;
  };
  function clockRunning() {
    return !!(game && board && P.current && !$('play').hidden && !document.hidden && $('win').hidden
      && $('deadSheet').hidden && $('setSheet').hidden && $('fishSheet').hidden && $('offerSheet').hidden && $('storeSheet').hidden && !MON.showing && $('howto').hidden && $('tipCard').hidden && !game.isWon() && !game.over && (game.taps > 0 || P.current.ms > 0));
  }
  function clockTick() {
    const now = performance.now(), run = clockRunning();
    if (run && clockAt != null && P.current) { const d = Math.min(1000, Math.max(0, now - clockAt)); P.current.ms = (P.current.ms || 0) + d; MZ.addPlay(P.monetize, d); }
    clockAt = run ? now : null;
    const el = $('timer');
    if (el && P.current) {
      el.textContent = fmtTime(P.current.ms);
      el.classList.toggle('paused', !run && (P.current.ms || 0) > 0);
      const best = !board || board.isDaily ? null : (P.best || {})[board.boardId];
      el.title = best ? 'Best ' + fmtTime(best, true) : 'Board time';
    }
  }
  setInterval(clockTick, 250);
  document.addEventListener('visibilitychange', () => { clockTick(); if (document.hidden && P.current) save(); });
  window.addEventListener('pagehide', () => { clockTick(); if (P.current) save(); });

  function startBoard(id, opts) {
    opts = opts || {};
    // v5.4 guard for every way into a board: cards, Play, Next, Resume, Daily, deep links / URL params, test hooks
    const gate = PG.canStart(id === 'daily' || opts.daily ? 'daily' : Number(id), P, lockOpts());
    if (!gate.ok) {
      toast(gate.reason, 2600); // no haptic here: deep links / Resume run without a tap (taps on locked cards buzz via lockedNudge)
      if (!board || $('play').hidden) { board = null; resetFly(); renderHome(); show('home'); }
      return false;
    }
    if (justUnlocked != null && justUnlocked === Number(id)) justUnlocked = null; // played it: no "new" animation later
    resetFly();
    pre.full = -1; pre.win = false;
    if (id === 'daily' || opts.daily) board = dailyBoardDef();
    else board = BOARDS.find((b) => b.boardId === id) || BOARDS[0];
    layout = LAYOUTS[board.layoutId];
    setScene(sceneForBoard(board));
    startAmbience();
    const prevCur = P.current;
    let freshRare = false;
    if (!opts.restart && P.current && P.current.boardId === board.boardId && P.current.state && P.current.state.v === 2 && P.current.state.faces && P.current.state.faces.length === layout.tiles.length) {
      game = C.Game.restore(layout, board, P.current.state);
      if (P.current.undoFree == null) P.current.undoFree = UNDO_FREE;
      // resume: the same rare is still there after a reload
      rare = RS && RS.validSaved(P.current.rare, game.faces) ? P.current.rare : null;
    } else {
      game = new C.Game(layout, board);
      if (!opts.restart || opts.daily) A.nextTrack(); // playlist: every new level starts the next track (Retry keeps it)
      const keep = opts.restart && prevCur && prevCur.boardId === board.boardId && prevCur.rareRolled ? { rare: RS && RS.validSaved(prevCur.rare, game.faces) ? prevCur.rare : null } : null;
      rare = rollRare(keep);
      freshRare = !!rare;
      P.current = { boardId: board.boardId, ms: 0, state: game.serialize(), usedHelp: false, usedUndo: false, chains: 0, undoFree: UNDO_FREE, isDaily: !!board.isDaily, rare: rare || null, rareRolled: true, newRares: [] };
    }
    hintMarks = null; coachI = -1;
    busy = false; combo = 0; lastMatchAt = 0; blockedTipShown = false; coachStage = 0; warnedAt = -1;
    hiddenBoard.clear(); lifted.clear();
    $('boardLabel').innerHTML = board.isDaily ? (`Daily · ` + todayKey()) : (`Board ${board.boardId} · ${layout.name}${board.hard ? ' <span class="hard-pill">Hard</span>' : ''}`);
    applySettings();
    show('play');
    hideSheets(); $('win').hidden = true;
    clockAt = null; clockTick();
    setupShelf();
    buildBoard();
    refresh();
    renderTrayInstant();
    save();
    if (game.taps === 0) boardEntry();
    resetTips();
    // first time ever (or an older save reaching board 1): the How to Play intro comes first
    if (!noTips && !P.howtoSeen && !board.isDaily && board.boardId === 1) openHowto();
    const sg = ++startGen;
    afterIntro(() => {
      if (sg !== startGen) return;
      const cards = boardStartTips();
      // boards 1-3 teach with the coach paw: its header text replaces the board tip (no duplicate text)
      const coachWill = !noTips && !board.isDaily && game.taps === 0 && board.boardId <= 3 && !(P.coachDone && P.coachDone[board.boardId]);
      if (board.tip && game.taps === 0 && !coachWill && !cards.includes('undim')) tip(board.tip, 4800);
      if (rare && (freshRare || game.taps === 0) && !cards.includes('rare')) setTimeout(() => toast(`✨ Something ${RS.TIERS[rare.tier].name.toLowerCase()} is hiding on this board…`, 2600), board.tip && game.taps === 0 ? 900 : 300);
      if (!board.isDaily && game.taps === 0) setTimeout(() => { if (sg === startGen) requestAnimationFrame(maybeCoach); }, RM() ? 0 : 520);
      if (cards.length) setTimeout(() => { if (sg === startGen) cards.forEach((k) => tipCard(k)); }, RM() ? 60 : 760);
    });
    if (game.isStuck()) setTimeout(showDead, 300);
    return true;
  }

  /** Smooth board entry: tiles settle in layer by layer (transform/opacity only). */
  function boardEntry() {
    if (RM()) return;
    els.forEach((e, i) => {
      const p = game.geom.pos[i];
      const delay = Math.min(520, p.z * 110 + (p.y * 9 + p.x * 4) * (els.length > 60 ? 0.6 : 1));
      anim(e, [{ opacity: 0, transform: 'translateY(-16px) scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: T.enter, delay, easing: EASE.out, fill: 'backwards' });
    });
    anim($('shelf'), [{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: EASE.out }); // opacity only: slot rects stay exact
  }

  // Coach paw and hint paw are attached to the tile elements themselves (children of .tile), so they move with
  // the tile, survive no stale coordinates, and are rebuilt with the board on resize.
  const PAW_SVG = '<svg viewBox="0 0 48 48"><ellipse cx="24" cy="30" rx="10" ry="8.5"/><circle cx="10" cy="18" r="4.5"/><circle cx="18" cy="11" r="4.5"/><circle cx="30" cy="11" r="4.5"/><circle cx="38" cy="18" r="4.5"/></svg>';
  let coachI = -1;
  /** Lift a free cat above its neighbours for a highlight. Never lifts a blocked cat: drawn over the cat on top
   *  of it, a buried cat would look tappable (the 5.1 "tap a covered tile" bug). */
  function raise(e, on) {
    if (on) { const i = els.indexOf(e); if (i < 0 || !game || !game.isFree(i)) { e.style.zIndex = e.dataset.z0 || ''; return; } e.style.zIndex = String(60000 + (Number(e.dataset.z0) || 0)); }
    else e.style.zIndex = e.dataset.z0 || '';
  }
  let coachU = -1; // the stuck cat a board 2-3 coach step explains (ringed, never lifted, never pawed)
  function hideCoach() {
    const e = coachI >= 0 && els[coachI];
    if (e) { e.classList.remove('coach-target'); const p = e.querySelector('.coach-paw'); if (p) p.remove(); if (!e.classList.contains('hint')) raise(e, false); }
    const u = coachU >= 0 && els[coachU];
    if (u) u.classList.remove('coach-under');
    coachI = -1; coachU = -1;
  }
  /**
   * Boards 1-3 teach with a paw. Every paw target comes from the live core state (game.coachTarget) and is a
   * free cat whose twin is free too when there is one: board 1 a plain free pair, board 2 a free cat beside a
   * boxed-in one, board 3 a free cat sitting on a covered one. The stuck cat only gets a dashed ring.
   */
  const COACH_TEXT = {
    1: 'Tap this free cat: it goes to the shelf. Two matching cats pop!',
    2: 'The dimmed cat is boxed in on both sides. Tap this free cat beside it to open it up.',
    3: 'Cats can stack. Tap this free cat on top to uncover the one under it.',
  };
  function coachPlan() {
    if (!game || !board) return null;
    const id = board.boardId;
    let t = id === 2 ? game.coachTarget('sides') : id === 3 ? game.coachTarget('covered') : null;
    let msg = COACH_TEXT[id];
    if (!t) { t = game.coachTarget('pair'); msg = COACH_TEXT[1]; }
    return t ? { ...t, msg } : null;
  }
  function maybeCoach() {
    if (!board || board.isDaily || board.boardId > 3) return;
    if (P.coachDone && P.coachDone[board.boardId]) return;
    if (game.taps !== 0 || !$('tipCard').hidden) return;
    const t = coachPlan(); if (!t) return;
    coachStage = 1;
    showCoach(t.tile, t.msg, t.blocked);
  }
  function showCoach(i, msg, under) {
    hideCoach();
    if (!game || !game.present[i] || !game.isFree(i)) return; // the paw only ever sits on a cat you can tap right now
    if (msg) tip(msg, 6000);
    const e = els[i]; if (!e) return;
    coachI = i; e.classList.add('coach-target'); raise(e, true);
    const p = document.createElement('div'); p.className = 'coach-paw'; p.innerHTML = PAW_SVG; e.appendChild(p);
    if (under >= 0 && els[under] && game.present[under] && !game.isFree(under)) { coachU = under; els[under].classList.add('coach-under'); }
  }
  function markCoachDone() {
    if (!board || board.isDaily) return;
    if (board.boardId <= 3) { P.coachDone = P.coachDone || {}; P.coachDone[board.boardId] = true; save(); }
    coachStage = 3;
    hideCoach();
  }
  /** After the first coached cat lands on the shelf: point at a free twin, looked up in the live state. */
  function coachTwin(tile) {
    if (!board || board.boardId > 3 || coachStage !== 1) return;
    coachStage = 2;
    const k = game.tray.includes(tile) ? tile : -1;
    const twin = k < 0 ? null : game.legalTaps().find((j) => game.sameKey(j, k));
    if (twin != null) showCoach(twin, 'Now tap its twin: the pair pops!');
    else markCoachDone();
  }

  // ---------------------------------------------------------------- board view
  function computeMetrics() {
    const wrap = $('boardWrap').getBoundingClientRect();
    const Lz = layout.layers, cols = layout.width / 2, rows = layout.height / 2;
    const SH = 0.115, BAND = 0.2; // layer lift per z, tile thickness + shadow (tile.css)
    const twW = (wrap.width - 20) / (cols + (Lz - 1) * SH + BAND);
    const twH = (wrap.height - 16) / (rows * 4 / 3 + (Lz - 1) * SH + BAND);
    const tw = Math.max(28, Math.floor(Math.min(twW, twH, 86)));
    const th = tw * 4 / 3, s = tw * SH;
    return { tw, th, s, hx: tw / 2, hy: th / 2, Lz, W: cols * tw + (Lz - 1) * s + tw * BAND, H: rows * th + (Lz - 1) * s + tw * BAND };
  }
  function place(i) {
    const p = game.geom.pos[i], e = els[i];
    e.style.left = (p.x * M.hx + (M.Lz - 1 - p.z) * M.s) + 'px';
    e.style.top = (p.y * M.hy + (M.Lz - 1 - p.z) * M.s) + 'px';
    e.dataset.z0 = String(p.z * 1000 + p.y * 20 + p.x);
    e.style.zIndex = e.dataset.z0;
    e.style.setProperty('--z', String(p.z));
  }
  let pressI = -1;
  function buildBoard() {
    const b = $('board');
    const ci = coachI, cu = coachU; coachI = -1; coachU = -1;
    b.innerHTML = '';
    b.style.setProperty('--layers', String(layout.layers));
    M = computeMetrics();
    b.style.width = M.W + 'px'; b.style.height = M.H + 'px';
    b.style.setProperty('--tw', M.tw + 'px');
    els = game.geom.pos.map((_, i) => {
      const e = document.createElement('div');
      e.className = 'tile';
      e.style.setProperty('--tw', M.tw + 'px');
      e.innerHTML = `<img alt="" draggable="false"><span class="mark"></span>`;
      // press-down on pointerdown, commit on pointerup: pointerup is a real user gesture on iOS
      // (needed for the haptic tick and the audio unlock) and lets the press read as a physical click.
      e.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        if (busy || !game.present[i] || lifted.has(i)) return;
        if (pressI >= 0 && els[pressI]) els[pressI].classList.remove('press');
        pressI = i; e.classList.add('press');
      });
      e.addEventListener('pointerup', (ev) => {
        if (pressI !== i) return;
        e.classList.remove('press'); pressI = -1;
        if (ev.isTrusted && ev.clientX != null) { // finger slid off the tile: no tap
          const r = e.getBoundingClientRect(), pad = 14;
          if (ev.clientX < r.left - pad || ev.clientX > r.right + pad || ev.clientY < r.top - pad || ev.clientY > r.bottom + pad) return;
        }
        onTap(i);
      });
      e.addEventListener('pointercancel', () => { e.classList.remove('press'); if (pressI === i) pressI = -1; });
      b.appendChild(e);
      return e;
    });
    els.forEach((_, i) => place(i));
    if (ci >= 0 && game.isFree(ci)) showCoach(ci, null, cu); // re-checked live: never re-paw a cat that got covered
  }
  function refresh() {
    const loose = game.mech && game.yarnLoose();
    for (let i = 0; i < els.length; i++) {
      const e = els[i], face = skin(game.faces[i]);
      if (e.dataset.face !== face) {
        e.dataset.face = face;
        e.querySelector('img').src = art(face);
        e.querySelector('.mark').textContent = markFor(face);
        e.classList.toggle('bonus', !!(CATS[face] && CATS[face].bonusSet));
        const tier = (CATS[face] && CATS[face].rarity) || '';
        e.classList.toggle('rare', !!tier); if (tier) e.dataset.tier = tier; else delete e.dataset.tier;
        const gl = e.querySelector('.glint');
        if (tier && !gl) { const g = document.createElement('i'); g.className = 'glint'; e.appendChild(g); } else if (!tier && gl) gl.remove();
        e.setAttribute('aria-label', (CATS[face] || {}).name || face);
      }
      const present = !!game.present[i];
      const drawn = (present && !hiddenBoard.has(i)) || lifted.has(i);
      e.style.display = drawn ? '' : 'none';
      e.style.visibility = '';
      e.classList.toggle('lift', lifted.has(i));
      const free = present && game.isFree(i);
      e.classList.toggle('blocked', present && !free);
      if (game.mech) drawMech(i, e, present, drawn, loose);
    }
    const left = game.remaining, total = game.tileCount;
    $('tilesLeft').textContent = `${left} left`;
    $('progressInk').style.strokeDasharray = `${((total - left) / total) * 100} 100`;
    $('hintBadge').textContent = P.hints > 0 ? P.hints : HELP_COST;
    $('hintBadge').classList.toggle('fish', P.hints <= 0);
    $('shuffleBadge').textContent = P.shuffles > 0 ? P.shuffles : HELP_COST;
    $('shuffleBadge').classList.toggle('fish', P.shuffles <= 0);
    const uf = P.current ? P.current.undoFree : 0;
    $('fishPlay').textContent = P.fish;
    $('undoBadge').textContent = uf > 0 ? uf : UNDO_COST;
    $('undoBadge').classList.toggle('fish', uf <= 0);
    $('btnUndo').disabled = !game.canUndo;
    $('btnFinish').hidden = !game.canAutoFinish() || busy || running;
    const n = game.tray.length;
    $('shelf').classList.toggle('warn', n === game.slots - 1);
    $('shelf').classList.toggle('full', n >= game.slots);
  }
  function persist() { P.current.state = game.serialize(); save(); }
  /** v5.6: shelf slots follow the board (3 on tight-shelf boards) and the chip row lists the board's mechanics. */
  function setupShelf() {
    const n = game.slots, sl = $('slots');
    if (sl.children.length !== n) sl.innerHTML = '<div class="slot"></div>'.repeat(n);
    $('shelf').classList.toggle('tight', n < C.TRAY_SLOTS);
    $('shelf').setAttribute('aria-label', n < C.TRAY_SLOTS ? `Tight shelf, ${n} slots` : 'Shelf');
    const ms = boardMechs(board), row = $('mechRow');
    row.hidden = !ms.length;
    row.innerHTML = ms.map((m) => `<button class="mech-chip mc-${m.id}" data-mech="${m.id}" aria-label="${m.name}: how it works"><i aria-hidden="true">${m.ico}</i>${m.short}</button>`).join('');
  }
  $('mechRow').addEventListener('click', (e) => { const b = e.target.closest('[data-mech]'); if (!b || !game || busy) return; sfx('click'); tipCard(b.dataset.mech, { force: true }); });
  /** v5.6: sleeping blanket, yarn wrap + counter, catnip glow + "plays as" badge, all from the live core state. */
  function drawMech(i, e, present, drawn, loose) {
    const hid = present && game.isHidden(i);
    if (e.classList.contains('sleeping') !== hid) {
      e.classList.toggle('sleeping', hid);
      if (hid && !e.querySelector('.zz')) { const z = document.createElement('i'); z.className = 'zz'; z.setAttribute('aria-hidden', 'true'); z.innerHTML = '<b>z</b><b>z</b><b>z</b>'; e.appendChild(z); }
      if (!hid && e.dataset.mk && drawn && !RM()) anim(e, [{ transform: 'scaleX(.06)', filter: 'brightness(1.2)' }, { transform: 'scaleX(1.04)', offset: 0.7 }, { transform: 'none', filter: 'none' }], { duration: 340, easing: EASE.out });
    }
    if (hid) e.setAttribute('aria-label', 'Sleeping cat');
    const yl = present ? game.yarnLeft(i) : 0;
    let y = e.querySelector('.yarn:not(.unwrap)');
    if (yl > 0) {
      if (!y) { y = document.createElement('i'); y.className = 'yarn'; y.innerHTML = '<b></b>'; e.appendChild(y); }
      const b = y.querySelector('b');
      if (b.textContent !== String(yl)) { if (b.textContent && !RM()) anim(b, [{ transform: 'scale(1.5)' }, { transform: 'none' }], { duration: 260, easing: EASE.spring }); b.textContent = String(yl); }
      y.classList.toggle('loose', !!loose);
      e.classList.add('yarned');
      if (!hid) e.setAttribute('aria-label', `${(CATS[game.faces[i]] || {}).name || 'Cat'}, wrapped in yarn: ${yl} more ${yl === 1 ? 'match' : 'matches'}`);
    } else {
      e.classList.remove('yarned');
      if (y) {
        if (RM() || !drawn || !e.dataset.mk) y.remove();
        else { y.classList.add('unwrap'); anim(y, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.3) rotate(24deg)' }], { duration: 440, easing: EASE.out }).then(() => y.remove()); }
      }
    }
    const isNip = game.faces[i] === C.NIP;
    e.classList.toggle('catnip', isNip);
    const bk = isNip && game.nipBind && game.nipBind !== C.NIP_DONE ? game.nipBind : null;
    let nb = e.querySelector('.nip-bound');
    if (bk) {
      if (!nb) { nb = document.createElement('i'); nb.className = 'nip-bound'; nb.innerHTML = '<img alt="">'; e.appendChild(nb); if (e.dataset.mk && !RM()) anim(nb, [{ transform: 'scale(0)' }, { transform: 'scale(1.2)', offset: 0.7 }, { transform: 'none' }], { duration: 360, easing: EASE.out }); }
      if (nb.dataset.k !== bk) { nb.dataset.k = bk; nb.querySelector('img').src = keyArt(skin(bk)); }
      if (!hid) e.setAttribute('aria-label', `Catnip, now matches ${keyName(bk)}`);
    } else if (nb) nb.remove();
    if (isNip && !bk && !hid) e.setAttribute('aria-label', 'Catnip wildcard');
    e.dataset.mk = '1';
  }

  // ---------------------------------------------------------------- shelf view (fly layer)
  const fly = $('fly');
  let vt = [];          // visual shelf: [{ tile, el, face }] left to right (may lag the rules while animating)
  let slotRects = [];
  function measureSlots() {
    slotRects = Array.from(document.querySelectorAll('#slots .slot')).map((s) => s.getBoundingClientRect());
    return slotRects;
  }
  function slotXY(k, count) {
    const r = slotRects; const n = r.length;
    if (!n) return { x: 0, y: 0 };
    if (count <= n || n < 2) { const q = r[Math.min(k, n - 1)]; return { x: q.left, y: q.top }; }
    const step = (r[n - 1].left - r[0].left) / (count - 1); // overflow (a match into a full shelf): squeeze
    return { x: r[0].left + k * step, y: r[0].top };
  }
  const ttw = () => (slotRects[0] ? slotRects[0].width : 48);
  function makeTrayEl(face) {
    face = skin(face);
    const el = document.createElement('div'); el.className = 'tt';
    const tier = (CATS[face] && CATS[face].rarity) || '';
    const f = document.createElement('div'); f.className = 'tile tface' + (CATS[face] && CATS[face].bonusSet ? ' bonus' : '') + (tier ? ' rare' : '') + (face === C.NIP ? ' catnip' : '');
    if (tier) f.dataset.tier = tier;
    f.style.setProperty('--tw', ttw() + 'px');
    f.innerHTML = `<img alt="" draggable="false" src="${art(face)}"><span class="mark">${markFor(face)}</span>${tier ? '<i class="glint"></i>' : ''}`;
    el.appendChild(f);
    return el;
  }
  const tf = (x, y, s) => `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
  function setXY(entry, x, y, s) { entry.x = x; entry.y = y; entry.s = s; entry.el.style.transform = tf(x, y, s); }
  /** Slide a shelf tile to (x, y, s): transform-only, final value set inline first so nothing flickers at the end. */
  function moveTo(entry, x, y, s, dur, easing) {
    const from = tf(entry.x, entry.y, entry.s);
    setXY(entry, x, y, s);
    if (!dur || from === entry.el.style.transform) return Promise.resolve();
    return anim(entry.el, [{ transform: from }, { transform: entry.el.style.transform }], { duration: dur, easing: easing || EASE.out });
  }
  function layoutShelf(dur, except) {
    const ps = [];
    vt.forEach((e, k) => { if (e === except) return; const p = slotXY(k, vt.length); ps.push(moveTo(e, p.x, p.y, 1, dur)); });
    return Promise.all(ps);
  }
  let gen = 0;          // bumps on every board (re)start: in-flight jobs from an old board bail out
  function resetFly() {
    gen++; Q.length = 0; flushing = false;
    for (const e of vt) e.el.remove();
    vt = [];
    fly.querySelectorAll('.tt, .pt, .ring, .glow').forEach((n) => n.remove());
  }
  /** Draw the shelf from the rules with no animation (board start, restore, resize, after a flush). */
  function renderTrayInstant() {
    measureSlots();
    for (const e of vt) e.el.remove();
    vt = game.tray.map((t) => ({ tile: t, face: game.faces[t], el: makeTrayEl(game.faces[t]) }));
    vt.forEach((e, k) => { const p = slotXY(k, vt.length); setXY(e, p.x, p.y, 1); fly.appendChild(e.el); });
  }
  /** Arc flight between two rects (sampled quadratic Bezier, eased), with a gentle scale swell and tilt. */
  function flyArc(entry, from, to, dur, opts) {
    opts = opts || {};
    const P0 = { x: from.x, y: from.y }, P2 = { x: to.x, y: to.y };
    const up = P2.y < P0.y;
    const P1 = up ? { x: P0.x + (P2.x - P0.x) * 0.18, y: P2.y - 26 } : { x: P2.x + (P0.x - P2.x) * 0.18, y: P0.y - 26 };
    const dir = P2.x >= P0.x ? 1 : -1, N = 14, frames = [];
    for (let k = 0; k <= N; k++) {
      const t = easeOutCubic(k / N), u = 1 - t;
      const x = u * u * P0.x + 2 * u * t * P1.x + t * t * P2.x;
      const y = u * u * P0.y + 2 * u * t * P1.y + t * t * P2.y;
      const s = (from.s + (to.s - from.s) * t) * (1 + 0.07 * Math.sin(Math.PI * t));
      frames.push({ offset: k / N, transform: tf(x, y, s) + ` rotate(${(opts.tilt === false ? 0 : 5 * dir * Math.sin(Math.PI * t)).toFixed(2)}deg)` });
    }
    setXY(entry, to.x, to.y, to.s);
    if (!dur) return Promise.resolve();
    return anim(entry.el, frames, { duration: dur, easing: 'linear' });
  }
  function boardRect(i) { const r = els[i].getBoundingClientRect(); return { x: r.left, y: r.top, s: r.width / ttw() }; }
  async function decoded(el) {
    const img = el.querySelector('img');
    if (img && img.decode) await Promise.race([img.decode().catch(() => {}), wait(60)]);
  }

  // ---------------------------------------------------------------- particles + combo
  const SPARK = '<svg viewBox="-10 -10 20 20"><path d="M0,-9 C1.2,-2 2,-1.2 9,0 C2,1.2 1.2,2 0,9 C-1.2,2 -2,1.2 -9,0 C-2,-1.2 -1.2,-2 0,-9Z" fill="#F4D27A" stroke="#C9A44C" stroke-width=".8"/></svg>';
  const PETAL = '<svg viewBox="-8 -8 16 16"><path d="M0,6 C-6,2 -6,-5 -2.5,-7 L0,-4.5 L2.5,-7 C6,-5 6,2 0,6 Z" fill="#F2B8C2" stroke="#2B2A28" stroke-width=".7" stroke-opacity=".35"/></svg>';
  const PAWP = '<svg viewBox="0 0 24 24"><g fill="#8FC1A9" stroke="#3F7563" stroke-width="1"><ellipse cx="12" cy="15.5" rx="5" ry="4.2"/><circle cx="5.4" cy="9.6" r="2.2"/><circle cx="9.5" cy="5.8" r="2.2"/><circle cx="14.5" cy="5.8" r="2.2"/><circle cx="18.6" cy="9.6" r="2.2"/></g></svg>';
  function burst(x, y, strength, tier) {
    if (RM()) return;
    const n = (tier ? 24 : 13) + Math.min(8, (strength || 1) * 2);
    // soft gold flash + ring behind the particles (transform/opacity only)
    const glow = document.createElement('div'); glow.className = 'glow';
    glow.style.left = x + 'px'; glow.style.top = y + 'px'; fly.appendChild(glow);
    anim(glow, [{ transform: 'scale(.35)', opacity: 0 }, { transform: 'scale(1)', opacity: 0.95, offset: 0.25 }, { transform: 'scale(1.35)', opacity: 0 }], { duration: 460, easing: EASE.out }).then(() => glow.remove());
    const ring = document.createElement('div'); ring.className = 'ring';
    ring.style.left = x + 'px'; ring.style.top = y + 'px'; fly.appendChild(ring);
    anim(ring, [{ transform: 'scale(.3)', opacity: 0.9 }, { transform: 'scale(1.9)', opacity: 0 }], { duration: 460, easing: EASE.out }).then(() => ring.remove());
    for (let k = 0; k < n; k++) {
      const p = document.createElement('div'); p.className = 'pt';
      p.innerHTML = k % 3 === 0 ? SPARK : k % 3 === 1 ? PETAL : PAWP;
      p.style.left = x + 'px'; p.style.top = y + 'px';
      fly.appendChild(p);
      if (tier) p.classList.add('tier-' + tier);
      const a = (k / n) * Math.PI * 2 + Math.random() * 0.45, d = (tier ? 60 : 46) + Math.random() * (tier ? 60 : 38);
      const dx = Math.cos(a) * d * 1.15, dy = Math.sin(a) * d * 0.75 - 6, r = Math.random() * 260 - 130, sc = 0.85 + Math.random() * 0.55;
      anim(p, [
        { transform: 'translate(0,0) scale(.25) rotate(0deg)', opacity: 1 },
        { transform: `translate(${dx * 0.78}px, ${dy * 0.78}px) scale(${sc}) rotate(${r * 0.6}deg)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy + 18}px) scale(${sc * 0.75}) rotate(${r}deg)`, opacity: 0 },
      ], { duration: (tier ? 1000 : 620) + Math.random() * (tier ? 500 : 200), easing: EASE.out }).then(() => p.remove());
    }
    if (tier) { // tier-coloured flash + a second, slower ring of sparkles
      const g2 = document.createElement('div'); g2.className = 'glow rare-glow tier-' + tier;
      g2.style.left = x + 'px'; g2.style.top = y + 'px'; fly.appendChild(g2);
      anim(g2, [{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.6)', opacity: 1, offset: 0.3 }, { transform: 'scale(2.4)', opacity: 0 }], { duration: 1100, easing: EASE.out }).then(() => g2.remove());
      for (let k = 0; k < 10; k++) {
        const p = document.createElement('div'); p.className = 'pt tier-' + tier; p.innerHTML = SPARK;
        p.style.left = x + 'px'; p.style.top = y + 'px'; fly.appendChild(p);
        const a = (k / 10) * Math.PI * 2, d = 90 + Math.random() * 30;
        anim(p, [{ transform: 'translate(0,0) scale(.2)', opacity: 0 }, { transform: `translate(${Math.cos(a) * d * 0.6}px, ${Math.sin(a) * d * 0.5}px) scale(1.3) rotate(90deg)`, opacity: 1, offset: 0.4 },
          { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d * 0.8}px) scale(.4) rotate(220deg)`, opacity: 0 }], { duration: 1500, delay: 120, easing: EASE.out, fill: 'backwards' }).then(() => p.remove());
      }
    }
  }
  /** "RARE: Pearl!" banner under the shelf. */
  function rareBanner(id) {
    const el = $('rareBanner'), c = CATS[id]; if (!el || !c) return;
    el.className = 'rare-banner tier-' + c.rarity;
    el.innerHTML = `<b>${RS.TIERS[c.rarity].name.toUpperCase()}</b> ${c.name}!`;
    const sr = $('shelf').getBoundingClientRect();
    el.style.top = (sr.bottom + 10) + 'px';
    if (RM()) { anim(el, [{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 1800 }); return; }
    // easing per keyframe (an overall easing would squash the hold): pop in, hold ~1.5 s, fade
    anim(el, [{ opacity: 0, transform: 'translate(-50%, -30%) scale(.5)', easing: EASE.out }, { opacity: 1, transform: 'translate(-50%, 0) scale(1.12)', offset: 0.1, easing: EASE.out }, { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: 0.18 },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: 0.86, easing: 'ease-in' }, { opacity: 0, transform: 'translate(-50%, 8%) scale(.96)' }], { duration: 2400 });
  }
  /** First discovery: a "New cat collected!" card pops in the middle of the screen (non-blocking). */
  function newCatCard(id) {
    const c = CATS[id], el = $('newCat'); if (!c || !el) return;
    el.className = 'newcat tier-' + c.rarity; el.hidden = false;
    $('newCatImg').src = art(id); $('newCatTier').textContent = RS.TIERS[c.rarity].name; $('newCatName').textContent = c.name; $('newCatBio').textContent = c.bio;
    const done = () => { el.hidden = true; };
    if (RM()) { anim(el, [{ opacity: 1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: 2600 }).then(done); return; }
    anim(el, [{ opacity: 0, transform: 'translate(-50%, -50%) scale(.4) rotate(-6deg)', easing: EASE.out }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1.08) rotate(2deg)', offset: 0.1, easing: EASE.out },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1) rotate(0)', offset: 0.16 }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.9, easing: 'ease-in' },
      { opacity: 0, transform: 'translate(-50%, -46%) scale(.94)' }], { duration: 3000 }).then(done);
  }
  function showCombo(n, x) {
    // pops just under the shelf (the header above is too tight), over everything else in the fly layer
    const el = $('combo');
    el.textContent = n === 2 ? 'Purrfect!' : `×${n} combo`;
    el.classList.toggle('big', n >= 3);
    const sr = $('shelf').getBoundingClientRect();
    const half = el.offsetWidth / 2 || 60;
    el.style.left = Math.max(half + 8, Math.min(innerWidth - half - 8, x)) + 'px';
    el.style.top = (sr.bottom + 8) + 'px';
    if (RM()) { anim(el, [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 900 }); return; }
    anim(el, [
      { opacity: 0, transform: 'translate(-50%, -40%) scale(.6)' },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1.12)', offset: 0.2 },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: 0.7 },
      { opacity: 0, transform: 'translate(-50%, 10%) scale(.94)' },
    ], { duration: 1000, easing: EASE.out });
  }

  // ---------------------------------------------------------------- animation queue
  // The rules update instantly on every tap (so the board is always tappable); the shelf animation plays
  // job by job. When jobs pile up (fast tapping) each runs faster (down to 0.3x), so the shelf never lags far behind.
  const Q = []; let running = false, flushing = false, idleWaiters = [];
  function enqueue(job) { Q.push(job); if (!running) runQueue(); }
  async function runQueue() {
    running = true; refresh();
    while (Q.length) {
      const job = Q.shift();
      // catch up when taps pile up: 1 pending -> 0.6x, 2-3 -> 0.45x, more -> 0.3x (same curves, just quicker)
      const behind = Q.length, catchUp = behind === 0 ? 1 : behind === 1 ? 0.6 : behind <= 3 ? 0.45 : 0.3;
      const speed = flushing ? 0 : catchUp * (RM() ? 0.01 : 1);
      try { await runJob(job, speed); } catch (e) { console.warn(e); }
    }
    running = false;
    idleWaiters.splice(0).forEach((r) => r());
    onIdle();
  }
  function idle() { return running ? new Promise((r) => idleWaiters.push(r)) : Promise.resolve(); }
  async function flush() { if (!running) return; flushing = true; await idle(); flushing = false; }

  async function runJob(job, speed) {
    if (job.type !== 'add') return;
    const i = job.tile, D = (ms) => Math.round(ms * speed), g = gen;
    const stale = () => g !== gen;
    measureSlots();
    const entry = { tile: i, face: game.faces[i], el: makeTrayEl(game.faces[i]) };
    const from = boardRect(i);
    setXY(entry, from.x, from.y, from.s);
    await decoded(entry.el);
    if (stale()) return;
    fly.appendChild(entry.el);
    lifted.delete(i); els[i].classList.remove('lift'); els[i].style.display = 'none'; // same frame as the flyer appears
    let idx = vt.length;
    if (job.partner >= 0) { const pk = vt.findIndex((e) => e.tile === job.partner); if (pk >= 0) idx = pk + 1; }
    vt.splice(idx, 0, entry);
    const to = slotXY(idx, vt.length);
    layoutShelf(D(T.slide), entry);
    await flyArc(entry, from, { x: to.x, y: to.y, s: 1 }, D(T.fly));
    if (stale()) { entry.el.remove(); return; }
    const face = entry.el.firstChild;
    if (job.partner < 0) {
      sfx('land'); if (!job.pre) buzz('land');
      if (speed) anim(face, [{ transform: 'scale(1.07, .93)' }, { transform: 'scale(.98, 1.02)', offset: 0.55 }, { transform: 'none' }], { duration: D(T.land), easing: EASE.out });
      if (job.coachTwin) coachTwin(i);
      if (job.warn) {
        sfx('warn'); if (!job.pre) buzz('warn');
        if (!tipCard('shelf3') && !(P.coachDone = P.coachDone || {}).warn) { P.coachDone.warn = true; save(); tip(`${game.slots - 1} of ${game.slots} slots used: one more cat without a pair ends the round!`, 3200); }
      }
      return;
    }
    // ---- break: squash together, pop with sparkles/petals/paws, then the shelf closes the gap
    const pe = vt[idx - 1];
    const pair = [pe, entry].filter(Boolean);
    const midX = pair.reduce((a, e) => a + e.x, 0) / pair.length + ttw() / 2, midY = pair[0].y + ttw() * 2 / 3;
    sfx('land');
    if (speed) {
      await Promise.all(pair.map((e, k) => anim(e.el.firstChild, [{ transform: 'none' }, { transform: `translateX(${k ? -5 : 5}px) scale(1.1, .9)` }], { duration: D(T.squash), easing: EASE.inOut, fill: 'forwards' })));
    }
    if (job.rare) { sfx('rare', job.rare.tier); if (!job.pre) buzz('rare'); rareBanner(job.rare.id); if (job.newRare) setTimeout(() => newCatCard(job.rare.id), RM() ? 0 : 650); }
    else { sfx('match', job.combo); if (!job.pre) buzz('match'); }
    burst(midX, midY, job.combo, job.rare ? job.rare.tier : null);
    if (job.combo >= 2) showCombo(job.combo, midX);
    if (job.combo === 3 || job.combo === 6) setTimeout(() => sfx('meow'), 160);
    const pops = pair.map((e, k) => anim(e.el.firstChild, [
      { transform: `translateX(${k ? -5 : 5}px) scale(1.1, .9)`, opacity: 1, filter: 'brightness(1)' },
      { transform: 'scale(1.2)', opacity: 1, filter: 'brightness(1.25)', offset: 0.35 },
      { transform: 'scale(.15) rotate(' + (k ? 14 : -14) + 'deg)', opacity: 0, filter: 'brightness(1.4)' },
    ], { duration: D(T.pop), easing: EASE.in, fill: 'forwards' }));
    vt = vt.filter((e) => !pair.includes(e));
    await wait(D(T.pop * 0.45));
    const closing = layoutShelf(D(T.slide));
    await Promise.all(pops);
    pair.forEach((e) => e.el.remove());
    await closing;
  }

  function onIdle() {
    refresh();
    if (!game) return;
    if (game.isWon()) { setTimeout(win, RM() ? 0 : 220); return; }
    if (game.isStuck()) { sfx('full'); if (pre.full !== game.taps) buzz('full'); setTimeout(showDead, RM() ? 0 : 260); }
  }

  // ---------------------------------------------------------------- input
  function shakeBoard() {
    if (RM()) return;
    anim($('board'), [{ transform: 'none' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(-2px)' }, { transform: 'translateX(1px)' }, { transform: 'none' }], { duration: 300, easing: EASE.out });
  }
  function onTap(i) {
    if (busy || !game || !game.present[i] || lifted.has(i) || !$('deadSheet').hidden) return;
    clockTick();
    if (!game.isFree(i)) {
      const e = els[i]; e.classList.remove('wiggle'); void e.offsetWidth; e.classList.add('wiggle');
      setTimeout(() => e.classList.remove('wiggle'), 700);
      shakeBoard(); sfx('blocked'); buzz('blocked');
      if (tipCard('blocked', { tile: i, why: game.blockReason(i) })) return;
      if (board.boardId <= 3 && !blockedTipShown) {
        blockedTipShown = true;
        tip(game.blockReason(i) === 'covered' ? 'Something is on top. Shelve it first.' : 'Boxed in. Free a side first.');
      }
      return;
    }
    if (game.over) { showDead(); return; } // round is over: board input is locked until Revive / Retry
    if (game.yarn[i] && game.yarnLocked(i)) { // v5.6: still wrapped in yarn
      const e = els[i], n = game.yarnLeft(i); e.classList.remove('wiggle'); void e.offsetWidth; e.classList.add('wiggle');
      setTimeout(() => e.classList.remove('wiggle'), 700);
      sfx('blocked'); buzz('blocked');
      if (!tipCard('yarn')) toast(`Wrapped in yarn: ${n} more ${n === 1 ? 'match' : 'matches'} to unwrap`, 2200);
      return;
    }
    if (!game.canTap(i)) return;
    clearHint();
    if (coachStage === 1) hideCoach(); // the paw leaves with the tap; coachTwin then finds a free twin live
    else markCoachDone();
    const r = game.tap(i);
    sfx('tap'); buzz('tap');
    lifted.add(i);
    const job = { type: 'add', tile: i, partner: r.partner, combo: 0, rare: null };
    if (r.broke) {
      const now = Date.now();
      combo = now - lastMatchAt < 3200 ? combo + 1 : 1;
      lastMatchAt = now;
      job.combo = combo;
      if (combo > 1) P.current.chains = (P.current.chains || 0) + 1;
      if (isRareFace(game.faces[i])) {
        // collectible rare pair: counts toward the rare collection, not the base cat
        const first = !((P.rares[rare.id] || 0) > 0);
        P.rares[rare.id] = (P.rares[rare.id] || 0) + 1;
        job.rare = rare;
        if (first) { job.newRare = true; P.current.newRares = (P.current.newRares || []).concat(rare.id); }
      } else for (const f of [game.faces[i], game.faces[r.partner]]) if (f !== C.NIP) P.album[f] = (P.album[f] || 0) + (CATS[f] && CATS[f].bonusSet ? 1 : 0.5);
      if (coachStage === 2 || coachStage === 1) markCoachDone();
    } else {
      if (coachStage === 1) job.coachTwin = true;
      if (game.tray.length === game.slots - 1 && warnedAt !== game.taps) { warnedAt = game.taps; job.warn = true; }
    }
    if (H.isIOS && !running && !Q.length) { // see buzzLater: schedule while we still hold the gesture
      const k = RM() ? 0 : 1, tLand = k * T.fly;
      job.pre = true;
      if (r.broke) buzzLater(job.rare ? 'rare' : 'match', tLand + k * T.squash);
      else { buzzLater('land', tLand); if (job.warn) buzzLater('warn', tLand + 110); }
      if (game.isWon()) { pre.win = true; buzzLater('win', tLand + k * (T.squash + T.pop + 60)); }
      else if (game.isStuck()) { pre.full = game.taps; buzzLater('full', tLand + k * (T.land + 120)); }
    }
    persist();
    refresh();
    enqueue(job);
    if (r.bound) { const k = r.bound; setTimeout(() => { if (game && game.nipBind === k) tip(`🌿 Catnip! The other catnip now matches ${keyName(k)}.`, 3400); }, RM() ? 0 : 420); }
    else if (game.isNip(i) && !r.broke && !tipCard('catnip')) tip('🌿 Catnip waits on the shelf: the next cat you tap pairs with it.', 3000);
    if (game.over) {
      // the sheet normally opens when the landing animation finishes (onIdle); this is the safety net
      const g0 = gen;
      setTimeout(() => { if (g0 === gen && game && game.over) showDead(); }, RM() ? 60 : 1400);
    }
  }

  // ---------------------------------------------------------------- undo / hint / shuffle / finish
  // ---- hints (v5): the highlight is a class on the tile elements themselves (glow ring, bounce, paw child),
  // the rest of the board dims, and it stays until the next tap or action. It is re-applied after a re-layout.
  let hintMarks = null; // { tiles: [board tiles], shelf: [shelf tiles], tap: tile to tap }
  function clearHint() {
    hintMarks = null;
    const b = $('board'); if (b) b.classList.remove('hinting');
    els.forEach((e) => {
      if (!e.classList.contains('hint')) return;
      e.classList.remove('hint'); const pw = e.querySelector('.hint-paw'); if (pw) pw.remove();
      if (!e.classList.contains('coach-target')) raise(e, false);
    });
    fly.querySelectorAll('.tface.hint').forEach((e) => e.classList.remove('hint'));
  }
  function applyHint() {
    if (!hintMarks || !game) return;
    $('board').classList.add('hinting');
    for (const t of hintMarks.tiles) {
      const e = els[t]; if (!e || !game.present[t]) continue;
      e.classList.add('hint'); raise(e, true);
      if (t === hintMarks.tap && !e.querySelector('.hint-paw')) { const p = document.createElement('div'); p.className = 'hint-paw'; p.innerHTML = PAW_SVG; e.appendChild(p); }
    }
    for (const t of hintMarks.shelf) { const v = vt.find((x) => x.tile === t); if (v) v.el.firstChild.classList.add('hint'); }
  }
  function payUndo(free) {
    if (free) return true;
    if (P.current.undoFree > 0) { P.current.undoFree--; return true; }
    if (P.fish >= UNDO_COST) { P.fish -= UNDO_COST; toast(`−${UNDO_COST} fish`); return true; }
    toast(`No free undos left on this board (${UNDO_COST} fish each).`);
    return false;
  }
  /**
   * Vita-style undo: the last cat moved to the shelf flies back to its exact spot on the board. If that
   * move broke a pair, the pair comes back: the shelf cat reappears and the newer one flies home.
   * A shuffle is undone as a whole (faces restored).
   */
  async function undo(opts) {
    opts = opts || {};
    if (busy || !game.canUndo) return;
    if (game.over) { showDead(); return; }
    if (!payUndo(!!opts.free)) return;
    busy = true;
    try {
      await flush();
      clearHint(); hideSheets(); hideCoach();
      P.current.usedUndo = true;
      const h = game.undo();
      pre.full = -1;
      persist();
      sfx('undo'); buzz('undo');
      if (h.type === 'shuffle') { flipAll(); await wait(160); refresh(); return; }
      measureSlots();
      const D = RM() ? 0 : 1;
      let entry;
      if (h.partner < 0) {
        entry = vt.find((e) => e.tile === h.tile) || null;
        if (entry) vt.splice(vt.indexOf(entry), 1);
      } else {
        // pair comes back: shelf cat at its old index, the newer one next to it, both popping in
        const pe = { tile: h.partner, face: game.faces[h.partner], el: makeTrayEl(game.faces[h.partner]) };
        entry = { tile: h.tile, face: game.faces[h.tile], el: makeTrayEl(game.faces[h.tile]) };
        vt.splice(h.at, 0, pe);
        const pp = slotXY(h.at, vt.length + 1), tp = slotXY(h.at + 1, vt.length + 1);
        setXY(pe, pp.x, pp.y, 1); setXY(entry, tp.x, tp.y, 1);
        await Promise.all([decoded(pe.el), decoded(entry.el)]);
        fly.appendChild(pe.el); fly.appendChild(entry.el);
        vt.splice(h.at + 1, 0, entry); layoutShelf(D * T.slide, null); vt.splice(h.at + 1, 1);
        if (D) {
          await Promise.all([pe, entry].map((e) => anim(e.el.firstChild, [{ transform: 'scale(.2)', opacity: 0 }, { transform: 'scale(1.08)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: EASE.spring })));
          await wait(60);
        }
      }
      hiddenBoard.add(h.tile);
      refresh();
      if (entry) {
        const dest = boardRect(h.tile);
        layoutShelf(D * T.slide);
        await flyArc(entry, { x: entry.x, y: entry.y, s: 1 }, dest, D * T.back, { tilt: true });
        entry.el.remove();
      }
      hiddenBoard.delete(h.tile);
      refresh();
      const e = els[h.tile];
      if (D) anim(e, [{ transform: 'scale(1.06)' }, { transform: 'none' }], { duration: 180, easing: EASE.out });
      sfx('land');
      combo = 0;
    } finally { busy = false; refresh(); }
  }
  function spend(kind) {
    if (P[kind] > 0) { P[kind]--; return true; }
    if (tipCard('fish', { kind })) return false; // first time out: explain fish before charging any
    if (P.fish >= HELP_COST) { P.fish -= HELP_COST; toast(`−${HELP_COST} fish`); return true; }
    toast(kind === 'hints' ? 'No hints left. Undo sends the last cat home.' : 'No shuffles left. Try Undo or Retry.');
    return false;
  }
  function refund(kind) { P[kind]++; }
  /** v5.3: out of free stock -> first time the fish card explains; after that a small sheet offers a rewarded ad
   *  (free, opt-in, capped per day) or fish. Resolves true when the help may be used now. */
  async function spendHelp(kind) {
    if (P[kind] > 0) { P[kind]--; return true; }
    if (tipCard('fish', { kind })) return false;
    return offerHelp(kind);
  }
  function offerHelp(kind) {
    const one = kind === 'hints' ? 'hint' : 'shuffle', placement = one;
    const rs = MON.rewardedStatus(placement), canFish = P.fish >= HELP_COST;
    if (!rs.ok && !canFish) { toast(kind === 'hints' ? 'No hints left. Undo sends the last cat home.' : 'No shuffles left. Try Undo or Retry.'); return Promise.resolve(false); }
    return new Promise((resolve) => {
      clockTick();
      $('offerTitle').textContent = `Out of free ${one}s`;
      $('offerText').textContent = rs.ok ? `Watch a short ad for a free ${one}, or use fish.` : `Use fish for one more ${one}.`;
      $('offerAd').hidden = !rs.ok; $('offerAdNote').hidden = !rs.ok;
      $('offerAdText').textContent = `Watch ad for a free ${one}`;
      $('offerAdNote').textContent = `${rs.left} free ${rs.left === 1 ? one : one + 's'} by ad left today`;
      $('offerFish').textContent = `Use ${HELP_COST} fish (you have ${P.fish})`; $('offerFish').disabled = !canFish;
      $('offerScrim').hidden = false; $('offerSheet').hidden = false;
      const done = (v) => { $('offerScrim').hidden = true; $('offerSheet').hidden = true; clockTick(); resolve(v); };
      $('offerAd').onclick = async () => {
        sfx('click'); $('offerScrim').hidden = true; $('offerSheet').hidden = true;
        const r = await MON.showRewarded(placement);
        if (r.rewarded) toast(`Free ${one}!`, 1600); else toast('No reward: the ad was closed early.', 2200);
        done(!!r.rewarded);
      };
      $('offerFish').onclick = () => { sfx('click'); if (P.fish < HELP_COST) return; P.fish -= HELP_COST; toast(`−${HELP_COST} fish`); done(true); };
      $('offerCancel').onclick = () => { sfx('click'); done(false); };
      $('offerScrim').onclick = () => done(false);
    });
  }
  async function hint() {
    if (busy) return;
    await flush();
    if (hintMarks) { // already showing: don't charge again, just nudge
      const t = els[hintMarks.tap]; if (t && !RM()) anim(t, [{ transform: 'none' }, { transform: 'translateY(-8px) scale(1.08)' }, { transform: 'none' }], { duration: 360, easing: EASE.spring, composite: 'add' });
      toast('Tap the glowing cat with the paw.', 1800); return;
    }
    clearHint();
    if (game.over) { showDead(); return; }
    const h = game.hint({ maxNodes: 60000 });
    if (!h) { showDead(); return; }
    // Truthful and free when it can't help: no winning line exists from here.
    if (h.safe === false) { toast('No winning line from here. Undo a few cats back (free undos first).', 3400); return; }
    if (!(await spendHelp('hints'))) return;
    P.current.usedHelp = true; persist();
    refresh();
    sfx('hint'); buzz('hint');
    // settle the board first: finish the entry animation so the highlight sits on tiles at rest
    els.forEach((e) => { if (e.getAnimations) e.getAnimations().forEach((a) => { try { a.finish(); } catch (err) { /* infinite */ } }); });
    hideCoach(); hideTip();
    // only cats you can tap right now glow on the board (shelf twins are always fine)
    let withT = (h.with || []).filter((t) => !game.present[t] || game.isFree(t));
    if (!withT.length && h.safe && !h.onTray) {
      // show the pair: a free twin that still keeps a win open after both taps (checked, then undone)
      for (let u = 0; u < game.tileCount && !withT.length; u++) {
        if (u === h.tile || !game.present[u] || !game.isFree(u) || !game.sameKey(u, h.tile) || game.keyOf(u) === C.WILD || !game.canTap(u)) continue;
        const r1 = game.tap(h.tile); if (!r1) break;
        const r2 = game.over ? null : game.tap(u);
        const ok = r2 && !game.over && game.isSolvable(6000) === true;
        if (r2) game.undo();
        game.undo();
        if (ok) withT = [u];
      }
    }
    hintMarks = { tiles: [], shelf: [], tap: h.tile };
    for (const t of [h.tile].concat(withT)) (game.present[t] ? hintMarks.tiles : hintMarks.shelf).push(t);
    if (!game.isFree(h.tile)) { hintMarks = null; return; } // never: core hints come from legal taps
    applyHint();
    tip(hintMarks.shelf.length ? 'Tap the cat with the paw: it matches the glowing cat on your shelf.' : withT.length ? 'Tap the cat with the paw, then its glowing twin.' : 'Tap the cat with the paw.', 4200);
    if (h.safe === null) toast('This cat is a fine move, but I could not check it all the way to a win.', 3200);
  }
  function flipAll() {
    if (RM()) return;
    els.forEach((e, i) => { if (game.present[i]) anim(e, [{ transform: 'none' }, { transform: 'scaleX(.05)', offset: 0.5 }, { transform: 'none' }], { duration: 340, delay: (i % 9) * 12, easing: EASE.inOut }); });
  }
  async function shuffle() {
    if (busy) return;
    if (game.remaining < 1) return;
    if (game.over) { showDead(); return; }
    await flush();
    if (!(await spendHelp('shuffles'))) return;
    clearHint();
    hideCoach(); if (coachStage === 1 || coachStage === 2) markCoachDone();
    if (!game.shuffle()) { refund('shuffles'); toast('No shuffle can fix this layout. Try Undo.'); refresh(); return; }
    P.current.usedHelp = true; persist();
    hideSheets();
    sfx('shuffle');
    flipAll();
    setTimeout(refresh, RM() ? 0 : 170);
  }
  async function finish() {
    if (!game.canAutoFinish() || busy) return;
    busy = true; clearHint(); $('btnFinish').hidden = true;
    await flush();
    for (const t of game.autoFinishTaps()) {
      busy = false; onTap(t); busy = true;
      await wait(RM() ? 0 : 110);
    }
    busy = false;
  }

  // ---------------------------------------------------------------- sheets
  /** A board ended (won or lost) and the player tapped continue: maybe one interstitial (all rules in monetize.js). */
  let continuing = false;
  async function afterBoard(b, fn) {
    if (continuing) return; continuing = true;
    try {
      const highest = Math.max(0, ...Object.keys(P.cleared).map(Number).filter((n) => n > 0 && P.cleared[n]));
      if (b) await MON.atBoardEnd({ boardId: b.isDaily ? 'daily' : b.boardId, highestCleared: highest });
    } catch (e) { /* an ad failure never blocks play */ }
    continuing = false;
    fn();
  }
  function reviveFree() { return !game || game.revives === 0; }
  function showDead() {
    if (!game || !game.isStuck() || busy) { if (game && game.isStuck() && busy) setTimeout(showDead, 200); return; }
    if (!$('deadSheet').hidden) return;
    clearHint(); hideCoach(); hideTip();
    clockTick(); $('deadScrim').hidden = false; $('deadSheet').hidden = false;
    $('deadTitle').textContent = 'Out of space!';
    $('deadText').textContent = `All ${game.slots} slots filled without a pair. Revive sends every cat on the shelf back to its spot.`;
    const free = reviveFree(), r = $('deadRevive');
    r.textContent = free ? 'Revive (Free)' : `Revive · ${REVIVE_COST} fish`;
    r.disabled = !free && P.fish < REVIVE_COST;
    $('deadNote').textContent = free ? 'Free once per board' : `You have ${P.fish} fish`;
    const ra = MON.rewardedStatus('revive');
    $('deadAd').hidden = free || !ra.ok; // opt-in rewarded revive, offered once the free revive is used up
    tipCard('revive');
  }
  /** Revive: every shelf cat flies back to its exact board spot (reverse flight), then play continues. */
  async function revive(opts) {
    if (busy || !game || !game.over) return;
    const free = reviveFree() || !!(opts && opts.ad);
    if (!free) {
      if (P.fish < REVIVE_COST) { toast(`Revive costs ${REVIVE_COST} fish.`); return; }
      P.fish -= REVIVE_COST; toast(`−${REVIVE_COST} fish`);
    }
    buzz('revive'); // inside the tap gesture (iOS)
    busy = true;
    try {
      await flush();
      hideSheets(); clearHint();
      const tiles = game.revive();
      P.current.usedHelp = true; pre.full = -1; combo = 0;
      persist();
      sfx('undo');
      measureSlots();
      const D = RM() ? 0 : 1;
      const back = vt.filter((e) => tiles.includes(e.tile));
      vt = vt.filter((e) => !tiles.includes(e.tile));
      back.forEach((e) => hiddenBoard.add(e.tile));
      refresh();
      // staggered reverse flights, newest first (the way they came in, backwards)
      await Promise.all(back.slice().reverse().map(async (e, k) => {
        if (D) await wait(k * 70);
        await flyArc(e, { x: e.x, y: e.y, s: 1 }, boardRect(e.tile), D * T.back, { tilt: true });
        e.el.remove();
        hiddenBoard.delete(e.tile); refresh();
        if (D) anim(els[e.tile], [{ transform: 'scale(1.06)' }, { transform: 'none' }], { duration: 180, easing: EASE.out });
        sfx('land');
      }));
      tip(free ? 'Revived! The next revive on this board costs fish.' : 'Revived!', 2200);
    } finally { busy = false; refresh(); }
  }
  function hideSheets() { clockTick(); for (const id of ['deadScrim', 'deadSheet', 'setScrim', 'setSheet']) $(id).hidden = true; clockTick(); }

  // ---------------------------------------------------------------- win
  let lastWin = null;
  function win() {
    if (!game || !game.isWon() || !$('win').hidden) return;
    const first = !P.cleared[board.boardId];
    const opened = board.isDaily ? null : PG.newlyUnlocked(P.cleared, board.boardId, BOARDS.length);
    const dailyOpened = !board.isDaily && board.boardId === PG.DAILY_AFTER && !PG.dailyUnlocked(P.cleared, P.daily);
    P.cleared[board.boardId] = true;
    justUnlocked = opened;
    const stars = starsFor(P.current);
    if (!board.isDaily) { P.stars = P.stars || {}; P.stars[board.boardId] = Math.max(P.stars[board.boardId] || 0, stars); }
    const bonus = P.current.usedHelp ? 0 : PAY.noHelp, chains = Math.min(PAY.chainMax, P.current.chains || 0);
    const fish = PAY.clear + bonus + chains;
    P.fish += fish;
    const moves = game.moves;
    const newRares = (P.current.newRares || []).filter((id) => CATS[id]);
    clockTick();
    const time = Math.round(P.current.ms || 0);
    const bestKey = board.isDaily ? null : board.boardId;
    P.best = P.best || {};
    const prevBest = bestKey == null ? null : P.best[bestKey];
    const record = bestKey != null && time > 0 && prevBest != null && time < prevBest;
    if (bestKey != null && time > 0 && (prevBest == null || time < prevBest)) P.best[bestKey] = time;
    let awarded = fish;
    if (board.isDaily) { P.daily = P.daily || {}; P.daily[todayKey()] = true; awarded = fish + PAY.daily; P.fish += PAY.daily; }
    P.current = null; save();
    sfx('win'); if (!pre.win) buzz('win');
    pre.win = false;
    $('winTitle').textContent = board.isDaily ? (`Daily · ` + todayKey()) : (`Board ${board.boardId} · ${layout.name}`);
    const extra = first && board.boardId === 3 ? ' · Album unlocked' : (dailyOpened ? ' · Daily unlocked' : (board.isDaily ? ' · Daily stamp!' : ''));
    $('winText').textContent = `${moves} pairs · +${awarded} fish${bonus ? ' (no-help bonus!)' : ''}${chains ? ` · ${chains} purr chain${chains > 1 ? 's' : ''}` : ''}${extra}`;
    // first fish ever earned: a one-time callout on the win card, with a link to the fish sheet
    const firstFish = !noTips && !(P.tipsSeen = P.tipsSeen || {}).fishEarned;
    $('winFish').hidden = !firstFish;
    lastWin = { awarded, doubled: false };
    const dr = MON.rewardedStatus('doubleFish'), mult = (MCFG.rewarded.placements.doubleFish || {}).multiplier || 2;
    $('winDouble').hidden = !dr.ok || awarded <= 0;
    $('winDoubleText').textContent = `Double your fish: +${awarded * (mult - 1)} more`;
    if (firstFish) { P.tipsSeen.fishEarned = true; save(); }
    $('winStars').innerHTML = '<b>' + '<i>★</i>'.repeat(stars) + '</b>' + '<i>☆</i>'.repeat(3 - stars);
    $('winStars').setAttribute('aria-label', `${stars} of 3 stars`);
    const wt = $('winTime');
    wt.innerHTML = `<span class="t">${fmtTime(time, true)}</span>` + (record ? `<b class="rec">New record!</b><small>was ${fmtTime(prevBest, true)}</small>`
      : bestKey != null && prevBest != null ? `<small>Best ${fmtTime(prevBest, true)}</small>` : bestKey != null && time > 0 ? '<small>First best time</small>' : '');
    wt.classList.toggle('record', record);
    const wn = $('winNew');
    wn.hidden = !newRares.length;
    wn.innerHTML = newRares.map((id) => `<div class="win-new-cat tier-${CATS[id].rarity}"><img src="${art(id)}" alt=""><div><b>New cat collected!</b><span>${RS.TIERS[CATS[id].rarity].name} · ${CATS[id].name}</span></div></div>`).join('');
    $('winStarsNote').textContent = stars === 3 ? 'Perfect: no hints, shuffles or undos' : stars === 2 ? 'No hints or shuffles (3 stars = no undos too)' : '3 stars = no hints, shuffles or undos';
    showWinUnlock(opened);
    if (board.isDaily) $('btnNext').textContent = 'Boards';
    else $('btnNext').textContent = board.boardId < BOARDS.length ? 'Next' : 'Boards';
    const cats = [...new Set(game.faces.map(skin))].filter((f) => CATS[f] && !CATS[f].bonusSet).sort((a, b) => (CATS[b].rarity ? 1 : 0) - (CATS[a].rarity ? 1 : 0));
    $('parade').innerHTML = cats.slice(0, 5).map((f) => `<img src="${art(f)}" alt="">`).join('');
    const st = $('sealStamp'); st.style.animation = 'none'; void st.offsetWidth; st.style.animation = '';
    $('win').hidden = false;
    resetFly();
    celebrate(cats, stars);
    if (record) celebrateRecord();
  }
  /** Win card: "Board N unlocked!" with the padlock popping open (and the chapter when N starts one). */
  function showWinUnlock(id) {
    const w = $('winUnlock');
    w.hidden = !id; w.classList.remove('go');
    if (!id) return;
    const nb = BOARDS.find((x) => x.boardId === id), ch = chapterOf(id);
    $('winUnlockTitle').textContent = ch.from === id && ch.n > 1 ? `Chapter ${ch.n} unlocked!` : `Board ${id} unlocked!`;
    $('winUnlockSub').textContent = ch.from === id && ch.n > 1 ? `${ch.name} · starts with Board ${id}` : `Next up: ${LAYOUTS[nb.layoutId].name}${nb.hard ? ' · Hard' : ''}`;
    void w.offsetWidth; w.classList.add('go');
    setTimeout(() => { if (!$('win').hidden) { sfx('star', 5); buzz('match'); } }, RM() ? 0 : 1500);
  }
  /** "New record!": a stamp pop, a bright chime run and a success haptic once the stars have landed. */
  function celebrateRecord() {
    const rec = document.querySelector('#winTime .rec'); if (!rec) return;
    const at = 1250;
    setTimeout(() => { sfx('star', 3); setTimeout(() => sfx('star', 4), 120); setTimeout(() => sfx('star', 5), 240); buzz('win'); }, at);
    if (!RM()) {
      anim(rec, [{ transform: 'scale(0) rotate(-12deg)', opacity: 0 }, { transform: 'scale(1.3) rotate(4deg)', opacity: 1, offset: 0.6 }, { transform: 'rotate(-3deg)', opacity: 1 }], { duration: 460, delay: at, easing: EASE.out, fill: 'backwards' })
        .then(() => anim(rec, [{ boxShadow: '0 0 0 0 rgba(217,164,65,.7)' }, { boxShadow: '0 0 0 12px rgba(217,164,65,0)' }], { duration: 900, iterations: 2, easing: EASE.out }));
      const r = rec.getBoundingClientRect();
      const fx = document.createElement('div'); fx.className = 'rec-sparks'; fx.style.left = (r.left + r.width / 2) + 'px'; fx.style.top = (r.top + r.height / 2) + 'px';
      document.body.appendChild(fx);
      for (let k = 0; k < 14; k++) {
        const d = document.createElement('i'); fx.appendChild(d);
        const a = (k / 14) * Math.PI * 2, dist = 46 + (k % 3) * 18;
        anim(d, [{ transform: 'translate(0,0) scale(.4)', opacity: 0 }, { transform: 'translate(0,0) scale(1)', opacity: 1, offset: 0.1 }, { transform: `translate(${Math.cos(a) * dist}px, ${Math.sin(a) * dist}px) scale(.2)`, opacity: 0 }], { duration: 760, delay: at + 120, easing: EASE.out, fill: 'backwards' });
      }
      setTimeout(() => fx.remove(), at + 1400);
    }
  }
  /** Board-clear juice: petals and little cat tiles rain down, the cats hop, stars pop in one by one. */
  function celebrate(cats, stars) {
    const petals = $('petals'); petals.innerHTML = '';
    const W = window.innerWidth, Hh = window.innerHeight;
    if (!RM()) {
      for (let k = 0; k < 26; k++) {
        const tileRain = k % 3 === 0 && cats.length;
        const p = document.createElement('div');
        p.className = tileRain ? 'rain' : 'petal';
        p.innerHTML = tileRain ? `<img src="${art(cats[k % cats.length])}" alt="">` : PETAL;
        if (!tileRain) { p.style.width = '16px'; p.style.height = '16px'; }
        petals.appendChild(p);
        const x = Math.random() * W, drift = Math.random() * 90 - 45, rot = Math.random() * 540 - 270, dur = 1900 + Math.random() * 1300, delay = Math.random() * 900;
        anim(p, [
          { transform: `translate(${x}px, -60px) rotate(0deg)` },
          { transform: `translate(${x + drift * 0.6}px, ${Hh * 0.45}px) rotate(${rot * 0.5}deg)`, offset: 0.45 },
          { transform: `translate(${x + drift}px, ${Hh + 60}px) rotate(${rot}deg)` },
        ], { duration: dur, delay, easing: 'cubic-bezier(.3, .1, .6, 1)', fill: 'both' }).then(() => p.remove());
      }
      const mat = document.querySelector('#win .mat img');
      anim(mat, [
        { transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-26px) scale(.96, 1.05)', offset: 0.18 }, { transform: 'translateY(0) scale(1.08, .92)', offset: 0.34 },
        { transform: 'translateY(-14px) scale(.98, 1.03)', offset: 0.5 }, { transform: 'translateY(0) scale(1.04, .96)', offset: 0.64 },
        { transform: 'translateY(-5px)', offset: 0.78 }, { transform: 'translateY(0) scale(1)' },
      ], { duration: 1300, delay: 380, easing: EASE.inOut });
      Array.from($('parade').children).forEach((img, k) => {
        anim(img, [{ transform: 'translateY(14px) scale(.4)', opacity: 0 }, { transform: 'translateY(-10px) scale(1.05)', opacity: 1, offset: 0.55 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: 600 + k * 90, easing: EASE.spring, fill: 'backwards' })
          .then(() => anim(img, [{ transform: 'none' }, { transform: 'translateY(-8px)', offset: 0.5 }, { transform: 'none' }], { duration: 520, delay: 200 + k * 80, iterations: 2, easing: EASE.inOut }));
      });
    }
    Array.from($('winStars').querySelectorAll('b i')).forEach((s, k) => {
      setTimeout(() => sfx('star', k), 520 + k * 190);
      if (!RM()) anim(s, [{ transform: 'scale(0) rotate(-30deg)', opacity: 0 }, { transform: 'scale(1.35) rotate(8deg)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 380, delay: 500 + k * 190, easing: EASE.out, fill: 'backwards' });
    });
  }

  // ---------------------------------------------------------------- wiring
  const click = (fn) => (ev) => { sfx('click'); buzz('click'); fn(ev); };
  $('btnUndo').addEventListener('click', () => undo());
  $('btnHint').addEventListener('click', hint);
  $('btnShuffle').addEventListener('click', shuffle);
  $('btnFinish').addEventListener('click', click(finish));
  $('deadRevive').addEventListener('click', () => { sfx('click'); revive(); });
  $('deadRetry').addEventListener('click', click(() => { const b = board; hideSheets(); afterBoard(b, () => startBoard(b.boardId, { restart: true })); }));
  $('deadHome').addEventListener('click', click(() => { const b = board; hideSheets(); afterBoard(b, () => { board = null; resetFly(); applySettings(); renderHome(); show('home'); }); }));
  $('deadAd').addEventListener('click', click(async () => {
    if (busy || !game || !game.over) return;
    const r = await MON.showRewarded('revive');
    if (r.rewarded) revive({ ad: true }); else { toast('No reward: the ad was closed early.', 2200); showDead(); }
  }));
  // the game-over sheet can't be dismissed by tapping outside it (that left a locked board with no way out)
  $('deadScrim').addEventListener('click', () => { if (!game || !game.over) hideSheets(); });
  $('btnHome').addEventListener('click', click(() => { clearHint(); hideCoach(); hideTip(); board = null; resetFly(); applySettings(); renderHome(); show('home'); }));
  $('btnNext').addEventListener('click', click(() => {
    const b = board;
    $('win').hidden = true;
    afterBoard(b, () => {
      if (b && b.isDaily) { renderHome(); show('home'); return; }
      if (b.boardId < BOARDS.length) startBoard(b.boardId + 1);
      else { renderHome(); show('home'); }
    });
  }));
  $('winDouble').addEventListener('click', click(async () => {
    if (!lastWin || lastWin.doubled) return;
    const r = await MON.showRewarded('doubleFish');
    if (!r.rewarded) { toast('No reward: the ad was closed early.', 2200); return; }
    const mult = (MCFG.rewarded.placements.doubleFish || {}).multiplier || 2, extra = lastWin.awarded * (mult - 1);
    P.fish += extra; lastWin.doubled = true; save();
    $('winText').textContent = $('winText').textContent.replace(`+${lastWin.awarded} fish`, `+${lastWin.awarded * mult} fish (doubled!)`);
    $('winDouble').hidden = true; refresh(); toast(`+${extra} fish!`, 1800); sfx('star', 3);
  }));
  $('btnPlay').addEventListener('click', click(() => {
    startBoard(homeTarget().id);
  }));
  if ($('btnDaily')) $('btnDaily').addEventListener('click', () => {
    if (!dailyOpen()) { lockedNudge($('btnDaily'), `Beat Board ${PG.DAILY_AFTER} to unlock the Daily`); return; }
    sfx('click'); buzz('click');
    startBoard('daily', { daily: true, restart: !(P.current && P.current.isDaily) }); // resume an unfinished Daily
  });
  $('btnWinHome').addEventListener('click', click(() => { const b = board; $('win').hidden = true; afterBoard(b, () => { renderHome(); show('home'); }); }));
  $('btnAlbum').addEventListener('click', click(() => { renderAlbum(); show('album'); }));
  $('btnAlbumBack').addEventListener('click', click(() => { renderHome(); show('home'); }));
  const openSettings = () => { clockTick(); applySettings(); $('setScrim').hidden = false; $('setSheet').hidden = false; $('optRestart').hidden = !game || $('play').hidden; if (!$('devBox').hidden) devStatus(); };
  $('btnSettings').addEventListener('click', click(openSettings));
  $('btnSettingsHome').addEventListener('click', click(openSettings));
  $('setScrim').addEventListener('click', hideSheets);
  $('optClose').addEventListener('click', click(hideSheets));
  for (const [id, key] of [['optBlocked', 'showBlocked'], ['optMarks', 'marks'], ['optMotion', 'motion'], ['optSound', 'sound'], ['optMusic', 'music'], ['optHaptics', 'haptics']]) {
    $(id).addEventListener('change', (e) => {
      P.settings[key] = e.target.checked; applySettings(); save();
      if (key === 'sound' && e.target.checked) { A.unlock(); sfx('match', 3); }
      if (key === 'music') { if (e.target.checked) { A.unlock(); A.startMusic(); } else A.stopMusic(); }
      if (key === 'haptics' && e.target.checked) buzz('match');
      if (key === 'motion') startAmbience();
    });
  }
  $('optTrack').addEventListener('change', (e) => {
    P.settings.track = e.target.value; save();
    A.unlock(); A.set({ track: P.settings.track }); A.startMusic(); setTimeout(trackNote, 400);
  });
  for (const [id, key] of [['volSound', 'sfxVol'], ['volMusic', 'musicVol']]) {
    $(id).addEventListener('input', (e) => { P.settings[key] = Number(e.target.value) / 100; applySettings(); });
    $(id).addEventListener('change', () => { save(); if (key === 'sfxVol') sfx('tap'); });
  }
  $('optRestart').addEventListener('click', click(() => { hideSheets(); startBoard(board.boardId, { restart: true }); }));
  $('optReset').addEventListener('click', () => { if (confirm('Reset all Purrjong progress on this device?')) { P = defaults(); save(); applySettings(); hideSheets(); resetFly(); renderHome(); show('home'); } });
  let rz = 0;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(async () => { if (game && !$('play').hidden) { await flush(); buildBoard(); refresh(); renderTrayInstant(); applyHint(); } }, 120); });

  // ---------------------------------------------------------------- onboarding: How to Play intro + one-time tip cards
  // Plain-language help for people who have never played mahjong solitaire. The intro shows once (first launch,
  // or before board 1 on an older save); tip cards fire the first time something happens and are remembered in
  // the save (P.tipsSeen). Both pause the board timer. Tip cards are placed so they never cover the tiles, shelf
  // or sheet they talk about (or a hinted cat). ?notips=1 turns all of it off for automation.
  const noTips = params.has('notips');
  const SVG_ICON = (id) => { const b = $(id); const s = b && b.querySelector('svg'); return s ? s.outerHTML : ''; };
  const mt = (face, x, y, cls, z) => `<div class="tile mt ${cls || ''}" style="left:${x}px;top:${y}px;--z:${z || 0}"><img src="${art(face)}" alt=""></div>`;
  const mini = (face) => `<span class="tile mtile"><img src="${art(face)}" alt=""></span>`;
  const mshelf = (x, y, faces, cls) => `<div class="mshelf ${cls || ''}" style="left:${x}px;top:${y}px">${[0, 1, 2, 3].map((k) => `<span class="mslot">${faces && faces[k] ? `<span class="tile mtile"><img src="${art(faces[k])}" alt=""></span>` : ''}</span>`).join('')}</div>`;
  function howtoSlides() {
    return [
      { title: 'Clear every cat', text: 'Match cats in pairs. When the board is empty, you win!',
        stage: `<div class="stage" style="width:168px;height:120px">
          ${mt('calico', 0, 44, 'g2')}${mt('siamese', 42, 44, 'g3')}${mt('siamese', 84, 44, 'g3')}${mt('calico', 126, 44, 'g2')}
          ${mt('tabby', 21, 30, 'g1', 1)}${mt('tabby', 105, 30, 'g1', 1)}<div class="mstamp">All clear!</div></div>` },
      { title: 'Only free cats can be tapped', text: 'A cat is <b>free</b> when nothing sits on top of it <b>and</b> its left or right side is open. Blocked cats just wiggle.',
        stage: `<div class="stage" style="width:172px;height:132px">
          ${mt('calico', 0, 50)}${mt('snow', 44, 50, 'blk')}${mt('siamese', 88, 50, 'blk')}${mt('tabby', 132, 50)}${mt('tuxedo', 40, 42, 'lift1', 1)}
          <i class="mbadge ok" style="left:49px;top:14px">✓</i><i class="mbadge ok" style="left:9px;top:112px">✓</i>
          <i class="mbadge no" style="left:53px;top:112px">✕</i><i class="mbadge no" style="left:97px;top:112px">✕</i><i class="mbadge ok" style="left:141px;top:112px">✓</i></div>
          <div class="mlegend"><span><i class="mbadge ok">✓</i> free</span><span><i class="mbadge no">✕</i> blocked: covered, or both sides boxed in</span></div>` },
      { title: 'Tap cats onto the shelf', text: 'Every cat you tap goes to the shelf. When two matching cats meet there, they pop and leave.',
        stage: `<div class="stage" style="width:240px;height:182px">
          ${mt('tabby', 40, 10, 'fa')}${mt('siamese', 100, 4)}${mt('tabby', 160, 10, 'fb')}${mshelf(20, 112)}</div>
          <div class="mrow"><span class="mpair">${mini('spring')}${mini('autumn')}</span><span>Seasons match <b>any</b> Season</span></div>
          <div class="mrow"><span class="mpair">${mini('lucky-gold')}${mini('lucky-jade')}</span><span>Lucky cats match <b>any</b> Lucky cat</span></div>` },
      { title: "Don't fill the shelf", text: 'Four cats with no pair fill the shelf, and the round ends. <b>Revive</b> sends them back to the board (free once per board). Plan ahead: tap a cat when you can also reach its twin.',
        stage: `<div class="stage" style="width:220px;height:150px"><div class="mchip">Out of space!</div>${mshelf(10, 40, ['tabby', 'calico', 'siamese', 'snow'], 'full')}
          <span class="mrevive">Revive (Free)</span></div>` },
      { title: 'Helpers and extras', text: '',
        stage: `<div class="mseals"><div><span class="seal mseal">${SVG_ICON('btnUndo')}<span>Undo</span></span><small>Take back the last cat</small></div>
          <div><span class="seal mseal mhint">${SVG_ICON('btnHint')}<span>Hint</span></span><small>Shows a safe cat to tap</small></div>
          <div><span class="seal mseal">${SVG_ICON('btnShuffle')}<span>Shuffle</span></span><small>Mixes the cats left</small></div></div>
          <ul class="mlist"><li><i>🐟</i><span><b>Fish</b> are earned by clearing boards. When free helpers run out they buy more: hint or shuffle ${HELP_COST}, undo ${UNDO_COST}, revive ${REVIVE_COST}. Tap 🐟 anytime to see yours.</span></li>
          <li><i class="mstar">★</i><span>Get <b>3 stars</b> by winning without help, and beat your <b>best time</b>.</span></li>
          <li><img src="${art('cosmos')}" alt=""><span><b>Rare cats</b> sometimes hide on a board. Match them to collect them in the Album.</span></li></ul>` },
    ];
  }
  let howtoIdx = 0, introWaiters = [];
  const howtoOpen = () => !$('howto').hidden;
  /** Run fn now, or once the intro closes (board-start tips and the coach wait for it). */
  function afterIntro(fn) { if (howtoOpen()) introWaiters.push(fn); else fn(); }
  function openHowto() {
    const slides = howtoSlides();
    $('howtoTrack').innerHTML = slides.map((s, k) => `<section class="howto-slide" aria-label="${k + 1} of ${slides.length}"><div class="howto-art">${s.stage}</div><h3>${s.title}</h3>${s.text ? `<p>${s.text}</p>` : ''}</section>`).join('');
    $('howtoDots').innerHTML = slides.map((_, k) => `<button class="hdot" data-k="${k}" aria-label="Card ${k + 1}"></button>`).join('');
    clearHint(); hideTip();
    $('howto').hidden = false; clockTick();
    howtoIdx = 0; $('howtoTrack').scrollLeft = 0; howtoSync();
  }
  function howtoSync() {
    const tr = $('howtoTrack'), n = tr.children.length;
    howtoIdx = Math.max(0, Math.min(n - 1, Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth))));
    [...$('howtoDots').children].forEach((d, k) => d.classList.toggle('on', k === howtoIdx));
    [...tr.children].forEach((s, k) => s.classList.toggle('on', k === howtoIdx));
    $('howtoNext').textContent = howtoIdx === n - 1 ? "Let's play!" : 'Next';
  }
  function howtoGo(k) { const tr = $('howtoTrack'); tr.scrollTo({ left: k * tr.clientWidth, behavior: RM() ? 'auto' : 'smooth' }); howtoIdx = k; setTimeout(howtoSync, RM() ? 0 : 380); }
  function closeHowto() {
    $('howto').hidden = true; P.howtoSeen = true; save(); clockTick();
    const w = introWaiters; introWaiters = []; w.forEach((f) => f());
    if (tipQueue.length) setTimeout(nextTip, 200);
  }
  $('howtoTrack').addEventListener('scroll', () => { clearTimeout(howtoSync.t); howtoSync.t = setTimeout(howtoSync, 60); }, { passive: true });
  $('howtoNext').addEventListener('click', click(() => { const n = $('howtoTrack').children.length; howtoSync(); if (howtoIdx >= n - 1) closeHowto(); else howtoGo(howtoIdx + 1); }));
  $('howtoSkip').addEventListener('click', click(closeHowto));
  $('howtoDots').addEventListener('click', (e) => { const d = e.target.closest('.hdot'); if (d) howtoGo(Number(d.dataset.k)); });
  $('btnHelp').addEventListener('click', click(openHowto));
  $('optHowto').addEventListener('click', click(() => { hideSheets(); openHowto(); }));
  $('optResetTips').addEventListener('click', click(() => { P.tipsSeen = {}; P.coachDone = {}; save(); toast('Tips will show again as you play.'); }));

  // ---- one-time tip cards
  const TIP_TITLE = { hints: 'Out of free hints', shuffles: 'Out of free shuffles' };
  /** The cats in the way of stuck cat i: what sits on it, or its two side neighbours (live state). */
  function blockersOf(i) {
    if (!game || !game.present[i]) return [];
    const g = game.geom, on = g.above[i].filter((j) => game.present[j]);
    return on.length ? on : g.left[i].concat(g.right[i]).filter((j) => game.present[j]);
  }
  function tipDef(key, ctx) {
    ctx = ctx || {};
    const present = (f) => { const r = []; for (let i = 0; i < game.tileCount; i++) if (game.present[i] && !game.isHidden(i) && f(game.faces[i])) r.push(i); return r; };
    const spots = (f) => { const r = []; for (let i = 0; i < game.tileCount; i++) if (game.present[i] && f(i)) r.push(i); return r.slice(0, 6); };
    const isNew = (id) => board && board.mechIntro === id ? 'New: ' : '';
    switch (key) {
      case 'blocked': return { title: 'That cat is stuck', text: ctx.why === 'covered' ? "Something's on top of it. Tap the cat on top first." : "Both of its sides are blocked. Clear a cat next to it first.", sub: 'Free cats have nothing on top and an open left or right side.', tiles: [ctx.tile].concat(blockersOf(ctx.tile)) };
      case 'shelf3': return { title: `Careful: ${game.slots - 1} on the shelf`, text: 'One more cat without a match fills the shelf and ends the round.', sub: 'Next, tap a cat that matches one on the shelf.', shelf: true };
      case 'sleep': return { title: isNew('sleep') + '💤 Sleeping cats', text: 'Cats under a blanket are napping. They stay face-down while something blocks them, and wake up the moment they are free.', sub: 'You only find out who they are once you uncover them. Undo tucks them back in.', tiles: spots((i) => game.isHidden(i)) };
      case 'yarn': return { title: isNew('yarn') + '🧶 Yarn-wrapped cats', text: "A cat wrapped in yarn can't be tapped yet. Its number is how many more matches it needs: every pair you pop counts down.", sub: 'If every free cat is still wrapped, the yarn loosens so you can never get stuck.', tiles: spots((i) => game.yarnLeft(i) > 0) };
      case 'catnip': return { title: isNew('catnip') + '🌿 Catnip wildcards', text: 'Catnip pairs with the oldest cat on your shelf, or waits there and pairs with the next cat you tap. Two catnips also match each other.', sub: 'When a catnip takes a cat, the other catnip becomes that cat, so every cat can still be matched.', art: [C.NIP], tiles: spots((i) => game.isNip(i) && !game.isHidden(i)) };
      case 'tight': return { title: isNew('tight') + '🧺 Tight shelf', text: `This shelf has only ${game.slots} slots: at most ${game.slots - 1} cats can wait. One more cat without a match ends the round.`, sub: 'Match quickly and keep the shelf light.', shelf: true };
      case 'revive': return { title: 'Shelf full: round over', text: '<b>Revive</b> sends the shelf cats back to their spots so you can keep going. Free once per board, then it costs fish.', sub: 'Or Retry to start the board fresh.', shelf: true, sheet: true };
      case 'seasons': return { title: 'Season cats', text: 'Any two Season cats match each other: spring with autumn works!', art: C.BONUS_SETS.seasons, tiles: present((f) => C.BONUS_SETS.seasons.includes(f)) };
      case 'lucky': return { title: 'Lucky cats', text: 'Any two Lucky cats match each other, whatever their colour.', art: C.BONUS_SETS.lucky, tiles: present((f) => C.BONUS_SETS.lucky.includes(f)) };
      case 'rare': return rare ? { title: `A ${RS.TIERS[rare.tier].name.toLowerCase()} cat is here!`, text: `${CATS[rare.id].name} has a shiny frame. Match the pair to collect it in your Album.`, art: [rare.id], tiles: present((f) => f === rare.base) } : null;
      case 'fish': return { title: TIP_TITLE[ctx.kind] || 'Out of free helpers', text: `Each extra hint or shuffle costs ${HELP_COST} fish. You have ${P.fish} fish.`, sub: P.fish >= HELP_COST ? `Tap ${ctx.kind === 'shuffles' ? 'Shuffle' : 'Hint'} again to buy one. Clear boards to earn more fish.` : 'Clear boards to earn more fish (more when you win without help).' };
      case 'hard': return { title: 'Hard board', text: 'Fewer safe moves on this one. Look before you tap, and try to keep the shelf at 2 cats or fewer.', sub: 'Stars and best times work the same.' };
      case 'undim': return { title: 'No more dimming', text: "From here on, blocked cats won't be dimmed. Check for cats on top and boxed-in sides yourself.", sub: 'You can turn it back on in Settings: Show blocked tiles.' };
    }
    return null;
  }
  let tipQueue = [], tipOpen = null;
  const tipsSeen = () => (P.tipsSeen = P.tipsSeen || {});
  /** Show a one-time tip card (queued if one is up). Returns true if it will show. */
  function tipCard(key, ctx) {
    const force = !!(ctx && ctx.force); // a mechanic chip re-opens its card on demand
    if ((noTips && !force) || (tipsSeen()[key] && !force) || !game || $('play').hidden) return false;
    if (tipOpen === key || tipQueue.some((q) => q.key === key)) return true;
    tipQueue.push({ key, ctx });
    if (!tipOpen) setTimeout(nextTip, 0);
    return true;
  }
  function nextTip() {
    if (tipOpen || !tipQueue.length || howtoOpen()) return;
    const { key, ctx } = tipQueue.shift();
    const d = tipDef(key, ctx); if (!d) { nextTip(); return; }
    tipOpen = key; tipsSeen()[key] = true; save(); // remembered once it has actually been shown
    $('tipCardTitle').textContent = d.title;
    $('tipCardText').innerHTML = d.text + (d.sub ? `<small>${d.sub}</small>` : '');
    $('tipCardArt').innerHTML = (d.art || []).map(mini).join('');
    $('tipCardArt').hidden = !(d.art && d.art.length);
    const card = $('tipCard'); card.dataset.key = key;
    $('tipBlock').hidden = false; card.hidden = false; card.style.top = '0px';
    hideTip();
    // spotlight what the card is about
    (d.tiles || []).forEach((t) => { const e = els[t]; if (e) { e.classList.add('tip-focus'); raise(e, true); } });
    if (d.shelf) $('shelf').classList.add('tip-focus');
    placeTip(d);
    clockTick();
    if (!RM()) anim(card, [{ opacity: 0, transform: 'translate(-50%, 10px) scale(.96)' }, { opacity: 1, transform: 'translate(-50%, 0) scale(1)' }], { duration: 240, easing: EASE.out });
    sfx('hint');
  }
  /** Put the card where it covers none of: its tiles, the shelf (if relevant), the sheet, hinted cats. */
  function placeTip(d) {
    const card = $('tipCard'), ch = card.offsetHeight, H = window.innerHeight;
    const avoid = [];
    for (const t of (d.tiles || [])) if (els[t] && game.present[t]) avoid.push(els[t].getBoundingClientRect());
    if (hintMarks) for (const t of hintMarks.tiles) if (els[t]) avoid.push(els[t].getBoundingClientRect());
    const shelfR = $('shelf').getBoundingClientRect();
    if (d.shelf) avoid.push(shelfR);
    const sheetR = !$('deadSheet').hidden ? $('deadSheet').getBoundingClientRect() : null;
    if (d.sheet && sheetR) avoid.push(sheetR);
    const safeB = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-b')) || 0;
    const cands = [
      H - ch - 12 - safeB,                  // bottom, over the Undo/Hint/Shuffle bar
      shelfR.bottom + 10,                   // just under the shelf
      Math.max(8, shelfR.top - ch - 8),     // over the header
      d.shelf ? shelfR.bottom + 10 : 8,
    ];
    if (sheetR && d.sheet) cands.unshift(Math.max(8, Math.min(shelfR.bottom + 10, sheetR.top - ch - 10)));
    const overlap = (top) => avoid.reduce((a, r) => { const y0 = Math.max(top, r.top), y1 = Math.min(top + ch, r.bottom); return a + Math.max(0, y1 - y0) * Math.max(1, r.width); }, 0);
    let best = cands[0], bo = Infinity;
    for (const c of cands) { const top = Math.max(4, Math.min(H - ch - 4, c)), o = overlap(top); if (o < bo - 0.5) { bo = o; best = top; } }
    card.style.top = Math.round(best) + 'px';
  }
  function closeTip() {
    if (!tipOpen) return;
    tipOpen = null;
    $('tipCard').hidden = true; $('tipBlock').hidden = true;
    els.forEach((e) => { if (e.classList.contains('tip-focus')) { e.classList.remove('tip-focus'); if (!e.classList.contains('hint') && !e.classList.contains('coach-target')) raise(e, false); } });
    $('shelf').classList.remove('tip-focus');
    clockTick();
    if (tipQueue.length) setTimeout(nextTip, 180);
    else if (game && game.taps === 0 && coachI < 0) setTimeout(maybeCoach, 120); // a start card held the coach back
  }
  function resetTips() { tipQueue = []; if (tipOpen) closeTip(); }
  $('tipCardOk').addEventListener('click', click(closeTip));
  $('tipBlock').addEventListener('click', () => { const c = $('tipCard'); if (!RM()) anim(c, [{ transform: 'translate(-50%, 0)' }, { transform: 'translate(-50%, 0) scale(1.03)' }, { transform: 'translate(-50%, 0)' }], { duration: 220 }); });
  /** Tip cards a board can show when it starts (first time each). */
  function boardStartTips() {
    if (noTips || !board || game.taps !== 0) return [];
    const out = [];
    if (!board.isDaily && board.boardId > DIM_UNTIL && !P.settings.showBlocked && !tipsSeen().undim) out.push('undim');
    for (const m of boardMechs(board)) if (!tipsSeen()[m.id]) out.push(m.id); // v5.6: each mechanic explained once
    if (board.hard && !tipsSeen().hard) out.push('hard');
    if (game.faces.some((f) => C.BONUS_SETS.seasons.includes(f)) && !tipsSeen().seasons) out.push('seasons');
    if (game.faces.some((f) => C.BONUS_SETS.lucky.includes(f)) && !tipsSeen().lucky) out.push('lucky');
    if (rare && !tipsSeen().rare) out.push('rare');
    return out;
  }

  // ---------------------------------------------------------------- fish sheet (5.2)
  /** What fish are, how you earn them and what they buy: every number comes from the live economy constants. */
  function openFish() {
    clockTick();
    const chip = (v) => `<span class="fish-amt">${v}</span>`;
    const free = (n, what) => n > 0 ? `<small>${n} free ${what} left, then</small>` : '';
    $('fishBal').textContent = P.fish;
    $('fishEarn').innerHTML = [
      ['Clear a board', `+${PAY.clear}`],
      ['Clear it without hints or shuffles', `+${PAY.noHelp}`],
      ['Purr chains: quick matches in a row', `+1 each, up to +${PAY.chainMax}`],
      ["Clear today's Daily puzzle", `+${PAY.daily} bonus`],
    ].map(([a, v]) => `<li><span>${a}</span>${chip('🐟 ' + v)}</li>`).join('');
    const uf = P.current && game && !$('play').hidden ? P.current.undoFree : UNDO_FREE;
    $('fishSpend').innerHTML = [
      ['Extra hint', free(P.hints, P.hints === 1 ? 'hint' : 'hints'), HELP_COST],
      ['Extra shuffle', free(P.shuffles, P.shuffles === 1 ? 'shuffle' : 'shuffles'), HELP_COST],
      ['Undo', `<small>${UNDO_FREE} free per board${P.current && !$('play').hidden ? ` (${uf} left here)` : ''}, then</small>`, UNDO_COST],
      ['Revive', '<small>first one free on each board, then</small>', REVIVE_COST],
    ].map(([a, note, c]) => `<li><span>${a}${note}</span>${chip('🐟 ' + c)}</li>`).join('');
    const ff = MCFG.rewarded.placements.freeFish || { fish: 20, perDay: 3 }, fr = MON.rewardedStatus('freeFish');
    $('fishAdAmt').textContent = `🐟 +${ff.fish}`;
    $('fishAdTitle').textContent = 'Free fish: watch a short ad';
    $('fishAdNote').textContent = fr.ok ? `${fr.left} of ${ff.perDay} left today` : 'All used today. More tomorrow!';
    $('fishAd').disabled = !fr.ok;
    $('fishScrim').hidden = false; $('fishSheet').hidden = false;
    clockTick();
    sfx('tap');
  }
  function closeFish() { clockTick(); $('fishScrim').hidden = true; $('fishSheet').hidden = true; clockTick(); }
  $('purseHome').addEventListener('click', click(openFish));
  $('pursePlay').addEventListener('click', click(() => { if (!$('tipCard').hidden) return; openFish(); }));
  $('winFishMore').addEventListener('click', click(openFish));
  $('fishClose').addEventListener('click', click(closeFish));
  $('fishAd').addEventListener('click', click(async () => {
    const ff = MCFG.rewarded.placements.freeFish || { fish: 20 };
    const r = await MON.showRewarded('freeFish');
    if (r.rewarded) { P.fish += ff.fish; save(); toast(`+${ff.fish} fish!`, 1800); sfx('star', 3); } else if (!r.capped) toast('No reward: the ad was closed early.', 2200);
    updatePurses(); openFish();
  }));
  $('fishShop').addEventListener('click', click(() => { closeFish(); openStore(); }));
  function updatePurses() { $('purseHome').innerHTML = purse(); if (game) refresh(); if (!$('fishSheet').hidden) $('fishBal').textContent = P.fish; }

  // ---------------------------------------------------------------- shop (5.3, mock store on the web)
  function storeCard(p) {
    const owned = !MON.canBuy(p.id), g = p.grants || {};
    const fish = g.fish ? `${g.fish.toLocaleString('en-US')} fish` : '';
    const icon = p.key === 'removeAds' ? '<span class="store-ico noads" aria-hidden="true">AD</span>' : p.key === 'starter' ? '<img class="store-ico" src="art/logo.svg" alt="">' : `<span class="store-ico fish" aria-hidden="true">${g.fish >= 3000 ? '🐟🐟🐟' : g.fish >= 1000 ? '🐟🐟' : '🐟'}</span>`;
    return `<button class="store-item ${p.key}${owned ? ' owned' : ''}" data-buy="${p.id}" ${owned ? 'disabled' : ''}>
      ${p.tag ? `<i class="store-tag">${p.tag}</i>` : ''}${icon}
      <span class="store-txt"><b>${p.name}</b><small>${p.blurb || fish}</small></span>
      <span class="store-price">${owned ? 'Owned ✓' : p.price}${owned ? '' : '<small>test</small>'}</span></button>`;
  }
  function renderStore() {
    const ps = MON.products(), by = (k) => ps.filter((p) => p.key === k);
    const packs = ps.filter((p) => p.type === 'consumable');
    $('storeList').innerHTML = by('starter').map(storeCard).join('') + by('removeAds').map(storeCard).join('') +
      `<h4 class="store-h">Fish packs <small>You have 🐟 ${P.fish}</small></h4><div class="store-packs">${packs.map(storeCard).join('')}</div>`;
  }
  function openStore() { clockTick(); renderStore(); $('storeScrim').hidden = false; $('storeSheet').hidden = false; clockTick(); }
  function closeStore() { clockTick(); $('storeScrim').hidden = true; $('storeSheet').hidden = true; clockTick(); }
  $('storeList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-buy]'); if (!b || b.disabled) return;
    sfx('click');
    const r = await MON.purchase(b.dataset.buy);
    if (!r.ok) { if (r.cancelled) toast('Purchase cancelled. No charge.', 1800); renderStore(); return; }
    if (r.fish) P.fish += r.fish;
    save(); updatePurses(); renderStore();
    const bits = [r.adFree ? 'Ads between boards removed' : '', r.fish ? `+${r.fish.toLocaleString('en-US')} fish` : '', r.rareCat ? 'a rare cat will appear on an upcoming board' : ''].filter(Boolean);
    toast(`Thank you! ${bits.join(' · ')} (test purchase)`, 3200); sfx('win');
  });
  $('storeRestore').addEventListener('click', click(async () => {
    const r = await MON.restorePurchases();
    renderStore(); updatePurses();
    toast(r.restored.length ? `Restored: ${r.restored.map((id) => (MON.product(id) || {}).name).join(', ')}` : r.owned.length ? 'Your purchases are already active.' : 'No purchases to restore.', 2600);
  }));
  $('storeClose').addEventListener('click', click(closeStore));
  $('storeScrim').addEventListener('click', closeStore);
  $('btnShop').addEventListener('click', click(openStore));
  $('optShop').addEventListener('click', click(() => { hideSheets(); openStore(); }));

  // ---------------------------------------------------------------- developer: ad test mode (testMode builds only)
  const mmss = (ms) => { const t = Math.ceil(ms / 1000); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  function devStatus() {
    const m = P.monetize, nextBoard = board && !$('play').hidden ? board : BOARDS.find((b) => !P.cleared[b.boardId]) || BOARDS[BOARDS.length - 1];
    const highest = Math.max(0, ...Object.keys(P.cleared).map(Number).filter((n) => n > 0 && P.cleared[n]));
    const sim = Object.assign({}, m, { boardsSinceAd: m.boardsSinceAd + 1 }); // as if the current board just ended
    const c = MZ.interstitialCheck(sim, MCFG, { boardId: nextBoard.isDaily ? 'daily' : nextBoard.boardId, highestCleared: highest, now: Date.now(), noAds: params.has('noads') });
    const rw = MZ.rewardedCheck(m, MCFG, 'freeFish', Date.now()), day = m.rewardedDay;
    const lines = [
      c.show ? '<b class="ok">Next ad: at the end of this board</b>' : `<b>Next ad: not yet</b> · ${c.reasons.join(' · ')}`,
      `Play since last ad <b>${mmss(m.playMsSinceAd)}</b> / ${mmss(c.rules.minPlaySecondsSinceAd * 1000)}${c.waitMs ? ` (countdown <b>${mmss(c.waitMs)}</b>)` : ''} · boards since ad ${m.boardsSinceAd} / ${c.rules.minBoardsBetween}`,
      `Session ${m.sessions} · Remove Ads: ${m.adFree ? 'yes' : 'no'} · ads shown ${m.interstitials} · rewarded today ${day.day === MZ.dayKey(Date.now()) ? day.count : 0} / ${MCFG.rewarded.dailyCap} (free fish ${rw.left} left)`,
      `Owned: ${Object.keys(m.owned).map((id) => (MON.product(id) || { name: id }).name).join(', ') || 'nothing'}${m.pendingRare ? ` · rare cats pending ${m.pendingRare}` : ''}`,
    ];
    $('devStatus').innerHTML = lines.join('<br>');
    $('optAdFast').checked = !!m.dev.fastRules;
    $('optUnlockAll').checked = unlockAll(); $('optUnlockAll').disabled = params.has('unlockall');
  }
  $('devBox').hidden = !MCFG.testMode && !params.has('dev');
  setInterval(() => { if (!$('setSheet').hidden && !$('devBox').hidden) devStatus(); }, 1000);
  $('optUnlockAll').addEventListener('change', () => {
    P.settings.unlockAll = $('optUnlockAll').checked; save(); devStatus();
    toast(P.settings.unlockAll ? 'All boards unlocked for testing.' : 'Locks back on: boards open as you beat them.', 2200);
    if (!$('home').hidden) renderHome();
  });
  $('optAdFast').addEventListener('change', () => { P.monetize.dev.fastRules = $('optAdFast').checked; save(); devStatus(); });
  $('devInter').addEventListener('click', click(async () => { await MON.showInterstitial('dev_force'); devStatus(); }));
  $('devReward').addEventListener('click', click(async () => { const r = await MON.showRewarded('freeFish', true); toast(r.rewarded ? 'Rewarded test ad completed (no reward granted from the dev button).' : 'Closed early: no reward.', 2600); devStatus(); }));
  $('devResetBuys').addEventListener('click', click(() => { MON.resetPurchases(); updatePurses(); devStatus(); toast('Test purchases reset (save and mock App Store account).', 2400); }));
  $('fishScrim').addEventListener('click', closeFish);

  // test / screenshot hooks (no UI)
  window.__purr = {
    get game() { return game; }, tap: onTap, undo, hint, shuffle, idle, flush,
    get busy() { return busy || running; }, get vt() { return vt.map((e) => e.tile); },
    get rare() { return rare; }, get hintMarks() { return hintMarks; }, get profile() { return P; },
    get tipOpen() { return tipOpen; }, clockRunning, openHowto, get els() { return els; }, get board() { return board; }, refresh, finish, revive, closeTip, C,
    get coach() { return { tile: coachI, under: coachU, stage: coachStage }; }, openFish, openStore, MON, MZ, devStatus,
    PG, startBoard, boardOpen, dailyOpen, renderHome, homeTarget, get justUnlocked() { return justUnlocked; },
  };

  document.addEventListener('touchstart', () => {}, { passive: true }); // lets iOS Safari apply :active (button press-down)
  // ---------------------------------------------------------------- boot
  applySettings();
  startAmbience();
  if (migratedNote) { save(); setTimeout(() => toast(migratedNote, 4600), 700); }
  else if (needsPersist) save();
  const scr = params.get('screen');
  if (params.has('daily')) {
    startBoard('daily', { daily: true, restart: true }); // guarded: locked Daily -> home + toast
  } else if (params.has('board')) {
    if (startBoard(Number(params.get('board')), { restart: params.has('fresh') })) {
    const k = Number(params.get('moves') || 0);
    for (let m = 0; m < k && game.solution && m < game.solution.length; m++) game.tap(game.solution[m]);
    if (k) { persist(); refresh(); renderTrayInstant(); }
    if (params.has('hint')) hint();
    if (params.has('win')) { for (const t of game.solution) if (game.present[t]) game.tap(t); renderTrayInstant(); win(); }
    if (params.has('dead')) showDead();
    }
  } else if (scr === 'album') { renderAlbum(); show('album'); }
  else if (P.current) { startBoard(P.current.boardId); }
  else if (Object.keys(P.cleared).length === 0 && scr !== 'home') { startBoard(1); } // Section 9: board 1 is already dealt
  else { renderHome(); show('home'); }
})();
