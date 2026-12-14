// The word list is at the bottom of this file.
loadThemeWords();

(() => {
  'use strict';
  console.log('Scrabble AI build: fair-v12 (equal tiles, 4 hints/swaps)');

  function mountTvPortraitFrame() {
    if (window.self !== window.top || !window.matchMedia) return false;
    const mq = window.matchMedia('(max-aspect-ratio: 11/10) and (min-width: 1700px) and (min-height: 3000px)');
    if (!mq.matches) return false;
    const BASE_W = 720, BG = '#fff6e3';
    const root = document.documentElement, body = document.body;
    Array.from(body.children).forEach((el) => { if (el.tagName !== 'SCRIPT') el.remove(); });
    root.style.cssText += ';margin:0;padding:0;height:100%;overflow:hidden;background:' + BG;
    body.style.cssText += ';margin:0;padding:0;height:100%;overflow:hidden;background:' + BG + ';background-image:none';
    const frame = document.createElement('iframe');
    frame.title = 'Scrabble Words';
    frame.setAttribute('allow', 'autoplay; fullscreen');
    frame.style.cssText = 'position:fixed;left:0;top:0;border:0;display:block;transform-origin:0 0;background:' + BG;
    function layout() {
      const scale = window.innerWidth / BASE_W;
      frame.style.width = BASE_W + 'px';
      frame.style.height = Math.round(window.innerHeight / scale) + 'px';
      frame.style.transform = 'scale(' + scale + ')';
    }
    layout();
    frame.src = window.location.href;
    body.appendChild(frame);
    let t = 0;
    window.addEventListener('resize', () => {
      clearTimeout(t);
      t = setTimeout(() => { if (mq.matches) layout(); else window.location.reload(); }, 150);
    });
    return true;
  }
  if (mountTvPortraitFrame()) return;

  let SIZE = 13;
  let RACK_SIZE = 7; // Easy = 5 tile di rak, level lain = 7
  let CENTER = 6;
  const BINGO_BONUS = 50;
  let BINGO_TILES = RACK_SIZE; // bonus 50 = semua tile di rak terpakai dalam satu giliran

  const THEME_LIST = [...new Set(String(window.THEME_WORDS || '').toLowerCase().split(/[^a-z]+/)
    .filter((w) => w.length >= 2 && w.length <= 15))].sort();
  const THEME_ON = THEME_LIST.length > 0;
  const THEME_SET = new Set(THEME_LIST);
  const THEME_NAME = String(window.THEME_NAME || '').trim();
  // Tech-first ranking of dictionary meanings: only for a tech theme (set window.THEME_TECH_RANK = false for a general list).
  const TECH_RANK = THEME_ON && window.THEME_TECH_RANK !== false;
  const THEME_MEANINGS = window.THEME_MEANINGS || {};
  const WORDS = THEME_LIST;
  const lowerBound = (s) => {
    let lo = 0, hi = WORDS.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (WORDS[m] < s) lo = m + 1; else hi = m; }
    return lo;
  };
  const isWord = (s) => { const i = lowerBound(s); return i < WORDS.length && WORDS[i] === s; };
  const hasPrefix = (s) => { const i = lowerBound(s); return i < WORDS.length && WORDS[i].startsWith(s); };
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

  const SFX = (() => {
    const AC = window.AudioContext || window.webkitAudioContext;
    let ctx = null, master = null, noiseBuf = null, winNodes = [];
    function ensure() {
      if (!AC) return null;
      if (!ctx) {
        try { ctx = new AC(); } catch (e) { return null; }
        master = ctx.createGain();
        master.gain.value = 0.9;
        const comp = ctx.createDynamicsCompressor();
        master.connect(comp); comp.connect(ctx.destination);
        const len = Math.floor(ctx.sampleRate * 0.4);
        noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => { });
      return ctx;
    }
    ['pointerdown', 'touchend', 'keydown'].forEach((ev) => window.addEventListener(ev, ensure, { capture: true, passive: true }));

    function tone(type, f0, f1, t0, dur, vol) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t0);
      if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(master);
      o.start(t0); o.stop(t0 + dur + 0.03);
    }
    function noise(t0, dur, vol, f0, f1, q) {
      const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = noiseBuf;
      f.type = 'bandpass'; f.Q.value = q || 1;
      f.frequency.setValueAtTime(f0, t0);
      if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f); f.connect(g); g.connect(master);
      s.start(t0); s.stop(t0 + dur + 0.02);
    }
    const jitter = () => 0.97 + Math.random() * 0.06;

    function mallet(f, t0, dur, vol) {
      tone('sine', f, 0, t0, dur, vol);
      tone('sine', f * 2, 0, t0, dur * 0.45, vol * 0.22);
      tone('sine', f * 4, 0, t0, 0.04, vol * 0.1);
    }
    const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98];

    return {
      place(who) {
        if (!ensure()) return;
        const t = ctx.currentTime, k = (who === 'cpu' ? 0.85 : 1) * jitter();
        tone('triangle', 240 * k, 95 * k, t, 0.09, 0.55);
        tone('sine', 520 * k, 260 * k, t, 0.04, 0.18);
        noise(t, 0.035, 0.35, 2200 * k, 2200 * k, 0.9);
      },
      whoosh(gain) {
        const small = gain < 8;
        if (ensure()) {
          const t = ctx.currentTime;
          tone('sine', 330, 660, t, 0.1, 0.2);
          if (!small) [659.25, 783.99, 1046.5].forEach((f, i) => mallet(f, t + 0.42 + i * 0.13, 0.22, 0.13 + i * 0.02));
        }
        return small ? 500 : 900;
      },
      count(gain) {
        const n = Math.max(2, Math.min(12, Math.round(gain / 2))), step = 0.09;
        if (ensure()) {
          const t = ctx.currentTime;
          for (let i = 0; i < n; i++) mallet(SCALE[Math.round(i / (n - 1) * (SCALE.length - 1))], t + i * step, 0.12, 0.1);
        }
        return n * step * 1000;
      },
      ding(gain) {
        if (!ensure()) return;
        const t = ctx.currentTime, tail = gain < 8 ? 0.55 : 1;
        mallet(1046.5, t, 0.25 * tail, 0.18);
        [1318.51, 1567.98, 2093].forEach((f, i) => mallet(f, t + 0.09, (0.55 - i * 0.08) * tail, 0.15 - i * 0.04));
        if (gain >= 20) [1567.98, 2093, 2637, 3135.96].forEach((f, i) => mallet(f, t + 0.22 + i * 0.08, 0.3, 0.09));
      },
      wrong() {
        if (!ensure()) return;
        const t = ctx.currentTime;
        [[392, 0, 0.16], [293.66, 0.15, 0.32]].forEach(([f, d, dur]) => {
          tone('triangle', f, f * 0.97, t + d, dur, 0.28);
          tone('sine', f / 2, 0, t + d, dur, 0.12);
        });
      },
      win() {
        if (!ensure()) return;
        this.stopWin();
        const now = ctx.currentTime;
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -10;
        limiter.knee.value = 8;
        limiter.ratio.value = 8;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.25;
        limiter.connect(ctx.destination);
        const out = ctx.createGain();
        out.gain.value = 0.4;
        out.connect(limiter);
        winNodes.push(limiter, out);

        function voice(waves, freq, start, dur, vol, attack) {
          const g = ctx.createGain(), a = now + start;
          g.gain.setValueAtTime(0, a);
          g.gain.linearRampToValueAtTime(vol, a + attack);
          g.gain.exponentialRampToValueAtTime(0.001, a + dur);
          g.connect(out);
          winNodes.push(g);
          waves.forEach(([type, ratio]) => {
            const o = ctx.createOscillator();
            o.type = type;
            o.frequency.setValueAtTime(freq * ratio, a);
            o.connect(g);
            o.start(a); o.stop(a + dur);
            winNodes.push(o);
          });
        }
        const bell = (f, s, d, v) => voice([['sine', 1]], f, s, d, v, 0.02);
        const brass = (f, s, d, v) => voice([['sawtooth', 1], ['square', 1.006]], f, s, d, v, 0.04);

        let t = 0;
        [261.63, 329.63, 392.0, 523.25, 329.63, 392.0, 523.25, 659.25, 392.0, 523.25, 659.25, 783.99, 523.25, 659.25, 783.99, 1046.5]
          .forEach((f) => { bell(f, t, 0.8, 0.25); t += 0.08; });
        t += 0.1;
        [[523.25, 0.15], [523.25, 0.15], [659.25, 0.15], [659.25, 0.15], [783.99, 0.35]].forEach(([f, d]) => {
          brass(f, t, d + 0.5, 0.12);
          brass(f / 2, t, d + 0.5, 0.15);
          bell(f * 2, t, d + 0.5, 0.2);
          t += d + 0.06;
        });
        t += 0.25;
        [261.63, 392.0, 523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((f) => {
          brass(f, t, 4.5, 0.12);
          bell(f, t, 4.5, 0.25);
        });
        for (let i = 0; i < 90; i++) bell(1046.5 + Math.random() * 3500, t + Math.random() * 2.8, 0.8, 0.12);
      },
      stopWin() {
        winNodes.forEach((n) => {
          try { if (n.stop) n.stop(); n.disconnect(); } catch (e) { }
        });
        winNodes = [];
      }
    };
  })();

  const LEVELS = {
    easy: { label: 'Easy', size: 5, tiles: 24, blanks: 3, rack: 5, hint: '5×5 board · 24 tiles. Small board, few tiles, and the computer plays gently.' },
    medium: { label: 'Medium', size: 7, tiles: 30, blanks: 2, hint: '7×7 board · 30 tiles. Bigger board, more tiles, and the computer plays decent words.' },
    hard: { label: 'Hard', size: 9, tiles: 36, blanks: 2, hint: '9×9 board · 36 tiles. Largest board, most tiles, and the computer plays short, modest words.' }
  };
  let TILE_LIMIT = 75;
  let BLANK_COUNT = 2;

  const DIST = {
    A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1, L: 4, M: 2,
    N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1, '?': 2
  };
  const VALUE = {
    A: 1, E: 1, I: 1, O: 1, U: 1, L: 1, N: 1, S: 1, T: 1, R: 1,
    D: 2, G: 2,
    B: 3, C: 3, M: 3, P: 3,
    F: 4, H: 4, V: 4, W: 4, Y: 4,
    K: 5,
    J: 8, X: 8,
    Q: 10, Z: 10,
    '?': 0
  };

  function themeDist(total) {
    const freq = {};
    let sum = 0;
    THEME_LIST.forEach((w) => {
      if (w.length > 9) return;
      for (let i = 0; i < w.length; i++) {
        const k = w[i].toUpperCase();
        freq[k] = (freq[k] || 0) + 1;
        sum++;
      }
    });
    const blanks = BLANK_COUNT;
    const n = total - blanks;
    const rows = Object.keys(freq).map((k) => {
      const x = freq[k] / sum * n;
      return { k, c: Math.floor(x), frac: x - Math.floor(x) };
    });
    let left = n - rows.reduce((a, r) => a + r.c, 0);
    rows.slice().sort((a, b) => b.frac - a.frac).forEach((r) => { if (left > 0) { r.c++; left--; } });
    const out = {};
    rows.forEach((r) => { if (r.c > 0) out[r.k] = r.c; });
    out['?'] = blanks;
    return out;
  }

  const BAG_WORD_MAX = 5;
  function wordBagLetters(total) {
    const blanks = BLANK_COUNT;
    const target = total - blanks;
    const words = THEME_LIST.filter((w) => w.length >= 3 && w.length <= BAG_WORD_MAX);
    let best = [], bestGap = Infinity;
    for (let tries = 0; tries < 80; tries++) {
      const letters = [];
      for (const w of shuffleArray(words.slice())) {
        const left = target - letters.length - w.length;
        if (left < 0 || left === 1 || left === 2) continue;
        for (const ch of w) letters.push(ch.toUpperCase());
        if (!left) break;
      }
      if (letters.length !== target) continue;
      const ratio = letters.filter((c) => 'AEIOU'.includes(c)).length / target;
      const gap = Math.abs(ratio - 0.38);
      if (gap < bestGap) { bestGap = gap; best = letters; }
      if (gap <= 0.03) break;
    }
    if (!best.length) return [];
    for (let i = 0; i < blanks; i++) best.push('?');
    return best;
  }

  const LAYOUTS = {
    5: {
      tw: [[0, 0], [0, 4], [4, 0], [4, 4]],
      dw: [[1, 1], [1, 3], [3, 1], [3, 3]],
      tl: [[0, 2], [2, 0], [2, 4], [4, 2]],
      dl: [[0, 1], [0, 3], [1, 0], [1, 4], [3, 0], [3, 4], [4, 1], [4, 3]]
    },
    7: {
      tw: [[0, 0], [0, 6], [6, 0], [6, 6]],
      dw: [[1, 1], [1, 5], [5, 1], [5, 5]],
      tl: [[0, 3], [3, 0], [3, 6], [6, 3]],
      dl: [[0, 2], [0, 4], [2, 0], [4, 0], [2, 6], [4, 6], [6, 2], [6, 4], [2, 2], [2, 4], [4, 2], [4, 4]]
    },
    9: {
      tw: [[0, 0], [0, 4], [0, 8], [4, 0], [4, 8], [8, 0], [8, 4], [8, 8]],
      dw: [[1, 1], [2, 2], [1, 7], [2, 6], [7, 1], [6, 2], [7, 7], [6, 6]],
      tl: [[1, 3], [1, 5], [3, 1], [5, 1], [3, 7], [5, 7], [7, 3], [7, 5]],
      dl: [[0, 2], [0, 6], [2, 0], [6, 0], [2, 8], [6, 8], [8, 2], [8, 6], [3, 3], [3, 5], [5, 3], [5, 5]]
    },
    11: {
      tw: [[0, 0], [0, 5], [0, 10], [5, 0], [5, 10], [10, 0], [10, 5], [10, 10]],
      dw: [[1, 1], [2, 2], [3, 3], [1, 9], [2, 8], [3, 7], [9, 1], [8, 2], [7, 3], [9, 9], [8, 8], [7, 7]],
      tl: [[1, 4], [1, 6], [4, 1], [6, 1], [4, 9], [6, 9], [9, 4], [9, 6], [4, 4], [4, 6], [6, 4], [6, 6]],
      dl: [[0, 3], [0, 7], [3, 0], [7, 0], [3, 10], [7, 10], [10, 3], [10, 7], [2, 5], [5, 2], [5, 8], [8, 5]]
    },
    13: {
      tw: [[0, 0], [0, 6], [0, 12], [6, 0], [6, 12], [12, 0], [12, 6], [12, 12]],
      dw: [[1, 1], [2, 2], [3, 3], [4, 4], [1, 11], [2, 10], [3, 9], [4, 8],
      [11, 1], [10, 2], [9, 3], [8, 4], [11, 11], [10, 10], [9, 9], [8, 8]],
      tl: [[1, 5], [1, 7], [5, 1], [5, 5], [5, 7], [5, 11], [7, 1], [7, 5], [7, 7], [7, 11], [11, 5], [11, 7]],
      dl: [[0, 3], [0, 9], [3, 0], [3, 12], [9, 0], [9, 12], [12, 3], [12, 9], [2, 6], [6, 2], [6, 10], [10, 6]]
    }
  };
  let premium = [];
  function buildPremium() {
    premium = Array.from({ length: SIZE }, () => Array(SIZE).fill(''));
    const lay = LAYOUTS[SIZE] || LAYOUTS[13];
    Object.keys(lay).forEach((type) => lay[type].forEach(([r, c]) => { premium[r][c] = type; }));
    premium[CENTER][CENTER] = 'c';
  }
  const PREMIUM_LABEL = { tw: 'TW', dw: 'DW', tl: 'TL', dl: 'DL', c: '★' };

  const $ = (s) => document.querySelector(s);
  const boardEl = $('#board');
  const rackEl = $('#rack');
  const msgEl = $('#message');
  const scoreEl = $('#score');
  const bagEl = $('#bagCount');
  const cpuScoreEl = $('#cpuScore');
  const cardYou = $('#cardYou');
  const cardCpu = $('#cardCpu');
  const cpuStatus = $('#cpuStatus');
  const levelHint = $('#levelHint');
  const btns = {
    submit: $('#btnSubmit'), shuffle: $('#btnShuffle'), swap: $('#btnSwap'),
    hint: $('#btnHint'), more: $('#btnMore')
  };
  const dlgMore = $('#dlgMore');
  const dlgBlank = $('#dlgBlank');
  const dlgEnd = $('#dlgEnd');
  const startScreen = $('#startScreen');
  const appEl = $('#app');
  const startForm = $('#startForm');
  const inpName = $('#inpName');
  const nameErr = $('#nameErr');
  const playerEl = $('#playerName');
  const inpName2 = $('#inpName2'), p2Combo = $('#p2Combo'), p2Menu = $('#p2Menu');
  let p2Mode = 'solo';
  const dlgHand = $('#dlgHand');

  let board, bag, rack, aiRack, selectedId, score, aiScore, history, over, busy, tileSeq;
  let turn = 'you', moveSeq = 0, lastCpu = new Set(), gameSeq = 0, level = 'easy';
  let hint = null;
  let duo = false, activeP = 1, p2Name = '';
  const curName = () => (duo && activeP === 2 ? p2Name : playerName);
  const otherName = () => (activeP === 1 ? p2Name : playerName);
  let cpuCounting = false, cpuAnimSeq = 0;
  let selWord = new Set(), selCell = -1, infoSeq = 0;
  let flashCls = new Map(), flashSeq = 0;
  const SPARKLE_MIN = 4;
  let pvEls = [], pvSig = '', pvTimer = 0, pvFrozen = false;
  const pvResult = new Map();
  let youCounting = false, youAnimSeq = 0;
  const HINTS_PER_GAME = 4;
  let hintsLeft = HINTS_PER_GAME;
  const SWAPS_PER_GAME = 4;
  let swapsLeft = SWAPS_PER_GAME, swapsTotal = SWAPS_PER_GAME;
  const CPU_HINTS_PER_GAME = HINTS_PER_GAME;
  let cpuSwapsLeft = SWAPS_PER_GAME, cpuHintsLeft = CPU_HINTS_PER_GAME, cpuPasses = 0;
  let cpuTurns = 0, cpuPassAt = 3, cpuLastHint = -9;
  let endPass = 0, reshuffled = false, answeredAfter = false;
  const CPU_HINT_GAIN = 10;
  const cpuQ = { swap: $('#cpuSwapLeft'), hint: $('#cpuHintLeft') };
  function updateCpuBadges() {
    const vals = { swap: cpuSwapsLeft, hint: cpuHintsLeft };
    Object.keys(vals).forEach((k) => {
      if (!cpuQ[k]) return;
      cpuQ[k].textContent = vals[k];
      const chip = cpuQ[k].parentElement;
      chip.classList.toggle('none', vals[k] <= 0);
      chip.classList.toggle('low', vals[k] === 1);
    });
  }
  const swapCountEl = $('#swapCount');
  const dlgSwap = $('#dlgSwap'), swGrid = $('#swGrid'), swSlots = $('#swSlots'), swSub = $('#swSub'), swBag = $('#swBag'), swLeft = $('#swLeft'), btnDoSwap = $('#btnDoSwap');
  let swapSel = [];
  const ICON_SUBMIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
  const ICON_PASS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6.5l6 5.5-6 5.5M13 6.5l6 5.5-6 5.5"/></svg>';
  let submitMode = '';
  const hintCountEl = $('#hintCount');
  const cellEls = [];
  const dictCache = new Map();
  const boardWrapEl = document.querySelector('.board-wrap');
  const cpuBadge = document.createElement('div');
  cpuBadge.className = 'cpu-badge';
  cpuBadge.setAttribute('aria-hidden', 'true');
  boardWrapEl.appendChild(cpuBadge);

  const ZOOM_SCALE = 2, ZOOM_MAX_BOARD = 560;
  const ZOOM_LIMIT = 4;
  const PAN_START_PX = 8;
  let view = { s: 1, tx: 0, ty: 0 };
  let zoomed = false, autoZoom = false, zoomTimer = 0, viewSuppress = false;

  function clampView() {
    const W = boardEl.offsetWidth || 0, min = W - W * view.s;
    view.tx = Math.min(0, Math.max(min, view.tx));
    view.ty = Math.min(0, Math.max(min, view.ty));
  }
  function applyView() {
    boardEl.style.transformOrigin = '0 0';
    boardEl.style.transform = 'translate(' + view.tx + 'px,' + view.ty + 'px) scale(' + view.s + ')';
  }
  function showZoomed() {
    clearTimeout(zoomTimer);
    boardWrapEl.classList.add('zoomed');
    zoomed = true;
  }

  /* Zoom aktif di HP (papan kecil) dan juga di tablet/iPad (layar sentuh),
     tapi tidak di desktop dengan mouse maupun layar TV raksasa. */
  function zoomAllowed(W) {
    if (W <= ZOOM_MAX_BOARD) return true;
    const touch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    const big = Math.max(window.innerWidth || 0, window.innerHeight || 0);
    return touch && big <= 1500;
  }

  function zoomTo(r, c) {
    const W = boardEl.offsetWidth;
    if (!W || SIZE <= 9 || !zoomAllowed(W)) return;
    const s = Math.max(view.s, ZOOM_SCALE), cs = W / SIZE;
    view.s = s;
    view.tx = W / 2 - (c + 0.5) * cs * s;
    view.ty = W / 2 - (r + 0.5) * cs * s;
    clampView();
    showZoomed();
    applyView();
    autoZoom = true;
  }

  function zoomOut() {
    if (!zoomed) return;
    zoomed = false;
    autoZoom = false;
    view = { s: 1, tx: 0, ty: 0 };
    boardEl.style.transform = 'translate(0px,0px) scale(1)';
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => {
      if (zoomed) return;
      boardWrapEl.classList.remove('zoomed');
      boardEl.style.transform = '';
    }, 450);
  }

  (function initPinchZoom() {
    const pts = new Map();
    let pinch = null, panning = false, moved = false, raf = 0;
    let geo = { l: 0, t: 0, k: 1, ox: 0, oy: 0 };

    function measure() {
      const r = boardWrapEl.getBoundingClientRect();
      geo = { l: r.left, t: r.top, k: boardWrapEl.offsetWidth ? r.width / boardWrapEl.offsetWidth : 1, ox: boardEl.offsetLeft, oy: boardEl.offsetTop };
    }
    const local = (e) => ({ x: (e.clientX - geo.l) / geo.k - geo.ox, y: (e.clientY - geo.t) / geo.k - geo.oy });
    function mid() {
      const p = Array.from(pts.values());
      return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) };
    }
    function schedule() {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; applyView(); });
    }
    function beginGesture() {
      autoZoom = false;
      showZoomed();
      boardWrapEl.classList.add('gesturing');
    }

    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      if (document.body.classList.contains('is-dragging')) return;
      if (pts.size === 0) {
        if (!boardWrapEl.contains(e.target)) return;
        measure();
      }
      const l = local(e);
      pts.set(e.pointerId, { x: l.x, y: l.y, pan: !e.target.closest('.cell.tile.pending') });
      if (pts.size === 2) {
        const m = mid();
        pinch = { d0: Math.max(m.d, 1), s0: view.s, p: { x: (m.x - view.tx) / view.s, y: (m.y - view.ty) / view.s } };
        panning = false;
        moved = true;
        beginGesture();
      }
    }, true);

    window.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const l = local(e), dx = l.x - p.x, dy = l.y - p.y;
      p.x = l.x; p.y = l.y;
      if (pinch && pts.size >= 2) {
        const m = mid();
        const s = Math.min(ZOOM_LIMIT, Math.max(1, pinch.s0 * (m.d / pinch.d0)));
        view.s = s;
        view.tx = m.x - pinch.p.x * s;
        view.ty = m.y - pinch.p.y * s;
        clampView();
        schedule();
        e.preventDefault();
        return;
      }
      if (pts.size === 1 && zoomed && view.s > 1.01 && p.pan && !document.body.classList.contains('is-dragging')) {
        if (!panning) {
          p.acc = (p.acc || 0) + Math.hypot(dx, dy);
          if (p.acc < PAN_START_PX) return;
          panning = true;
          moved = true;
          beginGesture();
          return;
        }
        view.tx += dx;
        view.ty += dy;
        clampView();
        schedule();
        e.preventDefault();
        return;
      }
    }, { passive: false });

    function end(e) {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 0) {
        panning = false;
        boardWrapEl.classList.remove('gesturing');
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        applyView();
        if (moved) {
          viewSuppress = true;
          setTimeout(() => { viewSuppress = false; }, 80);
          moved = false;
        }
        if (zoomed && view.s < 1.05) zoomOut();
      } else if (pts.size === 1) {
        const only = Array.from(pts.values())[0];
        only.acc = PAN_START_PX;
        panning = true;
      }
    }
    /* iPad/iOS Safari: cegah pinch di papan memperbesar seluruh halaman. */
    ['gesturestart', 'gesturechange'].forEach((n) => {
      document.addEventListener(n, (e) => { if (boardWrapEl.contains(e.target)) e.preventDefault(); }, { passive: false });
    });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);

    boardWrapEl.addEventListener('click', (e) => {
      if (viewSuppress) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  })();
  let gameStartedAt = Date.now();

  const _params = new URLSearchParams(window.location.search);
  const _configRaw = _params.get('config') || null;
  const _rcKey = _params.get('rcKey') || null;
  let db = null;

  function initFirebase() {
    if (!_configRaw) {
      console.warn('[Leaderboard] Firebase config missing. Pass ?config=BASE64 in the URL. Scores are not saved.');
      return false;
    }
    let firebaseConfig;
    try {
      firebaseConfig = JSON.parse(atob(_configRaw.replace(/ /g, '+')));
    } catch (err) {
      console.error('[Leaderboard] Failed to decode Firebase config:', err);
      return false;
    }
    if (typeof firebase === 'undefined' || !firebase.initializeApp) {
      console.error('[Leaderboard] Firebase SDK not loaded.');
      return false;
    }
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    if (_rcKey && firebase.appCheck) {
      try { firebase.appCheck().activate(_rcKey, true); } catch (e) { }
    }
    db = firebase.firestore();
    return true;
  }

  const Leaderboard = (() => {
    const COLLECTION = 'SimulasiInteraktif', DOC = 'ScrabbleWords', TOP = 5;
    const ref = () => db.collection(COLLECTION).doc(DOC).collection('Leaderboards');
    const sort = (list) => list.sort((a, b) =>
      (b.score || 0) - (a.score || 0) ||
      (a.totalTime == null ? 1e9 : a.totalTime) - (b.totalTime == null ? 1e9 : b.totalTime));

    function save({ name, score, totalTime, level }) {
      if (!db) return Promise.resolve(null);
      const entry = { name: name || 'Player', score, totalTime: Math.round(totalTime), level };
      return ref()
        .add({ ...entry, date: firebase.firestore.FieldValue.serverTimestamp() })
        .then((d) => d.id)
        .catch((err) => { console.error('Error saving score to Firebase:', err); return null; });
    }

    function top(level, cb, n = TOP) {
      if (!db) { cb([]); return; }
      ref()
        .where('level', '==', level)
        .get()
        .then((snap) => cb(sort(snap.docs.map((d) => ({ id: d.id, ...d.data() }))).slice(0, n)))
        .catch(() => cb([]));
    }
    return { save, top, online: () => !!db };
  })();
  initFirebase();

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
  const fmtTime = (sec) => {
    if (sec == null) return '–';
    const m = Math.floor(sec / 60), r = sec % 60;
    return m > 0 ? m + 'm ' + String(r).padStart(2, '0') + 's' : sec + 's';
  };
  function lbDate(d) {
    if (!d) return '–';
    const dt = d.toDate ? d.toDate() : new Date(d);
    return isNaN(dt) ? '–' : dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function lbTableHTML(rows, hlId, showDate, msg) {
    const medal = ['🥇', '🥈', '🥉'], cls = ['lb-gold', 'lb-silver', 'lb-bronze'];
    const body = msg
      ? '<tr><td colspan="' + (showDate ? 5 : 4) + '" class="lb-none">' + esc(msg) + '</td></tr>'
      : rows.length
        ? rows.map((x, i) =>
          '<tr class="' + (cls[i] || '') + (hlId && x.id === hlId ? ' me' : '') + '"><td>' + (medal[i] || (i + 1)) +
          '</td><td class="nm">' + esc(x.name) + '</td><td><b>' + esc(x.score) + '</b></td><td>' + fmtTime(x.totalTime) + '</td>' +
          (showDate ? '<td>' + lbDate(x.date) + '</td>' : '') + '</tr>').join('')
        : '<tr><td colspan="' + (showDate ? 5 : 4) + '" class="lb-none">No scores yet. Be the first to win!</td></tr>';
    return '<table class="lbt"><thead><tr><th>#</th><th>Name</th><th>Score</th><th>Time</th>' +
      (showDate ? '<th>Date</th>' : '') + '</tr></thead><tbody>' + body + '</tbody></table>';
  }

  const dlgLB = $('#dlgLB');
  let lbLevel = 'easy', lbTok = 0;
  function renderLB() {
    const lv = lbLevel, tok = ++lbTok, box = $('#lbBody');
    document.querySelectorAll('#dlgLB .lb-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.lv === lv));
    const lbScroll = (n) => box.classList.toggle('no-scroll', n <= 5);
    if (!Leaderboard.online()) { lbScroll(0); box.innerHTML = lbTableHTML([], null, true); return; }
    lbScroll(0);
    box.innerHTML = lbTableHTML([], null, true, 'Loading…');
    Leaderboard.top(lv, (rows) => { if (tok === lbTok) { lbScroll(rows.length); box.innerHTML = lbTableHTML(rows, null, true); } }, 1000);
  }
  function openLB() { lbLevel = level; renderLB(); dlgLB.showModal(); }

  let endLbTok = 0;
  async function showEndLeaderboard(save, totalTime, manualWin) {
    const tok = ++endLbTok, lv = level, box = $('#endLB');
    const title = '<h3 class="lb-h">🏆 Top 5 · ' + LEVELS[lv].label + '</h3>';
    const draw = (table, note, fade) => {
      box.innerHTML = title + '<div class="lb-box">' + table + '</div><p class="lb-note' + (fade ? ' lb-msg-fade' : '') + '">' +
        (note ? esc(note) : '&nbsp;') + '</p>';
    };
    if (!Leaderboard.online()) { draw(lbTableHTML([], null, false), ''); return; }
    draw(lbTableHTML([], null, false, 'Loading…'), '');
    let myId = null, note = '';
    if (save) {
      myId = await Leaderboard.save({ name: playerName, score, totalTime, level: lv });
      if (tok !== endLbTok) return;
      note = myId ? 'Your score was saved!' : 'Could not save your score. Check your internet connection.';
    } else if (manualWin) {
      note = 'Scores are saved only when a game ends normally.';
    }
    Leaderboard.top(lv, (rows) => {
      if (tok !== endLbTok) return;
      draw(lbTableHTML(rows.slice(0, 5), myId, false), note, !!myId);
      if (myId) {
        const el = box.querySelector('.lb-note');
        if (el) setTimeout(() => { el.style.opacity = '0'; }, 2000);
      }
    });
  }

  const confetti = (() => {
    const cv = $('#confetti'), cx = cv.getContext('2d');
    const COLORS = ['#ffc83d', '#4d8dff', '#ff5a4f', '#2fd1a4', '#ffffff', '#f6a623', '#c46bff'];
    let parts = [], raf = 0, W = 0, H = 0, until = 0;
    function size() {
      const d = Math.min(2, window.devicePixelRatio || 1);
      W = window.innerWidth; H = window.innerHeight;
      cv.width = W * d; cv.height = H * d;
      cx.setTransform(d, 0, 0, d, 0, 0);
    }
    const mk = (x, y, vx, vy) => ({
      x, y, vx, vy, w: 5 + Math.random() * 4, h: 3 + Math.random() * 4, r: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.4, c: COLORS[(Math.random() * COLORS.length) | 0], g: 0.12 + Math.random() * 0.08
    });
    function frame(now) {
      cx.clearRect(0, 0, W, H);
      if (now < until && Math.random() < 0.35) parts.push(mk(Math.random() * W, -12, (Math.random() - 0.5) * 2, 2 + Math.random() * 2.5));
      parts = parts.filter((p) => p.y < H + 30);
      parts.forEach((p) => {
        p.vy += p.g; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        cx.save(); cx.translate(p.x, p.y); cx.rotate(p.r);
        cx.fillStyle = p.c; cx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        cx.restore();
      });
      raf = (parts.length || now < until) ? requestAnimationFrame(frame) : 0;
    }
    function stop() { cancelAnimationFrame(raf); raf = 0; parts = []; cx.clearRect(0, 0, W, H); }
    function go() {
      stop();
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      size();
      for (let i = 0; i < 45; i++) {
        const a = (50 + Math.random() * 30) * Math.PI / 180, sp = 10 + Math.random() * 10;
        parts.push(mk(0, H, Math.cos(a) * sp, -Math.sin(a) * sp), mk(W, H, -Math.cos(a) * sp, -Math.sin(a) * sp));
      }
      until = performance.now() + 2500;
      raf = requestAnimationFrame(frame);
    }
    return { go, stop };
  })();

  (function () {
    const pill = document.querySelector('#startScreen .theme-pill');
    if (!pill) return;
    if (!THEME_NAME) return;
    const t = pill.querySelector('.theme-pill-text');
    if (t) t.textContent = THEME_NAME;
    pill.style.display = '';
  })();
  const THEME_STORE = 'scrabble-words-theme';
  const themeBtn = $('#btnTheme');
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  function applyTheme(t, save) {
    document.documentElement.setAttribute('data-theme', t);
    themeBtn.setAttribute('aria-label', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    themeBtn.title = t === 'dark' ? 'Light theme' : 'Dark theme';
    if (themeMeta) themeMeta.setAttribute('content', t === 'dark' ? '#0f1b3d' : '#fff6e3');
    const csMeta = document.querySelector('meta[name="color-scheme"]');
    if (csMeta) csMeta.setAttribute('content', t === 'dark' ? 'dark' : 'only light');
    if (save) { try { localStorage.setItem(THEME_STORE, t); } catch (e) { } }
  }
  applyTheme(document.documentElement.getAttribute('data-theme') || 'light', false);
  themeBtn.addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
  });

  (function liveViewportHeight() {
    const root = document.documentElement;
    const portrait = window.matchMedia ? window.matchMedia('(max-aspect-ratio: 11/10) and (max-width: 1100px)') : null;
    const portraitAny = window.matchMedia ? window.matchMedia('(max-aspect-ratio: 11/10)') : null;
    const $q = (s) => document.querySelector(s);
    let t = 0, lastH = 0;

    function applyVh() {
      if (!portraitAny || !portraitAny.matches || !root.classList.contains('hide-bar')) { root.style.removeProperty('--vh'); lastH = 0; return; }
      const h = Math.round(window.innerHeight || 0);
      if (h && Math.abs(h - lastH) >= 2) { lastH = h; root.style.setProperty('--vh', h + 'px'); }
    }

    function fitBoard() {
      const app = $q('#app'), layout = $q('.layout'), bw = $q('.board-wrap'), bar = $q('.actions');
      if (!portrait || !portrait.matches || !app || app.hidden || !layout || !bw || !bar) { root.style.removeProperty('--board'); return; }
      root.style.removeProperty('--board');
      const b0 = bw.getBoundingClientRect().width;
      let top = Infinity, bottom = -Infinity;
      ['.scoreboard', '.board-wrap', '.message', '.rack-card', '.legend', '.panel > .mw-foot'].forEach((s) => {
        const el = $q(s);
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (!r.height) return;
        top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom);
      });
      if (!isFinite(top) || !b0) return;
      const lay = layout.getBoundingClientRect();
      const padTop = parseFloat(getComputedStyle(layout).paddingTop) || 0;
      const avail = bar.getBoundingClientRect().top - 10 - (lay.top + padTop);
      const used = bottom - top;
      const cap = Math.min(layout.clientWidth - 14, 700);
      const nb = Math.max(200, Math.min(cap, b0 + (avail - used)));
      root.style.setProperty('--board', Math.floor(nb) + 'px');
    }

    function run() { applyVh(); requestAnimationFrame(fitBoard); }
    const later = () => { clearTimeout(t); t = setTimeout(run, 120); };
    window.addEventListener('resize', later);
    window.addEventListener('orientationchange', () => setTimeout(run, 250));
    window.addEventListener('load', run);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
    const app = $q('#app');
    if (app && window.MutationObserver) new MutationObserver(run).observe(app, { attributes: true, attributeFilter: ['hidden'] });
    run();
  })();

  /* Landscape: kecilkan papan seperlunya agar footer muat di bawahnya. */
  (function fitPageFooter() {
    const root = document.documentElement;
    const app = document.querySelector('#app');
    const bw = document.querySelector('.board-wrap');
    const foot = document.querySelector('.mw-foot-page');
    if (!app || !bw || !foot || !window.matchMedia) return;
    const landscape = matchMedia('(min-aspect-ratio: 11/10)');
    let t = 0, mine = '';
    function fit() {
      if (mine && root.style.getPropertyValue('--board') === mine) root.style.removeProperty('--board');
      mine = '';
      if (!landscape.matches || app.hidden || !foot.offsetHeight) return;
      /* Ukuran huruf di layar disamakan dengan footer halaman depan,
         walaupun #app sedang diperkecil/diperbesar (transform / zoom). */
      /* Ukuran huruf root di dalam game berbeda dengan di halaman depan,
         jadi dihitung ulang memakai rumus halaman depan (lihat html & .start-foot di style.css). */
      const rootPx = Math.max(14, Math.min(26, window.innerWidth * 0.005 + 10));
      const rem = matchMedia('(orientation: landscape) and (max-height: 520px)').matches ? 0.62
        : matchMedia('(max-width: 480px)').matches ? 0.65 : 0.7;
      const scale = app.contains(foot) ? ((app.offsetWidth ? app.getBoundingClientRect().width / app.offsetWidth : 1) || 1) : 1;
      foot.style.fontSize = (rootPx * rem / scale) + 'px';
      /* Ulangi: perubahan --board bisa ikut menggeser posisi elemen lain. */
      for (let n = 0; n < 4; n++) {
        const ar = app.getBoundingClientRect();
        const k = (app.offsetHeight ? ar.height / app.offsetHeight : 1) || 1;
        const r = bw.getBoundingClientRect();
        const gap = (foot.getBoundingClientRect().top - r.bottom) / k;
        if (gap >= 2) return;
        mine = Math.floor(r.width / k - (2 - gap)) + 'px';
        root.style.setProperty('--board', mine);
      }
    }
    const run = () => { clearTimeout(t); t = setTimeout(fit, 220); };
    window.addEventListener('resize', run);
    window.addEventListener('orientationchange', run);
    window.addEventListener('load', run);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
    if (window.MutationObserver) new MutationObserver(run).observe(app, { attributes: true, attributeFilter: ['hidden'] });
    run();
  })();

  (function fitLegend() {
    const lg = document.querySelector('.legend');
    if (!lg) return;
    let lastW = -1;
    function fit(force) {
      if (!lg.offsetParent) { lastW = -1; return; }
      const w = lg.clientWidth;
      if (!force && w === lastW) return;
      lastW = w;
      lg.style.fontSize = '';
      const cs = getComputedStyle(lg);
      /* Faktor skala (CSS zoom, mis. layar TV 4K): clientWidth/padding tidak ikut zoom,
         sedangkan getBoundingClientRect() ikut. Tanpa koreksi ini, legenda dianggap
         "tidak muat" dan font-nya dikecilkan sampai batas minimum 9px. */
      const ow = lg.offsetWidth;
      const k = ow ? lg.getBoundingClientRect().width / ow : 1;
      const avail = (w - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) * k;
      let fs = parseFloat(cs.fontSize), guard = 0;
      const used = () => {
        const kids = lg.children;
        return kids.length ? kids[kids.length - 1].getBoundingClientRect().right - kids[0].getBoundingClientRect().left : 0;
      };
      while (used() > avail && fs > 9 && guard++ < 60) { fs -= 0.25; lg.style.fontSize = fs + 'px'; }
    }
    window.addEventListener('resize', () => fit(true));
    window.addEventListener('orientationchange', () => setTimeout(() => fit(true), 200));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fit(true));
    if (window.ResizeObserver) new ResizeObserver(() => fit(false)).observe(lg);
    window.addEventListener('load', () => fit(true));
  })();

  let playerName = '';

  function updateLevelHint() {
    const sel = startForm.querySelector('input[name="level"]:checked');
    levelHint.textContent = sel ? LEVELS[sel.value].hint : '';
  }

  const btnStart = $('#btnStart');
  function updateStartBtn() {
    const dm = p2Mode === 'duo';
    const ok = inpName.value.trim().length > 0 && (!dm || inpName2.value.trim().length > 0) &&
      !!startForm.querySelector('input[name="level"]:checked');
    btnStart.disabled = !ok;
    btnStart.title = ok ? 'Start the game' : (dm ? 'Enter both names and choose a level to start' : 'Enter your name and choose a level to start');
  }

  let p2Typed = '';
  function updateModeUI() {
    const dm = p2Mode === 'duo';
    inpName2.readOnly = !dm;
    inpName2.value = dm ? p2Typed : 'Computer';
    p2Combo.classList.toggle('is-cpu', !dm);
    p2Menu.querySelectorAll('li').forEach((li) => li.setAttribute('aria-selected', String(li.dataset.v === p2Mode)));
  }
  function p2MenuToggle(open) {
    p2Menu.hidden = !open;
    inpName2.setAttribute('aria-expanded', String(open));
  }

  const stepPlay = $('#stepPlay'), stepResume = $('#stepResume');
  function goStep(n) {
    stepResume.hidden = n !== 0;
    stepPlay.hidden = n !== 2;
    startScreen.classList.toggle('duo-step', n === 2);
    startScreen.classList.toggle('step2', n === 2);
    updateModeUI();
    updateStartBtn();
    fitFoot();
    if (n === 2 && !(window.matchMedia && matchMedia('(pointer: coarse)').matches)) inpName.focus();
  }

  function fitFoot() {
    if (startScreen.hidden) return;
    const foot = startScreen.querySelector('.start-foot'), card = startScreen.querySelector('.start-card');
    if (!foot || !card) return;
    startScreen.classList.remove('foot-flow');
    if (card.getBoundingClientRect().bottom > foot.getBoundingClientRect().top - 6) startScreen.classList.add('foot-flow');
  }
  if (window.ResizeObserver) new ResizeObserver(fitFoot).observe(startScreen.querySelector('.start-card'));
  window.addEventListener('resize', fitFoot);
  window.addEventListener('orientationchange', fitFoot);

  function showStart() {
    dlgEnd.open && dlgEnd.close();
    appEl.hidden = true;
    startScreen.hidden = false;
    nameErr.hidden = true;
    inpName.value = '';
    p2Typed = '';
    inpName2.value = '';
    p2Mode = 'solo';
    updateModeUI();
    startForm.querySelectorAll('input[name="level"]').forEach((i) => { i.checked = false; });
    updateLevelHint();
    updateStartBtn();
    goStep(hasSave() ? 0 : 2);
  }

  function applyLevelConfig() {
    const cfg = LEVELS[level] || LEVELS.hard;
    SIZE = cfg.size;
    CENTER = (SIZE - 1) / 2;
    TILE_LIMIT = cfg.tiles;
    BLANK_COUNT = cfg.blanks;
    RACK_SIZE = cfg.rack || 7;
    BINGO_TILES = RACK_SIZE;
    document.documentElement.style.setProperty('--rack-n', String(RACK_SIZE));
    const hpN = document.getElementById('hpBingoN');
    if (hpN) hpN.textContent = String(BINGO_TILES);
    buildPremium();
    document.documentElement.style.setProperty('--n', String(SIZE));
    buildBoard();
  }

  function startGame(name, name2) {
    playerName = name;
    duo = !!name2;
    p2Name = duo ? name2 : '';
    activeP = 1;
    appEl.classList.toggle('mode-duo', duo);
    appEl.classList.remove('handoff');
    $('#cpuName').textContent = duo ? p2Name : 'Computer';
    $('#cpuName').title = duo ? p2Name : '';
    $('#cpuAvatar').textContent = duo ? p2Name.charAt(0).toUpperCase() : 'C';
    $('#youLbl').textContent = duo ? 'Player 1' : 'Player';
    const sel = startForm.querySelector('input[name="level"]:checked');
    if (sel) level = sel.value;
    applyLevelConfig();
    playerEl.textContent = name;
    playerEl.title = name;
    $('#avatar').textContent = name.charAt(0).toUpperCase();
    startScreen.hidden = true;
    appEl.hidden = false;
    newGame();
    if (!tourSeen()) startTour();
  }

  /* ===== Simpan & lanjutkan game (localStorage) ===== */
  const SAVE_KEY = 'scrabble-words-save-v1';
  function clearSave() { try { localStorage.removeItem(SAVE_KEY); } catch (e) { } }
  function loadSave() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { d = null; }
    if (!d || d.v !== 1 || !LEVELS[d.level] || !Array.isArray(d.board) ||
      d.board.length !== LEVELS[d.level].size || !Array.isArray(d.bag) ||
      !Array.isArray(d.rack) || !Array.isArray(d.aiRack) ||
      d.rack.length > (LEVELS[d.level].rack || 7) || d.aiRack.length > (LEVELS[d.level].rack || 7)) return null;
    return d;
  }
  function hasSave() { return !!loadSave(); }

  function saveGame() {
    if (over || !board) return;
    recallAll();
    const data = {
      v: 1, level, duo, playerName, p2Name, activeP, turn,
      board: board.map((row) => row.map((c) => (c ? { tile: c.tile, by: c.by, moveNo: c.moveNo } : null))),
      bag, rack, aiRack, score, aiScore, history, moveSeq, tileSeq,
      hintsLeft, swapsLeft, swapsTotal, cpuSwapsLeft, cpuHintsLeft, cpuPasses, cpuTurns, cpuPassAt, cpuLastHint,
      endPass, reshuffled, answeredAfter,
      lastCpu: Array.from(lastCpu),
      elapsed: Date.now() - gameStartedAt
    };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { }
  }

  function resumeGame(d) {
    level = d.level;
    applyLevelConfig();
    playerName = d.playerName;
    duo = !!d.duo;
    p2Name = d.p2Name || '';
    activeP = d.activeP === 2 ? 2 : 1;
    appEl.classList.toggle('mode-duo', duo);
    appEl.classList.remove('handoff');
    $('#cpuName').textContent = duo ? p2Name : 'Computer';
    $('#cpuName').title = duo ? p2Name : '';
    $('#cpuAvatar').textContent = duo ? p2Name.charAt(0).toUpperCase() : 'C';
    $('#youLbl').textContent = duo ? 'Player 1' : 'Player';
    playerEl.textContent = playerName;
    playerEl.title = playerName;
    $('#avatar').textContent = playerName.charAt(0).toUpperCase();
    startScreen.hidden = true;
    appEl.hidden = false;

    gameSeq++;
    gameStartedAt = Date.now() - (d.elapsed || 0);
    board = d.board.map((row) => row.map((c) => (c ? { tile: c.tile, locked: true, by: c.by, moveNo: c.moveNo } : null)));
    bag = d.bag; rack = d.rack; aiRack = d.aiRack;
    score = d.score || 0; aiScore = d.aiScore || 0;
    history = d.history || [];
    moveSeq = d.moveSeq || 0; tileSeq = d.tileSeq || 0;
    hintsLeft = d.hintsLeft; swapsLeft = d.swapsLeft; swapsTotal = d.swapsTotal || SWAPS_PER_GAME;
    cpuSwapsLeft = d.cpuSwapsLeft; cpuHintsLeft = d.cpuHintsLeft; cpuPasses = d.cpuPasses || 0;
    cpuTurns = d.cpuTurns || 0; cpuPassAt = d.cpuPassAt || 3; cpuLastHint = d.cpuLastHint == null ? -9 : d.cpuLastHint;
    endPass = d.endPass || 0; reshuffled = !!d.reshuffled; answeredAfter = !!d.answeredAfter;
    lastCpu = new Set(d.lastCpu || []);
    selectedId = null; hint = null; over = false;
    flashSeq++; flashCls = new Map(); boardWrapEl.classList.remove('shake');
    pvFrozen = false; pvSig = ''; clearTimeout(pvTimer); pvClear();
    youAnimSeq++; youCounting = false;
    document.querySelectorAll('.pts-fly, .fly-tile').forEach((e) => e.remove());
    clearWordInfo(true);
    zoomOut();
    cpuAnimSeq++; cpuCounting = false;
    updateHintBadge(); updateSwapBadge(); updateCpuBadges();
    setBusy(false);
    setTurn(duo ? (activeP === 1 ? 'you' : 'cpu') : 'you');
    clearSave();
    render();
    setMessage('Welcome back, ' + curName() + '! Your game was restored.', 'ok');
  }

  // Replace this if you have a different API key
  const MW_KEY = '11cdd13f-efb7-4af5-956a-b2bf52a63d33';
  let mwKey = MW_KEY;
  const MW_KEY_COL = '2e040e40-254d-45f6-8170-72946d6689d0';

  // Merriam-Webster limits each key to a number of queries per day. Once the limit is hit we remember it for the
  // rest of the day (also across reloads) so we stop sending requests that will fail anyway.
  const MW_LIMIT_MSG = 'Merriam-Webster has reached its daily query limit. Please try again tomorrow.';
  const MW_LIMIT_STORE = 'mwLimitDay';
  const todayStr = () => new Date().toDateString();
  let mwLimitDay = null;
  try { mwLimitDay = localStorage.getItem(MW_LIMIT_STORE); } catch (e) { /* storage unavailable */ }
  const mwLimited = () => mwLimitDay === todayStr();
  function markMwLimit() {
    mwLimitDay = todayStr();
    try { localStorage.setItem(MW_LIMIT_STORE, mwLimitDay); } catch (e) { /* storage unavailable */ }
  }

  const BAD_POS = ['abbreviation', 'biographical name', 'geographical name', 'symbol'];

  function mwAudioUrl(name) {
    if (!name) return '';
    const dir = /^bix/.test(name) ? 'bix' : /^gg/.test(name) ? 'gg' : /^[^a-z]/i.test(name) ? 'number' : name.charAt(0);
    return 'https://media.merriam-webster.com/audio/prons/en/us/mp3/' + dir + '/' + name + '.mp3';
  }

  const TECH_RE = /\b(computers?|computing|software|hardware|internet|online|web|website|digital|electronic\w*|electricity|electrical|data|database|network\w*|devices?|operating system|files?|screens?|memory|technolog\w*|programs?|programming|code|radio|wireless|telephones?|phones?|cameras?|batter(?:y|ies)|circuits?|robots?|satellites?|videos?|chips?|cables?|keyboard|monitor|display|server|e-?mail|apps?|applications?|download\w*|upload\w*|storage|disk|cloud|binary|pixels?|bandwidth|wi-?fi|bluetooth|sensors?|laser|transistor|voltage|frequency|printer|scanner|virus|hack\w*|encrypt\w*|password|user|interface|social media|text message|browser|search engine|automatic|virtual|artificial intelligence|augmented|gadget|smartphone|touchscreen|click)\b/gi;
  function techScore(text) { const m = String(text || '').match(TECH_RE); return m ? m.length : 0; }

  // Ranks each definition by how close it is to the theme, so the most relevant meaning of ANY word goes first.
  // Signals: (1) tech keywords (TECH_RE), (2) words that appear in the theme word list,
  // (3) overlap with our own meaning in THEME_MEANINGS (if the word has one).
  const STOP = new Set(('the a an of to in on for and or with that this from by as is are be it its used use one who which ' +
    'into at not any all can may also such out up over than then when where what their there about between').split(' '));
  const stem = (w) => w.replace(/s$/, '');
  const tokens = (t) => String(t || '').toLowerCase().match(/[a-z]+/g) || [];
  const THEME_STEMS = new Set(THEME_LIST.filter((w) => w.length >= 5).map(stem));
  function themeScore(text, word) {
    const toks = tokens(text);
    const kw = techScore(text);
    let sc = kw * 2, own = 0;
    toks.forEach((t) => { if (t.length >= 5 && THEME_STEMS.has(stem(t))) sc += 1; });
    const m = THEME_MEANINGS[String(word || '').toLowerCase()];
    if (m) {
      const ref = new Set(tokens(m[1]).filter((t) => t.length >= 4 && !STOP.has(t)).map(stem));
      toks.forEach((t) => { if (t.length >= 4 && !STOP.has(t) && ref.has(stem(t))) { sc += 3; own++; } });
    }
    return { score: sc, tech: kw > 0 || own > 0 };
  }

  async function checkMWAll(word) {
    const chain = [['collegiate', MW_KEY_COL], ['sd4', mwKey]].filter((x) => x[1]).slice(0, 2);
    let best = null, limitErr = null, answered = false;
    if (mwLimited()) throw new Error('LIMIT');
    for (let i = 0; i < chain.length; i++) {
      let r;
      try { r = await checkMW(word, chain[i][0], chain[i][1]); answered = true; } catch (e) {
        if (e && e.message === 'LIMIT') { limitErr = e; continue; }
        if (i === 0) throw e;
        continue;
      }
      if (!r.valid) continue;
      if (!TECH_RANK || r.tech) { if (best && !r.audio) r.audio = best.audio; return r; }
      if (!best) best = r;
    }
    if (!best && limitErr && !answered) { markMwLimit(); throw limitErr; }
    return best || { valid: false };
  }

  async function checkMW(word, dict, key) {
    const url = 'https://www.dictionaryapi.com/api/v3/references/' + dict + '/json/' +
      encodeURIComponent(word) + '?key=' + encodeURIComponent(key);
    const res = await fetch(url);
    const LIMIT_RE = /limit|quota|exceed|too many|throttl/i;
    if (res.status === 429) throw new Error('LIMIT');
    if (!res.ok) {
      let t = '';
      try { t = await res.text(); } catch (e) { /* ignore */ }
      throw new Error(LIMIT_RE.test(t) ? 'LIMIT' : 'NETWORK');
    }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch (e) {
      if (LIMIT_RE.test(text)) throw new Error('LIMIT');
      const err = new Error('KEY');
      err.detail = String(text).replace(/\s+/g, ' ').trim().slice(0, 120);
      throw err;
    }
    if (!Array.isArray(data) || !data.length || typeof data[0] !== 'object') {
      return { valid: false };
    }
    const stemOk = (e) => e && e.meta && Array.isArray(e.meta.stems) &&
      e.meta.stems.some((s) => String(s).toLowerCase() === word);
    const pool = data.filter((e) => stemOk(e) && !BAD_POS.includes(e.fl));
    if (!pool.length) return { valid: false };
    // shortdef is only a summary and can omit senses that the website shows (e.g. "augmented reality" under AR),
    // so the full senses from def/sseq are added after it.
    const cleanDt = (t) => String(t || '')
      .replace(/\{(?:a_link|d_link|i_link|et_link|mat|sx|dxt)\|([^|}]*)[^}]*\}/g, '$1')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\s+/g, ' ').replace(/^[:\s]+/, '').trim();
    const senseTexts = (e) => {
      const out = [];
      const fromDt = (dt) => (Array.isArray(dt) ? dt : []).forEach((x) => {
        if (Array.isArray(x) && x[0] === 'text') { const c = cleanDt(x[1]); if (c) out.push(c); }
      });
      const fromSense = (sn) => {
        if (!sn || typeof sn !== 'object') return;
        fromDt(sn.dt);
        if (sn.sdsense) fromDt(sn.sdsense.dt);
      };
      const walk = (item) => {
        if (!Array.isArray(item)) return;
        const kind = item[0], v = item[1];
        if (kind === 'sense') fromSense(v);
        else if (kind === 'bs') fromSense(v && v.sense);
        else if (kind === 'pseq' && Array.isArray(v)) v.forEach(walk);
      };
      (e.def || []).forEach((d) => (d.sseq || []).forEach((grp) => (grp || []).forEach(walk)));
      return out;
    };
    const norm = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const all = [];
    pool.forEach((e) => (e.shortdef || []).concat(senseTexts(e)).forEach((d) => {
      if (!d) return;
      const n = norm(d);
      if (n && !all.some((x) => x.n === n)) { const ts = themeScore(d, word); all.push({ pos: e.fl || '', def: d, n, e, score: ts.score, tech: ts.tech }); }
    }));
    const ordered = TECH_RANK ? all.slice().sort((x, y) => y.score - x.score) : all;
    const firstEntry = pool.find((e) => !BAD_POS.includes(e.fl)) || pool[0];
    const top = ordered[0] || { pos: firstEntry.fl || '', def: '', e: firstEntry, score: 0 };
    const prs = (e) => (e.hwi && Array.isArray(e.hwi.prs) ? e.hwi.prs : []);
    let snd = prs(top.e).find((p) => p && p.sound && p.sound.audio);
    if (!snd) pool.some((e) => (snd = prs(e).find((p) => p && p.sound && p.sound.audio)));
    return {
      valid: true,
      pos: top.pos,
      def: top.def,
      defs: ordered.map((x) => ({ pos: x.pos, def: x.def })),
      tech: TECH_RANK && !!top.tech,
      audio: snd ? mwAudioUrl(snd.sound.audio) : '',
      src: 'mw',
      dict: dict
    };
  }

  async function checkFree(word) {
    const res = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word));
    if (res.status === 404) return { valid: false };
    if (!res.ok) throw new Error('NETWORK');
    const data = await res.json();
    const all = [];
    ((data && data[0] && data[0].meanings) || []).forEach((mm) => (mm.definitions || []).forEach((d) => {
      if (d && d.definition) { const ts = themeScore(d.definition, word); all.push({ pos: mm.partOfSpeech || '', def: d.definition, score: ts.score, tech: ts.tech }); }
    }));
    const ordered = TECH_RANK ? all.slice().sort((x, y) => y.score - x.score) : all;
    const ph = data && data[0] && Array.isArray(data[0].phonetics) ? data[0].phonetics.find((p) => p && p.audio) : null;
    return {
      valid: true,
      pos: ordered[0] ? ordered[0].pos : '',
      def: ordered[0] ? ordered[0].def : '',
      defs: ordered.map((x) => ({ pos: x.pos, def: x.def })),
      tech: TECH_RANK && !!(ordered[0] && ordered[0].tech),
      audio: ph ? String(ph.audio).replace(/^\/\//, 'https://') : '',
      src: 'free'
    };
  }

  // Merriam-Webster alone decides whether a word is valid, for the players, the computer and Hint.
  // The word list at the top of this file only supplies candidate words for the computer and Hint.
  async function checkWord(word) {
    const w = word.toLowerCase();
    const cacheKey = (mwKey ? 'mw:' : 'free:') + w;
    if (dictCache.has(cacheKey)) return dictCache.get(cacheKey);
    const result = mwKey ? await checkMWAll(w) : await checkFree(w);
    dictCache.set(cacheKey, result);
    return result;
  }

  // For the live preview only: never sends a query, so placing tiles does not use up the daily limit.
  // valid: null means the word has not been checked yet.
  async function checkValidity(word) {
    const w = word.toLowerCase();
    return dictCache.get((mwKey ? 'mw:' : 'free:') + w) || { valid: null };
  }

  function shuffleArray(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function setMessage(text, type) {
    msgEl.textContent = text;
    msgEl.className = 'message' + (type ? ' ' + type : '');
  }

  function addSparkles(o, w, h, cell) {
    const n = Math.max(8, Math.min(30, Math.round((w + h) / cell * 2.1)));
    const per = 2 * (w + h);
    for (let i = 0; i < n; i++) {
      const d = ((i + Math.random() * .7) / n) * per;
      let x, y, nx, ny;
      if (d < w) { x = d; y = 0; nx = 0; ny = -1; }
      else if (d < w + h) { x = w; y = d - w; nx = 1; ny = 0; }
      else if (d < 2 * w + h) { x = w - (d - w - h); y = h; nx = 0; ny = 1; }
      else { x = 0; y = h - (d - 2 * w - h); nx = -1; ny = 0; }
      const out = (Math.random() * .5 - .15) * cell;
      x += nx * out; y += ny * out;
      const dot = i % 3 === 2;
      const sp = document.createElement('i');
      sp.className = 'wo-spark' + (dot ? ' dot' : '');
      sp.style.left = 'calc(' + x.toFixed(1) + 'px - var(--bw))';
      sp.style.top = 'calc(' + y.toFixed(1) + 'px - var(--bw))';
      sp.style.setProperty('--sz', (dot ? 0.1 + Math.random() * 0.1 : 0.34 + Math.random() * 0.34).toFixed(2));
      sp.style.animationDelay = (Math.random() * 1.6).toFixed(2) + 's';
      sp.style.animationDuration = (1.1 + Math.random() * 0.9).toFixed(2) + 's';
      o.appendChild(sp);
    }
  }

  function pvClear(fade) {
    const els = pvEls;
    pvEls = [];
    if (fade) {
      els.forEach((e) => e.classList.add('out'));
      setTimeout(() => els.forEach((e) => e.remove()), 320);
    } else {
      els.forEach((e) => e.remove());
    }
  }

  function pvApply() {
    pvEls.forEach((o) => {
      const r = o.dataset.wrong ? false : pvResult.get(o.dataset.word);
      o.classList.toggle('ok', r === true);
      o.classList.toggle('bad', r === false);
    });
  }

  function pvBuild(cells, pts, word) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, size = 0;
    cells.forEach((x) => {
      const el = cellEls[x.r][x.c];
      l = Math.min(l, el.offsetLeft); t = Math.min(t, el.offsetTop);
      r = Math.max(r, el.offsetLeft + el.offsetWidth); b = Math.max(b, el.offsetTop + el.offsetHeight);
      size = el.offsetWidth;
    });
    const pad = Math.max(2, Math.round(size * 0.08));
    const o = document.createElement('div');
    o.className = 'word-outline pv' + (pvQuiet ? ' quiet' : '');
    o.dataset.word = word;
    o.setAttribute('aria-hidden', 'true');
    o.style.left = (l - pad) + 'px';
    o.style.top = (t - pad) + 'px';
    o.style.width = (r - l + pad * 2) + 'px';
    o.style.height = (b - t + pad * 2) + 'px';
    if (word && word.length >= SPARKLE_MIN) { o.classList.add('sparkly'); addSparkles(o, r - l + pad * 2, b - t + pad * 2, size); }
    const ck = document.createElement('span');
    ck.className = 'wo-check';
    ck.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
    o.appendChild(ck);
    if (pts > 0) {
      const pt = document.createElement('span');
      pt.className = 'wo-pts';
      pt.textContent = pts;
      o.appendChild(pt);
    }
    boardEl.appendChild(o);
    return o;
  }

  function pendingInfo(p) {
    const sameRow = p.every((x) => x.r === p[0].r);
    const sameCol = p.every((x) => x.c === p[0].c);
    if (!sameRow && !sameCol) return null;
    if (p.length > 1) {
      if (sameRow) {
        const cols = p.map((x) => x.c);
        for (let c = Math.min(...cols); c <= Math.max(...cols); c++) if (!board[p[0].r][c]) return null;
      } else {
        const rows = p.map((x) => x.r);
        for (let r = Math.min(...rows); r <= Math.max(...rows); r++) if (!board[r][p[0].c]) return null;
      }
    }
    const words = formedWords(p);
    if (!words.length) return null;
    const hasLocked = board.some((row) => row.some((x) => x && x.locked));
    if (!hasLocked) {
      if (!p.some((x) => x.r === CENTER && x.c === CENTER)) return null;
    } else if (!words.some((w) => w.cells.some((x) => board[x.r][x.c].locked))) {
      return null;
    }
    const pendingSet = new Set(p.map((x) => x.r * SIZE + x.c));
    const pts = words.map((w) => scoreWord(w, pendingSet));
    let total = pts.reduce((a, b) => a + b, 0);
    if (p.length === BINGO_TILES) total += BINGO_BONUS;
    return { words, pts: words.length === 1 ? [total] : pts };
  }

  function showWrongPlacement(p, force) {
    const lines = new Map();
    if (p.length) {
      p.forEach((x) => [[0, 1], [1, 0]].forEach(([dr, dc]) => {
        const w = lineWord(x.r, x.c, dr, dc);
        if (w.cells.length > 1) lines.set(w.cells.map((c) => c.r * SIZE + c.c).join('.'), w.cells);
      }));
      if (p.length > 1) {
        const inLine = new Set([...lines.values()].flat().map((c) => c.r * SIZE + c.c));
        p.forEach((x) => { const k = x.r * SIZE + x.c; if (!inLine.has(k)) lines.set(String(k), [x]); });
      }
    }
    if (!lines.size) { pvSig = ''; pvClear(); return; }
    const sig = 'wrong:' + [...lines.keys()].join('|');
    if (!force && sig === pvSig && pvEls.length) return;
    pvSig = sig;
    pvClear();
    lines.forEach((cells) => {
      const o = pvBuild(cells, 0, '');
      o.dataset.wrong = '1';
      pvEls.push(o);
    });
    pvGeoKey = pvGeo();
    pvApply();
  }

  function updatePreview(force) {
    if (pvFrozen) return;
    if (!board || over) { clearTimeout(pvTimer); pvSig = ''; pvClear(); return; }
    const p = pendingCells();
    const info = p.length ? pendingInfo(p) : null;
    if (!info) { clearTimeout(pvTimer); showWrongPlacement(p, force); return; }
    const sig = info.words.map((w, i) =>
      w.cells.map((x) => x.r * SIZE + x.c).join('.') + ':' + w.word + ':' + info.pts[i]).join('|');
    if (!force && sig === pvSig && pvEls.length) return;
    pvSig = sig;
    clearTimeout(pvTimer);
    pvClear();
    const used = repeatedWords(info.words.map((w) => w.word));
    info.words.forEach((w, i) => {
      const lw = w.word.toLowerCase(), o = pvBuild(w.cells, info.pts[i], lw);
      if (used.includes(lw)) o.dataset.wrong = '1';
      pvEls.push(o);
    });
    pvGeoKey = pvGeo();
    pvApply();
    const need = [...new Set(info.words.map((w) => w.word.toLowerCase()))].filter((w) => !pvResult.has(w));
    if (!need.length) return;
    pvTimer = setTimeout(async () => {
      const res = await Promise.allSettled(need.map(checkValidity));
      res.forEach((r, i) => { if (r.status === 'fulfilled' && r.value && r.value.valid !== null) pvResult.set(need[i], !!r.value.valid); });
      pvApply();
    }, 350);
  }
  let pvQuiet = false, pvGeoKey = '';
  function pvGeo() { return boardEl.offsetWidth + 'x' + (cellEls[0] && cellEls[0][0] ? cellEls[0][0].offsetWidth : 0); }
  function pvRelayout() {
    if (pvFrozen || !pvEls.length) return;
    const k = pvGeo();
    if (k === pvGeoKey) return;
    pvQuiet = true;
    try { updatePreview(true); } finally { pvQuiet = false; }
  }
  if (window.ResizeObserver) new ResizeObserver(pvRelayout).observe(boardEl);
  else window.addEventListener('resize', pvRelayout);

  function flashCells(map, ms) {
    const id = ++flashSeq;
    flashCls = new Map();
    render();
    void boardEl.offsetWidth;
    flashCls = map;
    render();
    setTimeout(() => {
      if (id !== flashSeq) return;
      flashCls = new Map();
      render();
    }, ms);
  }

  function shakeBoard() {
    boardWrapEl.classList.remove('shake');
    void boardWrapEl.offsetWidth;
    boardWrapEl.classList.add('shake');
    setTimeout(() => boardWrapEl.classList.remove('shake'), 500);
  }

  function rejectMove(cells) {
    if (cells && cells.length) flashCells(new Map(cells.map((x) => [x.r * SIZE + x.c, 'flash-bad'])), 1100);
    else shakeBoard();
  }

  function animateYouScore(gain, cells) {
    const id = ++youAnimSeq;
    const to = score, from = to - gain;
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || gain <= 0 || !scoreEl.animate) { youCounting = false; scoreEl.textContent = score; if (gain > 0) SFX.ding(gain); return Promise.resolve(); }
    youCounting = true;
    scoreEl.textContent = from;
    return new Promise((resolve) => {
      const finish = () => {
        if (id === youAnimSeq) { youCounting = false; scoreEl.textContent = score; SFX.ding(gain); }
        resolve();
      };
      setTimeout(() => {
        if (id !== youAnimSeq) { resolve(); return; }
        let x0 = 0, y0 = 0;
        cells.forEach((x) => {
          const q = cellEls[x.r][x.c].getBoundingClientRect();
          x0 += q.left + q.width / 2; y0 += q.top + q.height / 2;
        });
        x0 /= cells.length; y0 /= cells.length;
        const sr = scoreEl.getBoundingClientRect();
        const x1 = sr.left + sr.width / 2, y1 = sr.top + sr.height / 2;
        const chip = document.createElement('div');
        chip.className = 'pts-fly';
        chip.textContent = '+' + gain;
        document.body.appendChild(chip);
        const flyMs = SFX.whoosh(gain);
        const at = (x, y, s) => 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%) scale(' + s + ')';
        const a = chip.animate([
          { transform: at(x0, y0, .4), opacity: 0 },
          { transform: at(x0, y0, 1.3), opacity: 1, offset: .25 },
          { transform: at(x0, y0 - 14, 1.3), opacity: 1, offset: .45 },
          { transform: at(x1, y1, .7), opacity: .95 }
        ], { duration: flyMs, easing: 'cubic-bezier(.45, 0, .3, 1)', fill: 'forwards' });
        a.onfinish = () => {
          chip.remove();
          if (id !== youAnimSeq) { resolve(); return; }
          scoreEl.classList.remove('bump'); void scoreEl.offsetWidth; scoreEl.classList.add('bump');
          const dur = SFX.count(gain);
          const t0 = performance.now();
          (function step(now) {
            if (id !== youAnimSeq) { resolve(); return; }
            const k = Math.min(1, (now - t0) / dur);
            const e = 1 - Math.pow(1 - k, 3);
            if (k < 1) {
              const v = Math.round(from + (to - from) * e);
              scoreEl.textContent = v;
              requestAnimationFrame(step);
            } else finish();
          })(t0);
        };
      }, 300);
    });
  }

  const CPU_FLY_MS = 650, CPU_STAGGER_MS = 230;
  function flyCpuTile(t, x) {
    return new Promise((resolve) => {
      const target = cellEls[x.r][x.c];
      const avatar = cardCpu.querySelector('.avatar');
      const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce || !target || !target.animate || !avatar) { resolve(); return; }
      const tr = target.getBoundingClientRect(), fr = avatar.getBoundingClientRect();
      if (!tr.width || !fr.width) { resolve(); return; }
      const sx = fr.left + fr.width / 2, sy = fr.top + fr.height / 2;
      const ex = tr.left + tr.width / 2, ey = tr.top + tr.height / 2;

      const el = document.createElement('div');
      el.className = 'cell tile cpu fly-tile' + (t.blank ? ' blank' : '');
      el.setAttribute('aria-hidden', 'true');
      el.style.width = tr.width + 'px';
      el.style.height = tr.height + 'px';
      el.innerHTML = '<span class="l">' + t.letter + '</span>' + (t.blank ? '' : '<span class="v">' + t.value + '</span>');
      document.body.appendChild(el);

      if (avatar.animate) {
        avatar.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(1)' }],
          { duration: 260, easing: 'ease-out' });
      }

      const ease = (u) => (u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
      const cx = (sx + ex) / 2, cy = Math.min(sy, ey) - Math.max(50, tr.height);
      const k0 = Math.min(1, (fr.width / tr.width) * .9);
      const at = (px, py, s, rot) => 'translate(' + (px - tr.width / 2) + 'px,' + (py - tr.height / 2) + 'px) scale(' + s + ') rotate(' + rot + 'deg)';
      const frames = [];
      const N = 12;
      for (let i = 0; i <= N; i++) {
        const k = i / N, u = ease(k), v = 1 - u;
        const px = v * v * sx + 2 * v * u * cx + u * u * ex;
        const py = v * v * sy + 2 * v * u * cy + u * u * ey;
        const s = k0 + (1 - k0) * u + (i < N ? Math.sin(Math.PI * k) * .25 : 0);
        const rot = (1 - u) * -28 + (i < N ? Math.sin(Math.PI * k) * 8 : 0);
        frames.push({ transform: at(px, py, s, rot), opacity: i === 0 ? 0 : 1, offset: k });
      }

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
        el.remove();
      };
      const a = el.animate(frames, { duration: CPU_FLY_MS, easing: 'linear', fill: 'forwards' });
      a.onfinish = finish;
      setTimeout(finish, CPU_FLY_MS + 150);
    });
  }

  function updateHintBadge(pop) {
    if (hintCountEl) {
      hintCountEl.textContent = hintsLeft;
      if (pop) { hintCountEl.classList.remove('pop'); void hintCountEl.offsetWidth; hintCountEl.classList.add('pop'); }
    }
    btns.hint.classList.toggle('no-hints', hintsLeft <= 0);
    const t = hintsLeft + (hintsLeft === 1 ? ' hint left' : ' hints left');
    btns.hint.title = 'Show a hint (' + t + ')';
    btns.hint.setAttribute('aria-label', 'Hint, ' + t);
  }

  function setBusy(v) {
    busy = v;
    Object.values(btns).forEach((b) => { b.disabled = v; });
  }

  function buildBoard() {
    boardEl.innerHTML = '';
    cellEls.length = 0;
    for (let r = 0; r < SIZE; r++) {
      cellEls[r] = [];
      for (let c = 0; c < SIZE; c++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cell';
        b.setAttribute('role', 'gridcell');
        b.dataset.r = r;
        b.dataset.c = c;
        b.addEventListener('click', () => onCell(r, c));
        boardEl.appendChild(b);
        cellEls[r][c] = b;
      }
    }
  }

  function buildBlankGrid() {
    const grid = $('#blankGrid');
    grid.innerHTML = '';
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((l) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.l = l;
      b.textContent = l;
      grid.appendChild(b);
    });
  }

  const SVGNS = 'http://www.w3.org/2000/svg';
  let joinSvg = null, joinRaf = 0;
  const JOIN_NEW = '#ffd49f', JOIN_OLD = '#fff2cb', JOIN_LINE = '#d9bc8a';
  function rrPath(x, y, w, h, tl, tr, br, bl) {
    return 'M' + (x + tl) + ' ' + y + 'H' + (x + w - tr) + (tr ? 'A' + tr + ' ' + tr + ' 0 0 1 ' + (x + w) + ' ' + (y + tr) : '') +
      'V' + (y + h - br) + (br ? 'A' + br + ' ' + br + ' 0 0 1 ' + (x + w - br) + ' ' + (y + h) : '') +
      'H' + (x + bl) + (bl ? 'A' + bl + ' ' + bl + ' 0 0 1 ' + x + ' ' + (y + h - bl) : '') +
      'V' + (y + tl) + (tl ? 'A' + tl + ' ' + tl + ' 0 0 1 ' + (x + tl) + ' ' + y : '') + 'Z';
  }
  function buildJoin() {
    joinRaf = 0;
    if (!board || !boardEl || !cellEls.length) return;
    if (!joinSvg || joinSvg.parentNode !== boardEl) {
      joinSvg = document.createElementNS(SVGNS, 'svg');
      joinSvg.setAttribute('class', 'join-svg');
      joinSvg.setAttribute('aria-hidden', 'true');
      boardEl.insertBefore(joinSvg, boardEl.firstChild);
    }
    const tiles = new Map();
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const cell = board[r][c], el = cellEls[r][c];
        if (cell && cell.locked && el && el.classList.contains('svgj')) {
          tiles.set(r * SIZE + c, {
            r, c, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight,
            col: moveSeq - (cell.moveNo || 0) <= 0 ? JOIN_NEW : JOIN_OLD
          });
        }
      }
    }
    if (!tiles.size) { joinSvg.innerHTML = ''; return; }
    const at = (r, c) => tiles.get(r * SIZE + c);
    const first = tiles.values().next().value;
    const ow = Math.max(1.2, first.w * 0.035), rad = first.w * 0.16, ov = 1;
    let line = '', bridges = '', fills = '';
    const rect = (x, y, w, h, col) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + col + '"/>';
    const rectL = (x, y, w, h) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>';
    tiles.forEach((a) => {
      const T = at(a.r - 1, a.c), B = at(a.r + 1, a.c), L = at(a.r, a.c - 1), R = at(a.r, a.c + 1);
      const d = rrPath(a.x, a.y, a.w, a.h, !T && !L ? rad : 0, !T && !R ? rad : 0, !B && !R ? rad : 0, !B && !L ? rad : 0);
      line += '<path d="' + d + '"/>';
      fills += '<path d="' + d + '" fill="' + a.col + '"/>';
      if (R) {
        const x0 = a.x + a.w, x1 = R.x, mid = (x0 + x1) / 2;
        line += rectL(x0 - ov, a.y, x1 - x0 + ov * 2, a.h);
        if (a.col === R.col) bridges += rect(x0 - ov, a.y, x1 - x0 + ov * 2, a.h, a.col);
        else bridges += rect(x0 - ov, a.y, mid - x0 + ov + .5, a.h, a.col) + rect(mid - .5, a.y, x1 - mid + ov + .5, a.h, R.col);
      }
      if (B) {
        const y0 = a.y + a.h, y1 = B.y, mid = (y0 + y1) / 2;
        line += rectL(a.x, y0 - ov, a.w, y1 - y0 + ov * 2);
        if (a.col === B.col) bridges += rect(a.x, y0 - ov, a.w, y1 - y0 + ov * 2, a.col);
        else bridges += rect(a.x, y0 - ov, a.w, mid - y0 + ov + .5, a.col) + rect(a.x, mid - .5, a.w, y1 - mid + ov + .5, B.col);
      }
      if (R && B && at(a.r + 1, a.c + 1)) {
        const x0 = a.x + a.w, y0 = a.y + a.h, x1 = R.x, y1 = B.y;
        line += rectL(x0 - ov, y0 - ov, x1 - x0 + ov * 2, y1 - y0 + ov * 2);
        bridges += rect(x0 - ov, y0 - ov, x1 - x0 + ov * 2, y1 - y0 + ov * 2, a.col);
      }
    });
    joinSvg.innerHTML =
      '<g fill="' + JOIN_LINE + '" stroke="' + JOIN_LINE + '" stroke-width="' + (ow * 2).toFixed(2) + '" stroke-linejoin="round">' + line + '</g>' +
      '<g>' + bridges + '</g><g>' + fills + '</g>';
  }
  function scheduleJoin() { if (!joinRaf) joinRaf = requestAnimationFrame(buildJoin); }
  window.addEventListener('resize', scheduleJoin);
  (function watchJoinGeometry() {
    let key = '';
    const geo = () => boardEl.offsetWidth + 'x' + boardEl.offsetHeight + 'x' +
      (cellEls[0] && cellEls[0][0] ? cellEls[0][0].offsetWidth + ':' + cellEls[0][0].offsetLeft : 0);
    const check = () => { const k = geo(); if (k !== key) { key = k; scheduleJoin(); } };
    if (window.ResizeObserver) new ResizeObserver(check).observe(boardEl);
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', () => { [100, 300, 600].forEach((ms) => setTimeout(check, ms)); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', check);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { key = ''; check(); });
  })();

  function render() {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const el = cellEls[r][c];
        const cell = board[r][c];
        if (cell) {
          const t = cell.tile;
          el.className = 'cell tile ' + (cell.locked ? 'locked' : 'pending') + (t.blank ? ' blank' : '') +
            (cell.by === 'cpu' ? ' cpu' : '') + (lastCpu.has(r * SIZE + c) ? ' last' : '') +
            (cell.locked ? (moveSeq - (cell.moveNo || 0) <= 0 ? ' age-0' : ' age-1') + ' svgj' : '') +
            (cell.locked && selWord.has(r * SIZE + c) ? ' sel' : '') +
            (flashCls.has(r * SIZE + c) ? ' ' + flashCls.get(r * SIZE + c) : '');
          el.innerHTML = '<span class="l">' + t.letter + '</span>' +
            (t.blank ? '' : '<span class="v">' + t.value + '</span>');
          el.setAttribute('aria-label', 'Letter ' + t.letter);
        } else {
          const p = premium[r][c];
          const hl = hint && hint.get(r * SIZE + c);
          el.className = 'cell' + (p ? ' p-' + p : '') + (hl ? ' hint' : '');
          el.textContent = hl || (p ? PREMIUM_LABEL[p] : '');
          el.setAttribute('aria-label', 'Empty square ' + (r + 1) + ',' + (c + 1));
        }
      }
    }

    rackEl.innerHTML = '';
    rack.forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rtile' + (t.blank ? ' blank' : '') + (t.id === selectedId ? ' selected' : '');
      b.innerHTML = (t.blank ? '' : t.letter) + (t.blank ? '' : '<span class="v">' + t.value + '</span>');
      b.setAttribute('aria-label', t.blank ? 'Blank tile' : 'Letter ' + t.letter);
      b.setAttribute('aria-pressed', t.id === selectedId ? 'true' : 'false');
      b.dataset.id = t.id;
      b.addEventListener('click', () => onRack(t.id));
      rackEl.appendChild(b);
    });

    if (!youCounting) scoreEl.textContent = score;
    if (!cpuCounting) cpuScoreEl.textContent = aiScore;
    bagEl.textContent = bag.length;
    updateRackOwner();
    document.querySelectorAll('.bag-count2').forEach((e) => { e.textContent = bag.length; });
    buildJoin();
    updateCpuBadges();
    updateSubmitBtn();
    updatePreview();
    if (zoomed && autoZoom && !board.some((row) => row.some((x) => x && !x.locked))) zoomOut();
  }

  const rackOwnerEl = $('#rackOwner');
  function updateRackOwner() {
    if (!rackOwnerEl) return;
    rackOwnerEl.hidden = !duo;
    if (!duo) return;
    rackOwnerEl.textContent = curName() + '\u2019s tiles';
    rackOwnerEl.classList.toggle('p2', activeP === 2);
  }

  let turnFlashT = 0;
  function flashTurn() {
    if (!duo || over) return;
    appEl.classList.remove('turn-flash');
    void appEl.offsetWidth;
    appEl.classList.add('turn-flash');
    clearTimeout(turnFlashT);
    turnFlashT = setTimeout(() => appEl.classList.remove('turn-flash'), 1500);
  }

  function setTurn(t) {
    turn = t;
    const cpuTurn = t === 'cpu' && !over && !duo;
    cardYou.classList.toggle('active', t === 'you' && !over);
    cardCpu.classList.toggle('active', t === 'cpu' && !over);
    cpuStatus.textContent = duo ? 'Player 2' : cpuTurn ? 'Thinking…' : LEVELS[level].label;
    cardCpu.classList.toggle('thinking', cpuTurn);
    appEl.classList.toggle('duo-turn', !!duo && !over);
    appEl.dataset.turn = t === 'you' ? 'p1' : 'p2';
    boardWrapEl.classList.toggle('cpu-turn', cpuTurn);
    if (cpuTurn) cpuBadge.textContent = '🤖 Computer\'s turn…';
  }

  function newGame() {
    gameSeq++;
    gameStartedAt = Date.now();
    board = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    tileSeq = 0;
    bag = [];
    let letters = THEME_ON && TILE_LIMIT ? wordBagLetters(TILE_LIMIT) : [];
    if (!letters.length) {
      const dist = THEME_ON ? themeDist(TILE_LIMIT || 100) : DIST;
      Object.keys(dist).forEach((ch) => { for (let i = 0; i < dist[ch]; i++) letters.push(ch); });
    }
    letters.forEach((ch) => {
      bag.push({
        id: ++tileSeq,
        letter: ch === '?' ? '' : ch,
        blank: ch === '?',
        value: VALUE[ch]
      });
    });
    shuffleArray(bag);
    if (TILE_LIMIT && TILE_LIMIT < bag.length) {
      let pick, tries = 0;
      do {
        shuffleArray(bag);
        pick = bag.slice(0, TILE_LIMIT);
        const vowels = pick.filter((t) => t.letter && 'AEIOU'.includes(t.letter)).length;
        if (vowels >= Math.round(TILE_LIMIT * .3) && vowels <= Math.round(TILE_LIMIT * .43)) break;
      } while (++tries < 50);
      bag = pick;
    }
    fixBlankCount();
    rack = [];
    aiRack = [];
    selectedId = null;
    hint = null;
    score = 0;
    aiScore = 0;
    history = [];
    over = false;
    cpuPasses = 0; cpuSwapsLeft = SWAPS_PER_GAME; cpuHintsLeft = CPU_HINTS_PER_GAME;
    cpuTurns = 0; cpuLastHint = -9; cpuPassAt = 2 + Math.floor(Math.random() * 4);
    endPass = 0; reshuffled = false; answeredAfter = false;
    updateCpuBadges();
    moveSeq = 0;
    updatePassBadge(false);
    lastCpu = new Set();
    flashSeq++; flashCls = new Map(); boardWrapEl.classList.remove('shake');
    pvFrozen = false; pvSig = ''; clearTimeout(pvTimer); pvClear();
    youAnimSeq++; youCounting = false;
    document.querySelectorAll('.pts-fly, .fly-tile').forEach((e) => e.remove());
    hintsLeft = HINTS_PER_GAME; updateHintBadge();
    swapsTotal = SWAPS_PER_GAME; swapsLeft = SWAPS_PER_GAME; updateSwapBadge();
    clearWordInfo(true);
    zoomOut();
    cpuAnimSeq++; cpuCounting = false;
    dealPlayable(rack);
    ensurePlayable(rack, 0);
    orderRackHint(rack);
    dealPlayable(aiRack);
    setBusy(false);
    setTurn('you');
    render();
    setMessage((duo ? playerName + ' (Player 1), you start! ' : 'Hi ' + playerName + '! ') + 'Pick a tile, then tap a square. The first word must cover the ★.' +
      (WORDS.length ? '' : ' (Note: the computer\'s word list could not be loaded.)'));
  }

  function fixBlankCount() {
    const isBlank = (t) => t.blank;
    let have = bag.filter(isBlank).length;
    while (have > BLANK_COUNT) {
      const t = bag.find(isBlank), L = 'AEIOTNSR'[Math.floor(Math.random() * 8)];
      t.blank = false; t.letter = L; t.value = VALUE[L]; have--;
    }
    while (have < BLANK_COUNT) {
      const t = bag.find((x) => !x.blank);
      if (!t) break;
      t.blank = true; t.letter = ''; t.value = VALUE['?']; have++;
    }
    shuffleArray(bag);
  }

  function restartGame() {
    newGame();
    setMessage(duo ? 'New game started! Scores are back to 0 and both players have fresh tiles. ' + playerName + ' starts.' :
      'New game started, ' + playerName + '! Scores are back to 0 and you have fresh tiles.', 'ok');
    const anim = (el, frames, opts) => { if (el && el.animate) el.animate(frames, opts); };
    const banner = document.createElement('div');
    banner.className = 'restart-banner';
    banner.setAttribute('aria-hidden', 'true');
    banner.textContent = '🔄 New game!';
    boardWrapEl.appendChild(banner);
    anim(banner, [
      { opacity: 0, transform: 'translate(-50%, -50%) scale(.5)' },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1.12)', offset: 0.25 },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.7 },
      { opacity: 0, transform: 'translate(-50%, -50%) scale(.95)' }
    ], { duration: 1500, easing: 'ease-out' });
    setTimeout(() => banner.remove(), 1550);
    anim(boardEl, [{ opacity: 0.1 }, { opacity: 1 }], { duration: 600, easing: 'ease-out' });
    rackEl.querySelectorAll('.rtile').forEach((t, i) => anim(t, [
      { opacity: 0, transform: 'translateY(-26px) scale(.4)' },
      { opacity: 1, transform: 'translateY(0) scale(1.12)', offset: 0.7 },
      { opacity: 1, transform: 'translateY(0) scale(1)' }
    ], { duration: 450, delay: 150 + i * 70, easing: 'ease-out', fill: 'backwards' }));
    [scoreEl, cpuScoreEl].forEach((el) => anim(el, [{ transform: 'scale(1.7)' }, { transform: 'scale(1)' }], { duration: 500, easing: 'ease-out' }));
  }

  const minVowels = () => (RACK_SIZE >= 7 ? 3 : 2);
  const isVowelTile = (t) => !!t && !t.blank && !!t.letter && 'AEIOU'.includes(String(t.letter).toUpperCase());
  function ensureVowels(r, fresh) {
    if (r.length < RACK_SIZE) return;
    let have = r.filter(isVowelTile).length;
    for (let i = 0; i < fresh.length && have < minVowels(); i++) {
      const t = fresh[i];
      if (isVowelTile(t) || t.blank) continue;
      const k = r.indexOf(t);
      const j = bag.findIndex(isVowelTile);
      if (k < 0 || j < 0) continue;
      r[k] = bag[j];
      bag[j] = t;
      have++;
    }
  }
  function draw(r) {
    const fresh = [];
    while (r.length < RACK_SIZE && bag.length) { const t = bag.pop(); r.push(t); fresh.push(t); }
    ensureVowels(r, fresh);
  }
  function rackCanMakeWord(r, minLen) {
    minLen = minLen || 2;
    const cnt = {};
    let blanks = 0;
    r.forEach((t) => {
      if (t.blank || !t.letter) blanks++;
      else { const k = t.letter.toLowerCase(); cnt[k] = (cnt[k] || 0) + 1; }
    });
    return WORDS.some((w) => {
      if (w.length < minLen || w.length > r.length) return false;
      let b = blanks;
      const used = {};
      for (let i = 0; i < w.length; i++) {
        const ch = w[i];
        used[ch] = (used[ch] || 0) + 1;
        if (used[ch] > (cnt[ch] || 0) && b-- <= 0) return false;
      }
      return true;
    });
  }
  function dealPlayable(r) {
    draw(r);
    if (!WORDS.length) return;
    for (let i = 0; i < 300 && !rackCanMakeWord(r); i++) {
      bag.push(...r.splice(0, r.length));
      shuffleArray(bag);
      draw(r);
    }
  }
  function rackHasMove(r) {
    if (!WORDS.length) return true;
    return findAiMoves(r, 1500).length > 0;
  }
  function canStillPlay(r) {
    if (!r.length) return false;
    if (rackHasMove(r)) return true;
    return bag.length > 0 && poolMoves(r).length > 0;
  }
  function poolMoves(r) {
    return findAiMoves(r.concat(bag), 2500).filter((m) => m.cells.length <= r.length);
  }
  function anyPoolMove() {
    const cap = Math.max(rack.length, aiRack.length);
    return findAiMoves(rack.concat(aiRack), 2500).some((m) => m.cells.length <= cap);
  }
  function gameIsStuck() {
    if (over || !WORDS.length) return false;
    if (canStillPlay(rack) || canStillPlay(aiRack)) return false;
    if (!bag.length && !reshuffled) return !anyPoolMove();
    return true;
  }
  function reshuffleRacks() {
    if (!WORDS.length) return false;
    const n1 = rack.length, n2 = aiRack.length;
    const pool = rack.concat(aiRack);
    if (!n1 || !n2) return false;
    pool.forEach((t) => { if (t.blank) t.letter = ''; });
    const ok = (r) => r.length > 0 && rackCanMakeWord(r) && rackHasMove(r);
    let best = null;
    for (let i = 0; i < 80; i++) {
      shuffleArray(pool);
      const a = pool.slice(0, n1), b = pool.slice(n1);
      const okA = ok(a), okB = ok(b);
      if (okA && okB) { best = { a, b }; break; }
      if (!best && (okA || okB)) best = { a, b };
    }
    if (!best) {
      const fits = (x) => (t) => (x.blank ? t.blank : !t.blank && t.letter === x.letter);
      const moves = findAiMoves(pool, 2500);
      for (const m of moves) {
        const toA = m.cells.length <= n1;
        if (!toA && m.cells.length > n2) continue;
        const free = pool.slice(), take = [];
        let good = true;
        for (const x of m.cells) {
          const i = free.findIndex(fits(x));
          if (i < 0) { good = false; break; }
          take.push(free.splice(i, 1)[0]);
        }
        if (!good) continue;
        shuffleArray(free);
        const size = toA ? n1 : n2;
        const mine = take.concat(free.splice(0, size - take.length));
        best = toA ? { a: mine, b: free } : { a: free, b: mine };
        break;
      }
    }
    if (!best) return false;
    rack.splice(0, rack.length, ...best.a);
    aiRack.splice(0, aiRack.length, ...best.b);
    selectedId = null;
    hint = null;
    return true;
  }
  function endgamePass(hadMove, who) {
    if (bag.length) { endPass = 0; return 'continue'; }
    endPass++;
    if (reshuffled) {
      if (!answeredAfter && hadMove) { finishGame('passloss', who); return 'end'; }
      if (endPass >= 2) { finishGame('passend'); return 'end'; }
      return 'continue';
    }
    if (endPass >= 2) {
      if (reshuffleRacks()) { reshuffled = true; answeredAfter = false; endPass = 0; return 'shuffled'; }
      finishGame('stuck');
      return 'end';
    }
    return 'continue';
  }
  const RESHUFFLE_NOTE = ' Both players passed, so the tiles were reshuffled. Find a word!';
  function ensurePlayable(r) {
    if (!WORDS.length || !r.length || !bag.length || rackHasMove(r)) return false;
    let pick = null;
    poolMoves(r).forEach((m) => {
      const free = r.slice(), fromBag = [], taken = new Set();
      for (const x of m.cells) {
        const fits = (t) => (x.blank ? t.blank : !t.blank && t.letter === x.letter);
        const i = free.findIndex(fits);
        if (i >= 0) { free.splice(i, 1); continue; }
        const t = bag.find((b) => !taken.has(b) && fits(b));
        if (!t) return;
        taken.add(t);
        fromBag.push(t);
      }
      if (!pick || fromBag.length < pick.fromBag.length ||
        (fromBag.length === pick.fromBag.length && m.cells.length > pick.size)) pick = { fromBag, free, size: m.cells.length };
    });
    if (!pick || !pick.fromBag.length) return false;
    const out = shuffleArray(pick.free).slice(0, pick.fromBag.length);
    pick.fromBag.forEach((t, i) => {
      r[r.indexOf(out[i])] = t;
      bag.splice(bag.indexOf(t), 1);
    });
    out.forEach((t) => { if (t.blank) t.letter = ''; bag.push(t); });
    shuffleArray(bag);
    return true;
  }
  const COMMON_TECH = new Set(('code data wifi app apps chat mouse web bit bits pc tv usb file files link links game phone email cloud ' +
    'robot chip chips screen laptop video audio text net site user key keys mail icon menu click print scan drone cable power ' +
    'battery camera radio search share save send online virus blog byte disk drive photo music tool tools smart tech wire plug ' +
    'port ram cpu gps map maps sim ai os ui id it tablet server router login password folder image pixel bot hack hacker ' +
    'internet computer keyboard monitor printer speaker software hardware network website').split(' '));
  function orderRackHint(r) {
    if (!WORDS.length || r.length < 4) return;
    const all = findAiMoves(r, 400).filter((m) => m.cells.length >= 3 && m.cells.length <= 5);
    if (!all.length) return;
    const spelled = (m) => m.cells.slice().sort((a, b) => a.r - b.r || a.c - b.c).map((x) => x.letter).join('').toLowerCase();
    const common = all.filter((m) => COMMON_TECH.has(spelled(m)));
    const ms = common.length ? common : all;
    ms.sort((a, b) => b.cells.length - a.cells.length || b.total - a.total);
    const pool = r.slice(), word = [];
    ms[0].cells.slice().sort((a, b) => a.r - b.r || a.c - b.c).forEach((x) => {
      const i = x.blank ? pool.findIndex((t) => t.blank) : pool.findIndex((t) => !t.blank && t.letter === x.letter);
      if (i >= 0) word.push(pool.splice(i, 1)[0]);
    });
    if (word.length < 3) return;
    r.splice(0, r.length, ...word, ...pool);
  }
  function drawTiles() {
    const before = rack.length;
    draw(rack);
    ensurePlayable(rack, rack.length - before);
    orderRackHint(rack);
  }

  function pendingCells() {
    const out = [];
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (board[r][c] && !board[r][c].locked) out.push({ r, c });
      }
    }
    return out;
  }

  function recallAll() {
    hint = null;
    pendingCells().forEach(({ r, c }) => {
      const tile = board[r][c].tile;
      if (tile.blank) tile.letter = '';
      rack.push(tile);
      board[r][c] = null;
    });
  }

  function askBlank() {
    return new Promise((resolve) => {
      blankResolve = resolve;
      dlgBlank.showModal();
    });
  }
  let blankResolve = null;

  function animateCpuScore(gain) {
    const id = ++cpuAnimSeq;
    const to = aiScore, from = to - gain;
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || gain <= 0) { cpuCounting = false; cpuScoreEl.textContent = aiScore; if (gain > 0) SFX.ding(gain); return; }

    cpuCounting = true;
    cpuScoreEl.textContent = from;

    const pop = document.createElement('span');
    pop.className = 'score-pop';
    pop.textContent = '+' + gain;
    pop.addEventListener('animationend', () => pop.remove());
    cardCpu.appendChild(pop);
    const flyMs = SFX.whoosh(gain);

    cpuScoreEl.classList.remove('bump');
    void cpuScoreEl.offsetWidth;
    cpuScoreEl.classList.add('bump');

    setTimeout(() => {
      if (id !== cpuAnimSeq) return;
      const dur = SFX.count(gain);
      const t0 = performance.now();
      (function step(now) {
        if (id !== cpuAnimSeq) return;
        const k = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(1 - k, 3);
        if (k < 1) {
          cpuScoreEl.textContent = Math.round(from + (to - from) * e);
          requestAnimationFrame(step);
        } else {
          cpuCounting = false;
          cpuScoreEl.textContent = aiScore;
          SFX.ding(gain);
        }
      })(t0);
    }, flyMs);
  }

  const dlgWord = $('#dlgWord');
  const wdTabs = $('#wdTabs');
  const wdBody = $('#wdBody');

  function lockedLine(r, c, dr, dc) {
    const ok = (rr, cc) => rr >= 0 && cc >= 0 && rr < SIZE && cc < SIZE && board[rr][cc] && board[rr][cc].locked;
    let sr = r, sc = c;
    while (ok(sr - dr, sc - dc)) { sr -= dr; sc -= dc; }
    const cells = [];
    let rr = sr, cc = sc;
    while (ok(rr, cc)) { cells.push({ r: rr, c: cc }); rr += dr; cc += dc; }
    return { cells, word: cells.map((x) => board[x.r][x.c].tile.letter).join(''), tiles: cells.map((x) => board[x.r][x.c].tile) };
  }

  let wdAudio = null;
  function stopWordAudio() {
    if (wdAudio) { try { wdAudio.pause(); } catch (e) { } wdAudio = null; }
    if (window.speechSynthesis) speechSynthesis.cancel();
  }

  function clearWordInfo(noRender) {
    infoSeq++;
    stopWordAudio();
    selWord = new Set();
    selCell = -1;
    if (dlgWord.open) dlgWord.close();
    if (!noRender) render();
  }

  function mk(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function showOneWord(x) {
    const seq = ++infoSeq;
    selWord = new Set(x.w.cells.map((p) => p.r * SIZE + p.c));
    const word = x.w.word.toUpperCase();
    wdBody.innerHTML = '';

    let audioUrl = '';
    const canTTS = !!(window.speechSynthesis && window.SpeechSynthesisUtterance);
    const sp = mk('button', 'wd-speak');
    sp.type = 'button';
    sp.title = 'Listen';
    sp.setAttribute('aria-label', 'Listen to ' + word);
    sp.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M4 9.5v5h3.6l4.4 3.6V5.9L7.6 9.5z"/><path d="M15.2 8.6a5 5 0 010 6.8M17.6 6.2a8.4 8.4 0 010 11.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    sp.hidden = !canTTS;
    const speakTTS = () => {
      if (!canTTS) return;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(x.w.word.toLowerCase());
      u.lang = 'en-US';
      u.rate = .85;
      speechSynthesis.speak(u);
    };
    sp.addEventListener('click', () => {
      stopWordAudio();
      if (!audioUrl) { speakTTS(); return; }
      const a = new Audio(audioUrl);
      wdAudio = a;
      a.play().catch(() => { if (wdAudio === a) speakTTS(); });
    });

    const box = mk('div', 'wd-meaning');
    const head = mk('div', 'wd-mh');
    head.appendChild(mk('span', 'wd-mw', word));
    head.appendChild(sp);
    box.appendChild(head);
    const def = mk('div', 'wi-def', 'Looking up the meaning…');
    const defList = mk('div', 'wd-defs');
    defList.appendChild(def);
    box.appendChild(defList);
    const srcEl = mk('div', 'wd-src');
    srcEl.hidden = true;
    box.appendChild(srcEl);

    wdBody.append(box);
    render();

    checkWord(x.w.word).then((res) => {
      if (seq !== infoSeq) return;
      if (res && res.def) {
        const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
        const items = (res.defs && res.defs.length ? res.defs : [{ pos: res.pos, def: res.def }]);
        const srcOf = (it) => it.src || res.src;
        const kinds = [...new Set(items.map(srcOf))];
        if (items.length === 1) def.textContent = cap(items[0].def);
        else {
          defList.textContent = '';
          items.forEach((it, i) => {
            const row = mk('div', 'wd-def');
            row.appendChild(mk('span', 'wd-n', String(i + 1)));
            const txt = mk('div', 'wd-dt');
            if (it.pos) txt.appendChild(mk('i', 'wd-pos', it.pos));
            if (kinds.length > 1) txt.appendChild(mk('span', 'wd-tag', srcOf(it) === 'theme' ? 'Word list' : srcOf(it) === 'mw' ? 'MW' : 'Free'));
            txt.appendChild(document.createTextNode(cap(it.def)));
            row.appendChild(txt);
            defList.appendChild(row);
          });
        }
        const link = (href, text) => {
          const a = mk('a', null, text);
          a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
          return a;
        };
        srcEl.textContent = 'Source: ';
        kinds.forEach((k, i) => {
          if (i) srcEl.appendChild(document.createTextNode(' \u00b7 '));
          srcEl.appendChild(k === 'mw'
            ? document.createTextNode(res.dict === 'collegiate' ? 'Merriam-Webster\u2019s Collegiate Dictionary' : 'Merriam-Webster\u2019s School Dictionary')
            : k === 'theme'
              ? document.createTextNode((THEME_NAME ? THEME_NAME + ' ' : '') + 'Word list')
              : link('https://dictionaryapi.dev/', 'Free Dictionary API'));
        });
        if (kinds.includes('mw')) {
          srcEl.appendChild(document.createTextNode(' '));
          srcEl.appendChild(link('https://www.merriam-webster.com/dictionary/' + encodeURIComponent(x.w.word.toLowerCase()), 'See on merriam-webster.com'));
        }
        srcEl.hidden = false;
        if (res.audio) { audioUrl = res.audio; sp.hidden = false; sp.title = 'Listen (native speaker)'; }
      } else def.textContent = mwLimited() ? MW_LIMIT_MSG : 'No definition available.';
    }).catch((e) => {
      if (seq !== infoSeq) return;
      def.textContent = e && e.message === 'LIMIT' ? MW_LIMIT_MSG : 'Could not load the meaning. Check your internet connection.';
    });
  }

  function showWordInfo(r, c) {
    const words = [
      { dir: 'Across', w: lockedLine(r, c, 0, 1) },
      { dir: 'Down', w: lockedLine(r, c, 1, 0) }
    ].filter((x) => x.w.cells.length > 1);
    if (!words.length) { clearWordInfo(); return; }

    selCell = r * SIZE + c;
    wdTabs.innerHTML = '';
    if (words.length > 1) {
      words.forEach((x, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wd-tab' + (i === 0 ? ' on' : '');
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
        b.textContent = x.w.word.toUpperCase();
        b.title = x.dir === 'Across' ? 'Across (horizontal)' : 'Down (vertical)';
        b.addEventListener('click', () => {
          wdTabs.querySelectorAll('.wd-tab').forEach((o) => {
            const on = o === b;
            o.classList.toggle('on', on);
            o.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          showOneWord(x);
        });
        wdTabs.appendChild(b);
      });
      wdTabs.hidden = false;
    } else {
      wdTabs.hidden = true;
    }
    if (!dlgWord.open) dlgWord.showModal();
    showOneWord(words[0]);
  }

  dlgWord.addEventListener('close', () => { if (selCell !== -1) clearWordInfo(); });
  dlgWord.addEventListener('click', (e) => {
    // hanya klik pada backdrop/dialog itu sendiri yang boleh menutup;
    // klik pada tab, tombol suara, atau link di dalam popup tidak pernah menutup
    if (e.target !== dlgWord) return;
    const b = dlgWord.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dlgWord.close();
  });

  async function onCell(r, c) {
    const cur0 = board[r][c];
    if (cur0 && cur0.locked) { showWordInfo(r, c); return; }
    if (busy || over) return;
    const cur = board[r][c];

    if (cur) {
      if (!cur.locked) {
        const tile = cur.tile;
        if (tile.blank) tile.letter = '';
        rack.push(tile);
        board[r][c] = null;
        render();
      }
      return;
    }

    if (selectedId == null) {
      setMessage('Select a tile on your rack first, then tap a square on the board.');
      return;
    }
    await placeFromRack(selectedId, r, c);
  }

  async function placeFromRack(id, r, c) {
    if (busy || over || board[r][c]) return;
    let tile = rack.find((t) => t.id === id);
    if (!tile) return;

    if (tile.blank) {
      const letter = await askBlank();
      if (!letter) return;
      tile.letter = letter;
    }
    const idx = rack.findIndex((t) => t.id === id);
    if (idx < 0 || board[r][c]) return;
    hint = null;
    clearWordInfo(true);
    rack.splice(idx, 1);
    board[r][c] = { tile, locked: false };
    selectedId = null;
    render();
    SFX.place('you');
    zoomTo(r, c);
  }

  function moveOnBoard(sr, sc, tr, tc) {
    const src = board[sr][sc];
    if (!src || src.locked || board[tr][tc]) return;
    hint = null;
    clearWordInfo(true);
    board[tr][tc] = src;
    board[sr][sc] = null;
    render();
    SFX.place('you');
  }

  function boardToRack(sr, sc, index) {
    const src = board[sr][sc];
    if (!src || src.locked) return;
    const tile = src.tile;
    if (tile.blank) tile.letter = '';
    board[sr][sc] = null;
    hint = null;
    clearWordInfo(true);
    if (index == null || index < 0 || index > rack.length) rack.push(tile);
    else rack.splice(index, 0, tile);
    render();
  }

  function reorderRack(id, index) {
    const from = rack.findIndex((t) => t.id === id);
    if (from < 0 || index == null || index < 0) return;
    const [tile] = rack.splice(from, 1);
    rack.splice(Math.min(index, rack.length), 0, tile);
    render();
  }

  const DRAG_START_PX = 6;
  let dragSuppressClick = false;

  function startPointerDrag(e) {
    if (e.button != null && e.button !== 0) return;
    if (busy || over || blankResolve) return;
    const src = e.target.closest('#rack .rtile, #board .cell.tile.pending');
    if (!src) return;
    const fromRack = src.classList.contains('rtile');
    const info = fromRack
      ? { kind: 'rack', id: Number(src.dataset.id) }
      : { kind: 'board', r: Number(src.dataset.r), c: Number(src.dataset.c) };
    const pid = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    let ghost = null, lastOver = null, started = false;

    const clearOver = () => {
      if (lastOver) lastOver.classList.remove('drop-target');
      lastOver = null;
    };
    const targetAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;
      const cell = el.closest('#board .cell');
      if (cell) {
        const r = Number(cell.dataset.r), c = Number(cell.dataset.c);
        return board[r][c] ? { type: 'blocked' } : { type: 'cell', r, c, el: cell };
      }
      const rt = el.closest('#rack .rtile');
      if (rt) return { type: 'rackTile', id: Number(rt.dataset.id), el: rackEl };
      if (el.closest('#rack, .rack-card')) return { type: 'rack', el: rackEl };
      return null;
    };
    const place = (x, y) => {
      ghost.style.left = (x - ghost.offsetWidth / 2) + 'px';
      ghost.style.top = (y - ghost.offsetHeight / 2) + 'px';
    };

    const onMove = (ev) => {
      if (ev.pointerId !== pid) return;
      if (!started) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START_PX) return;
        started = true;
        const rect = src.getBoundingClientRect();
        ghost = document.createElement('div');
        ghost.className = (fromRack ? 'rtile' : 'cell tile pending') + ' drag-ghost';
        ghost.innerHTML = src.innerHTML;
        if (src.classList.contains('blank')) ghost.classList.add('blank');
        ghost.style.width = rect.width + 'px';
        ghost.style.height = rect.height + 'px';
        const k = src.offsetWidth ? rect.width / src.offsetWidth : 1;
        ghost.style.fontSize = (parseFloat(getComputedStyle(src).fontSize) * k) + 'px';
        document.body.appendChild(ghost);
        src.classList.add('drag-src');
        document.body.classList.add('is-dragging');
      }
      ev.preventDefault();
      place(ev.clientX, ev.clientY);
      const t = targetAt(ev.clientX, ev.clientY);
      const el = t && t.el ? t.el : null;
      if (el !== lastOver) { clearOver(); if (el) { el.classList.add('drop-target'); lastOver = el; } }
    };

    const finish = (ev, cancelled) => {
      if (ev.pointerId !== pid) return;
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      clearOver();
      if (!started) return;
      src.classList.remove('drag-src');
      document.body.classList.remove('is-dragging');
      const t = cancelled ? null : targetAt(ev.clientX, ev.clientY);
      if (ghost) ghost.remove();
      dragSuppressClick = true;
      setTimeout(() => { dragSuppressClick = false; }, 60);
      if (!t || busy || over) return;

      if (info.kind === 'rack') {
        if (t.type === 'cell') placeFromRack(info.id, t.r, t.c);
        else if (t.type === 'rackTile') reorderRack(info.id, rack.findIndex((x) => x.id === t.id));
        else if (t.type === 'rack') reorderRack(info.id, rack.length);
      } else {
        if (t.type === 'cell') moveOnBoard(info.r, info.c, t.r, t.c);
        else if (t.type === 'rackTile') boardToRack(info.r, info.c, rack.findIndex((x) => x.id === t.id));
        else if (t.type === 'rack') boardToRack(info.r, info.c);
      }
    };
    const onUp = (ev) => finish(ev, false);
    const onCancel = (ev) => finish(ev, true);

    window.addEventListener('pointermove', onMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
  }
  document.addEventListener('pointerdown', startPointerDrag);
  document.addEventListener('click', (e) => {
    if (dragSuppressClick) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  function onRack(id) {
    if (busy || over) return;
    clearWordInfo(true);
    selectedId = selectedId === id ? null : id;
    render();
  }

  function lineWord(r, c, dr, dc) {
    let sr = r, sc = c;
    while (sr - dr >= 0 && sc - dc >= 0 && board[sr - dr][sc - dc]) { sr -= dr; sc -= dc; }
    const cells = [];
    let rr = sr, cc = sc;
    while (rr < SIZE && cc < SIZE && board[rr][cc]) {
      cells.push({ r: rr, c: cc });
      rr += dr; cc += dc;
    }
    return { cells, word: cells.map((x) => board[x.r][x.c].tile.letter).join('') };
  }

  function playedWords() {
    const set = new Set();
    history.forEach((h) => (h.words || []).forEach((w) => { if (w && w.word) set.add(String(w.word).toLowerCase()); }));
    return set;
  }
  function repeatedWords(wordList) {
    const played = playedWords();
    const lw = wordList.map((w) => String(w).toLowerCase());
    return lw.filter((w, i) => played.has(w) || lw.indexOf(w) !== i);
  }

  function scoreWord(w, pendingSet) {
    let sum = 0, mult = 1;
    w.cells.forEach(({ r, c }) => {
      const t = board[r][c].tile;
      let v = t.blank ? 0 : t.value;
      if (pendingSet.has(r * SIZE + c)) {
        const p = premium[r][c];
        if (p === 'dl') v *= 2;
        else if (p === 'tl') v *= 3;
        else if (p === 'dw' || p === 'c') mult *= 2;
        else if (p === 'tw') mult *= 3;
      }
      sum += v;
    });
    return sum * mult;
  }

  function formedWords(p) {
    const sameRow = p.every((x) => x.r === p[0].r);
    const words = [];
    if (p.length > 1) {
      const dr = sameRow ? 0 : 1, dc = sameRow ? 1 : 0;
      words.push(lineWord(p[0].r, p[0].c, dr, dc));
      p.forEach((x) => {
        const w = lineWord(x.r, x.c, dc, dr);
        if (w.cells.length > 1) words.push(w);
      });
    } else {
      const h = lineWord(p[0].r, p[0].c, 0, 1);
      const v = lineWord(p[0].r, p[0].c, 1, 0);
      if (h.cells.length > 1) words.push(h);
      if (v.cells.length > 1) words.push(v);
    }
    return words;
  }

  async function submit() {
    if (busy || over) return;
    const seq = gameSeq;
    const p = pendingCells();
    if (!p.length) { await onPass(); return; }

    const sameRow = p.every((x) => x.r === p[0].r);
    const sameCol = p.every((x) => x.c === p[0].c);
    if (!sameRow && !sameCol) {
      rejectMove(p);
      return;
    }

    if (p.length > 1) {
      if (sameRow) {
        const cols = p.map((x) => x.c);
        for (let c = Math.min(...cols); c <= Math.max(...cols); c++) {
          if (!board[p[0].r][c]) { rejectMove(p); return; }
        }
      } else {
        const rows = p.map((x) => x.r);
        for (let r = Math.min(...rows); r <= Math.max(...rows); r++) {
          if (!board[r][p[0].c]) { rejectMove(p); return; }
        }
      }
    }

    const words = formedWords(p);
    if (!words.length) { rejectMove(p); return; }

    const hasLocked = board.some((row) => row.some((x) => x && x.locked));
    if (!hasLocked) {
      if (!p.some((x) => x.r === CENTER && x.c === CENTER)) {
        rejectMove(p);
        return;
      }
    } else if (!words.some((w) => w.cells.some((x) => board[x.r][x.c].locked))) {
      rejectMove(p);
      return;
    }

    const repeated = repeatedWords(words.map((w) => w.word));
    if (repeated.length) {
      const bad = [];
      words.forEach((w) => { if (repeated.includes(w.word.toLowerCase())) bad.push(...w.cells); });
      SFX.wrong();
      rejectMove(bad.length ? bad : p);
      setMessage('"' + repeated[0].toUpperCase() + '" has already been played. Each word can only be used once per game.', 'err');
      return;
    }

    const unique = [...new Set(words.map((w) => w.word.toLowerCase()))];
    setBusy(true);
    const prevMsg = { t: msgEl.textContent, c: msgEl.className };
    const restoreMsg = () => { msgEl.textContent = prevMsg.t; msgEl.className = prevMsg.c; };
    setMessage('Checking the dictionary…', 'busy');
    let results;
    try {
      results = await Promise.all(unique.map(checkWord));
    } catch (e) {
      if (seq !== gameSeq) return;
      setBusy(false);
      if (e && e.message === 'LIMIT') {
        setMessage(MW_LIMIT_MSG, 'err');
      } else if (e && e.message === 'KEY') {
        setMessage('Invalid Merriam-Webster API key (Collegiate / School Dictionary). Server said: "' + (e.detail || 'no details') +
          '". Check the key in settings ⚙.', 'err');
      } else {
        setMessage('Could not reach the dictionary. Check your internet connection and try again.', 'err');
      }
      return;
    }
    if (seq !== gameSeq) return;
    const info = new Map(unique.map((w, i) => [w, results[i]]));
    unique.forEach((w, i) => pvResult.set(w, !!results[i].valid));
    pvApply();
    const invalid = unique.filter((w) => !info.get(w).valid);
    if (invalid.length) {
      setBusy(false);
      restoreMsg();
      SFX.wrong();
      const bad = [];
      words.forEach((w) => { if (invalid.includes(w.word.toLowerCase())) bad.push(...w.cells); });
      rejectMove(bad.length ? bad : p);
      setMessage('"' + invalid[0].toUpperCase() + '" was not found in Merriam-Webster. Try another word.', 'err');
      return;
    }

    const pendingSet = new Set(p.map((x) => x.r * SIZE + x.c));
    let total = 0;
    const entryWords = words.map((w) => {
      const pts = scoreWord(w, pendingSet);
      total += pts;
      const d = info.get(w.word.toLowerCase());
      return { word: w.word, points: pts, def: d.def, pos: d.pos };
    });
    const bingo = p.length === BINGO_TILES;
    if (bingo) total += BINGO_BONUS;

    pvFrozen = true;
    hint = null;
    moveSeq++;
    const p2 = duo && activeP === 2;
    p.forEach(({ r, c }) => { board[r][c].locked = true; board[r][c].by = p2 ? 'cpu' : 'you'; board[r][c].moveNo = moveSeq; });
    if (p2) aiScore += total; else score += total;
    lastCpu = p2 ? new Set(p.map((x) => x.r * SIZE + x.c)) : new Set();
    history.push({ who: p2 ? 'cpu' : 'you', words: entryWords, bingo, total });
    endPass = 0; if (reshuffled) answeredAfter = true;
    drawTiles();
    selectedId = null;
    render();
    restoreMsg();
    if (p2) { animateCpuScore(total); await sleep(1100); } else await Promise.all([sleep(700), animateYouScore(total, p)]);
    pvFrozen = false;
    pvClear(true);
    if (seq !== gameSeq) return;

    if (!rack.length && !bag.length) {
      setBusy(false);
      finishGame(p2 ? 'cpu' : 'you');
      return;
    }
    if (gameIsStuck()) {
      setBusy(false);
      setMessage('No more words can be formed. Game over!', 'ok');
      finishGame('stuck');
      return;
    }
    if (duo) {
      await nextPlayer(curName() + ' played ' + entryWords.map((w) => w.word).join(', ') + ' for ' + total + ' points' + (bingo ? ' (bingo!)' : '') + '.');
      return;
    }
    await aiTurn('');
  }

  let shuffling = false;
  function onShuffle() {
    if (busy || over || shuffling) return;
    if (rack.length < 2) return;
    const before = new Map();
    rackEl.querySelectorAll('.rtile').forEach((el) => {
      const r = el.getBoundingClientRect();
      before.set(Number(el.dataset.id), { x: r.left, y: r.top });
    });
    const prev = rack.map((t) => t.id).join(',');
    let tries = 0;
    do { shuffleArray(rack); } while (rack.map((t) => t.id).join(',') === prev && ++tries < 8);
    selectedId = null;
    render();
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tiles = Array.from(rackEl.querySelectorAll('.rtile'));
    if (reduce || !tiles.length || !tiles[0].animate) return;
    shuffling = true;

    const T = (x, y, s, r) => 'translate(' + x + 'px,' + y + 'px) scale(' + s + ') rotate(' + r + 'deg)';
    const REST = 'inset 0 -3px 0 #d9b86a, 0 2px 4px rgba(0,0,0,.3)';
    const UP = 'inset 0 -3px 0 #d9b86a, 0 12px 16px rgba(0,0,0,.32)';
    const DUR = 820, STAGGER = 35;
    const anims = [];
    tiles.forEach((el, i) => {
      const from = before.get(Number(el.dataset.id));
      const to = el.getBoundingClientRect();
      if (!from || !to.width) return;
      const dx = from.x - to.left, dy = from.y - to.top;
      const lift = to.height * .22;
      const right = dx < 0;
      const arc = (dx === 0 ? 0 : (right ? -1 : 1)) * to.height * .42;
      const tilt = dx === 0 ? 0 : (right ? 5 : -5);
      el.style.zIndex = String(right ? 20 + i : 10 + i);
      anims.push(el.animate([
        { transform: T(dx, dy, 1, 0), boxShadow: REST, offset: 0, easing: 'ease-out' },
        { transform: T(dx, dy - lift, 1.08, 0), boxShadow: UP, offset: .18, easing: 'ease-in-out' },
        { transform: T(dx / 2, dy / 2 - lift + arc, 1.1, tilt), boxShadow: UP, offset: .5, easing: 'ease-in-out' },
        { transform: T(0, -lift, 1.08, 0), boxShadow: UP, offset: .8, easing: 'cubic-bezier(.3,1.5,.5,1)' },
        { transform: T(0, 0, 1, 0), boxShadow: REST, offset: 1 }
      ], { duration: DUR, delay: i * STAGGER, fill: 'backwards' }).finished.catch(() => { }));
    });
    Promise.all(anims).then(() => {
      shuffling = false;
      tiles.forEach((el) => { el.style.zIndex = ''; });
    });
    if (!anims.length) shuffling = false;
  }

  function updatePassBadge() {
    if (submitMode === 'pass') {
      btns.submit.title = 'Pass your turn';
      btns.submit.setAttribute('aria-label', 'Pass your turn');
    }
  }

  function updateSubmitBtn() {
    const has = !!board && board.some((row) => row.some((x) => x && !x.locked));
    const mode = has ? 'submit' : 'pass';
    if (mode === submitMode) return;
    submitMode = mode;
    const b = btns.submit;
    b.classList.toggle('pass', mode === 'pass');
    b.querySelector('.ico').innerHTML = mode === 'pass' ? ICON_PASS : ICON_SUBMIT;
    b.querySelector('.lbl').textContent = mode === 'pass' ? 'Pass' : 'Submit';
    b.title = mode === 'pass' ? 'Pass your turn' : 'Submit word';
    b.setAttribute('aria-label', mode === 'pass' ? 'Pass your turn' : 'Submit word');
    if (mode === 'pass') updatePassBadge();
  }

  function updateSwapBadge(pop) {
    if (swapCountEl) {
      swapCountEl.textContent = swapsLeft;
      if (pop) { swapCountEl.classList.remove('pop'); void swapCountEl.offsetWidth; swapCountEl.classList.add('pop'); }
    }
    btns.swap.classList.toggle('no-hints', swapsLeft <= 0);
    const t = swapsLeft + (swapsLeft === 1 ? ' swap left' : ' swaps left');
    btns.swap.title = 'Swap tiles (' + t + ')';
    btns.swap.setAttribute('aria-label', 'Swap, ' + t);
  }

  const swapMax = () => Math.min(rack.length, bag.length);

  function renderSwapDlg(first, warn) {
    const before = new Map();
    if (!first) dlgSwap.querySelectorAll('.sw-tile').forEach((el) => before.set(el.dataset.id, el.getBoundingClientRect()));
    const max = swapMax();
    const byId = new Map(rack.map((t) => [t.id, t]));
    const mk = (t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sw-tile' + (t.blank ? ' blank' : '');
      b.dataset.id = t.id;
      b.innerHTML = t.blank ? '' : t.letter + '<span class="v">' + t.value + '</span>';
      b.setAttribute('aria-label', (t.blank ? 'Blank tile' : 'Letter ' + t.letter) + (swapSel.includes(t.id) ? ', selected' : ''));
      b.addEventListener('click', () => {
        const k = swapSel.indexOf(t.id);
        if (k >= 0) swapSel.splice(k, 1);
        else if (swapSel.length >= max) { renderSwapDlg(false, true); return; }
        else swapSel.push(t.id);
        renderSwapDlg();
      });
      return b;
    };
    swSlots.innerHTML = '';
    for (let k = 0; k < max; k++) {
      if (k < swapSel.length) swSlots.appendChild(mk(byId.get(swapSel[k])));
      else { const sl = document.createElement('span'); sl.className = 'sw-slot'; swSlots.appendChild(sl); }
    }
    swGrid.innerHTML = '';
    rack.forEach((t) => {
      if (swapSel.includes(t.id)) { const ho = document.createElement('span'); ho.className = 'sw-hole'; swGrid.appendChild(ho); }
      else swGrid.appendChild(mk(t));
    });
    swSub.textContent = 'Select up to ' + max + (max === 1 ? ' tile' : ' tiles') + ' that you want to swap';
    swSub.classList.remove('warn');
    if (warn) { void swSub.offsetWidth; swSub.classList.add('warn'); }
    swBag.textContent = bag.length;
    swLeft.textContent = swapsLeft + (swapsLeft === 1 ? ' swap left' : ' swaps left');
    btnDoSwap.disabled = swapSel.length === 0;
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!first && !reduce) {
      dlgSwap.querySelectorAll('.sw-tile').forEach((el) => {
        const o = before.get(el.dataset.id);
        if (!o || !el.animate) return;
        const n = el.getBoundingClientRect();
        const dx = o.left - n.left, dy = o.top - n.top;
        if (!dx && !dy) return;
        el.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
          { duration: 220, easing: 'cubic-bezier(.2,.9,.3,1)' });
      });
    }
  }
  function onSwap() {
    if (busy || over) return;
    if (swapsLeft <= 0) {
      setMessage('You have used all ' + swapsTotal + ' swaps this game.', 'err');
      if (swapCountEl) { swapCountEl.classList.remove('nudge'); void swapCountEl.offsetWidth; swapCountEl.classList.add('nudge'); }
      return;
    }
    if (!bag.length) { setMessage('The bag is empty, so there is nothing to swap with.', 'err'); return; }
    if (!rack.length) return;
    recallAll();
    selectedId = null;
    render();
    swapSel = [];
    renderSwapDlg(true);
    dlgSwap.showModal();
  }
  function doSwap() {
    if (busy || over || !swapSel.length || swapsLeft <= 0) return;
    const ids = new Set(swapSel);
    const chosen = rack.filter((t) => ids.has(t.id));
    if (!chosen.length || chosen.length > bag.length) return;
    const fresh = [];
    for (let i = 0; i < chosen.length; i++) fresh.push(bag.pop());
    let freshIds = new Set(fresh.map((t) => t.id));
    chosen.forEach((t) => { if (t.blank) t.letter = ''; });
    bag.push(...chosen);
    shuffleArray(bag);
    const queue = fresh.slice();
    rack.splice(0, rack.length, ...rack.map((t) => (ids.has(t.id) ? queue.shift() : t)));
    ensureVowels(rack, fresh);
    const keptIds = new Set(rack.filter((t) => !freshIds.has(t.id)).map((t) => t.id));
    ensurePlayable(rack, fresh.length);
    orderRackHint(rack);
    freshIds = new Set(rack.filter((t) => !keptIds.has(t.id)).map((t) => t.id));
    swapsLeft--;
    selectedId = null;
    hint = null;
    dlgSwap.close();
    updateSwapBadge(true);
    render();
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce) {
      let k = 0;
      rackEl.querySelectorAll('.rtile').forEach((el) => {
        if (!freshIds.has(Number(el.dataset.id)) || !el.animate) return;
        el.animate([
          { transform: 'translateY(-26px) scale(.5) rotate(-14deg)', opacity: 0 },
          { transform: 'translateY(4px) scale(1.08) rotate(3deg)', opacity: 1, offset: .65 },
          { transform: 'none', opacity: 1 }
        ], { duration: 520, delay: (k++) * 60, easing: 'cubic-bezier(.2,1.2,.4,1)', fill: 'backwards' });
      });
    }
    const n = chosen.length;
    setMessage('Swapped ' + n + (n === 1 ? ' letter' : ' letters') + '. Keep playing, ' + curName() + '! (' +
      swapsLeft + (swapsLeft === 1 ? ' swap' : ' swaps') + ' left)', 'ok');
  }

  let cfResolve = null;
  function askConfirm(opts) {
    const dlg = $('#dlgConfirm');
    $('#cfTitle').textContent = opts.title;
    $('#cfText').textContent = opts.text;
    $('#cfYes').textContent = opts.yes || 'Yes';
    return new Promise((resolve) => {
      if (cfResolve) cfResolve(false);
      cfResolve = resolve;
      dlg.showModal();
      $('#cfNo').focus();
    });
  }
  function cfFinish(v) {
    const r = cfResolve;
    cfResolve = null;
    const dlg = $('#dlgConfirm');
    if (dlg.open) dlg.close();
    if (r) r(v);
  }
  $('#cfYes').addEventListener('click', () => cfFinish(true));
  $('#cfNo').addEventListener('click', () => cfFinish(false));
  $('#dlgConfirm').addEventListener('close', () => cfFinish(false));

  async function onPass() {
    if (busy || over) return;
    let passText = 'You will skip this turn without playing a word. You can pass as many times as you like.';
    if (!bag.length) {
      if (reshuffled && !answeredAfter && rackHasMove(rack)) passText = 'A word can still be played with your tiles. If you pass now, the game ends and the higher score wins.';
      else if (reshuffled) passText += ' If both players pass twice in a row, the game ends and the higher score wins.';
      else passText += ' The bag is empty: if both players pass, the tiles will be reshuffled.';
    }
    const okPass = await askConfirm({
      title: 'Pass your turn?',
      text: passText,
      yes: 'Pass'
    });
    if (!okPass || busy || over) return;
    recallAll();
    selectedId = null;
    updatePassBadge();
    lastCpu = new Set();
    const hadMove = rackHasMove(rack);
    history.push({ who: duo && activeP === 2 ? 'cpu' : 'you', words: [], note: duo ? curName() + ' passed.' : 'You passed.', total: 0 });
    render();
    const res = endgamePass(hadMove, duo ? curName() : playerName);
    if (res === 'end') return;
    if (res === 'continue' && gameIsStuck()) {
      setMessage('No more words can be formed. Game over!', 'ok');
      finishGame('stuck');
      return;
    }
    const extra = res === 'shuffled' ? RESHUFFLE_NOTE : '';
    if (res === 'shuffled') render();
    if (duo) { await nextPlayer(curName() + ' passed.' + extra); return; }
    await aiTurn('You passed.' + extra);
  }

  async function onHint() {
    if (busy || over) return;
    if (hintsLeft <= 0) {
      if (hintCountEl) { hintCountEl.classList.remove('nudge'); void hintCountEl.offsetWidth; hintCountEl.classList.add('nudge'); }
      return;
    }
    if (!WORDS.length) {
      setMessage('The word list could not be loaded, so hints are not available.', 'err');
      return;
    }
    const okHint = await askConfirm({
      title: 'Use a hint?',
      text: 'You have ' + hintsLeft + (hintsLeft === 1 ? ' hint' : ' hints') + ' left. Using one shows a suggested word and costs 1 hint.',
      yes: 'Use hint'
    });
    if (!okHint || busy || over) return;
    recallAll();
    selectedId = null;
    render();
    setBusy(true);
    setMessage('Looking for a word…', 'busy');
    const seq = gameSeq;
    await sleep(40);
    const moves = findAiMoves(rack);
    if (seq !== gameSeq) return;
    setBusy(false);
    if (!moves.length) {
      setMessage('No word found with your tiles. Try Swap.', 'err');
      return;
    }
    setMessage('Checking the suggestion…', 'busy');
    setBusy(true);
    const good = [];
    let netErr = false;
    for (let i = 0; i < moves.length && i < 25 && good.length < 3; i++) {
      const mv = moves[i];
      const r0 = scoreCells(mv.cells, true);
      const ws = [...new Set(r0.words.map((w) => w.word.toLowerCase()))];
      try {
        const rs = await Promise.all(ws.map(checkWord));
        if (seq !== gameSeq) return;
        if (rs.every((x) => x && x.valid)) good.push(mv);
      } catch (e) { netErr = e && e.message === 'LIMIT' ? MW_LIMIT_MSG : true; break; }
    }
    if (seq !== gameSeq) return;
    setBusy(false);
    if (!good.length) {
      setMessage(netErr === MW_LIMIT_MSG ? MW_LIMIT_MSG : netErr
        ? 'Could not reach the dictionary to check a hint. Check your internet connection.'
        : 'No dictionary-approved word found with your tiles. Try Swap.', 'err');
      return;
    }
    const m = good[Math.floor(Math.random() * good.length)];
    const res = scoreCells(m.cells, true);
    hint = new Map(m.cells.map((x) => [x.r * SIZE + x.c, x.letter]));
    render();
    hintsLeft--;
    updateHintBadge(true);
    setMessage('Hint: ' + res.words.map((w) => w.word.toUpperCase()).join(', ') + ' for ' + res.total +
      ' points. The letters to place are shown on the board.', 'ok');
  }

  function scoreCells(cells, detail) {
    cells.forEach((x) => {
      board[x.r][x.c] = {
        tile: { id: -1, letter: x.letter, value: x.blank ? 0 : VALUE[x.letter], blank: x.blank },
        locked: false
      };
    });
    const p = cells.map(({ r, c }) => ({ r, c }));
    const pendingSet = new Set(p.map((x) => x.r * SIZE + x.c));
    const words = formedWords(p);
    let total = 0;
    const info = [];
    words.forEach((w) => {
      const pts = scoreWord(w, pendingSet);
      total += pts;
      if (detail) info.push({ word: w.word, points: pts });
    });
    if (cells.length === BINGO_TILES) total += BINGO_BONUS;
    cells.forEach((x) => { board[x.r][x.c] = null; });
    return { total, words: info };
  }

  function genMoves(tr, out, seen, deadline, rackSrc) {
    const cnt = new Array(26).fill(0);
    let blanks = 0;
    (rackSrc || aiRack).forEach((t) => { if (t.blank) blanks++; else cnt[t.letter.charCodeAt(0) - 65]++; });

    const g = (r, c) => {
      if (r < 0 || c < 0 || r >= SIZE || c >= SIZE) return '';
      const cell = tr ? board[c][r] : board[r][c];
      return cell ? cell.tile.letter.toLowerCase() : '';
    };
    const boardEmpty = !board[CENTER][CENTER];
    const isAnchor = (r, c) => !g(r, c) && (boardEmpty
      ? (r === CENTER && c === CENTER)
      : !!(g(r - 1, c) || g(r + 1, c) || g(r, c - 1) || g(r, c + 1)));

    const ALL = (1 << 26) - 1;
    const maskCache = new Map();
    const crossMask = (r, c) => {
      const key = r * SIZE + c;
      if (maskCache.has(key)) return maskCache.get(key);
      let up = '', rr = r - 1;
      while (rr >= 0 && g(rr, c)) { up = g(rr, c) + up; rr--; }
      let dn = '', r2 = r + 1;
      while (r2 < SIZE && g(r2, c)) { dn += g(r2, c); r2++; }
      let m = ALL;
      if (up || dn) {
        m = 0;
        for (let i = 0; i < 26; i++) if (isWord(up + String.fromCharCode(97 + i) + dn)) m |= (1 << i);
      }
      maskCache.set(key, m);
      return m;
    };

    let curR = 0, curA = 0, abort = false, nodes = 0;

    const record = (placed) => {
      const cells = placed.map((x) => tr
        ? { r: x.c, c: curR, letter: x.L.toUpperCase(), blank: x.blank }
        : { r: curR, c: x.c, letter: x.L.toUpperCase(), blank: x.blank });
      const key = cells.map((x) => x.r + ',' + x.c + x.letter + (x.blank ? '*' : '')).join('|');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ cells });
    };

    const extendRight = (word, placed, c) => {
      if (abort) return;
      if ((++nodes & 1023) === 0 && performance.now() > deadline) { abort = true; return; }
      if (c > curA && (c >= SIZE || !g(curR, c)) && isWord(word)) record(placed);
      if (c >= SIZE) return;
      const ch = g(curR, c);
      if (ch) {
        const nw = word + ch;
        if (hasPrefix(nw)) extendRight(nw, placed, c + 1);
        return;
      }
      const m = crossMask(curR, c);
      for (let i = 0; i < 26; i++) {
        if (!(m & (1 << i))) continue;
        let useBlank;
        if (cnt[i] > 0) useBlank = false; else if (blanks > 0) useBlank = true; else continue;
        const L = String.fromCharCode(97 + i);
        const nw = word + L;
        if (!hasPrefix(nw)) continue;
        if (useBlank) blanks--; else cnt[i]--;
        placed.push({ c, L, blank: useBlank });
        extendRight(nw, placed, c + 1);
        placed.pop();
        if (useBlank) blanks++; else cnt[i]++;
      }
    };

    const leftPart = (word, tiles, limit) => {
      if (abort) return;
      const k = tiles.length;
      extendRight(word, tiles.map((t, i) => ({ c: curA - k + i, L: t.L, blank: t.blank })), curA);
      if (limit <= 0) return;
      for (let i = 0; i < 26; i++) {
        let useBlank;
        if (cnt[i] > 0) useBlank = false; else if (blanks > 0) useBlank = true; else continue;
        const L = String.fromCharCode(97 + i);
        const nw = word + L;
        if (!hasPrefix(nw)) continue;
        if (useBlank) blanks--; else cnt[i]--;
        tiles.push({ L, blank: useBlank });
        leftPart(nw, tiles, limit - 1);
        tiles.pop();
        if (useBlank) blanks++; else cnt[i]++;
      }
    };

    for (let r = 0; r < SIZE && !abort; r++) {
      if (boardEmpty && r !== CENTER) continue;
      for (let a = 0; a < SIZE && !abort; a++) {
        if (!isAnchor(r, a)) continue;
        curR = r; curA = a;
        if (a > 0 && g(r, a - 1)) {
          let s = a - 1;
          while (s > 0 && g(r, s - 1)) s--;
          let w = '';
          for (let k = s; k < a; k++) w += g(r, k);
          if (hasPrefix(w)) extendRight(w, [], a);
        } else {
          let limit = 0, k = a - 1;
          while (k >= 0 && !g(r, k) && !isAnchor(r, k)) { limit++; k--; }
          leftPart('', [], limit);
        }
      }
    }
  }

  function findAiMoves(rackSrc, ms) {
    const raw = [];
    const seen = new Set();
    const deadline = performance.now() + (ms || 3000);
    genMoves(false, raw, seen, deadline, rackSrc);
    genMoves(true, raw, seen, deadline, rackSrc);
    const moves = raw.filter((m) => {
      const r = scoreCells(m.cells, true);
      m.total = r.total;
      return !repeatedWords(r.words.map((w) => w.word)).length;
    });
    moves.sort((a, b) => b.total - a.total);
    return moves;
  }

  function pickMove(moves) {
    const lead = aiScore - score;
    const BASE = { easy: 5, medium: 10, hard: 16 };
    const CAP = { easy: 3, medium: 3, hard: 4 };
    let list = moves.filter((m) => m.cells.length <= (CAP[level] || 5));
    if (!list.length) list = moves.slice(-Math.min(moves.length, 5));
    const mine = history.filter((h) => h.who === 'you' && h.total > 0);
    const avg = mine.length ? mine.reduce((n, h) => n + h.total, 0) / mine.length : 10;
    const ceil = Math.max(5, Math.round(avg * 0.85) + (lead < -10 ? 4 : lead < 0 ? 1 : -2));
    const under = list.filter((m) => m.total <= ceil);
    list = under.length ? under : list.slice().sort((x, y) => x.total - y.total).slice(0, 3);
    let target = (BASE[level] || 12) + Math.max(-7, Math.min(8, -lead / 5));
    target = Math.max(3, target) * (0.65 + Math.random() * 0.7);
    const ranked = list.slice().sort((x, y) => Math.abs(x.total - target) - Math.abs(y.total - target));
    return ranked[Math.floor(Math.random() * Math.min(3, ranked.length))];
  }

  async function chooseVerifiedMove(moves, seq, best) {
    let list = moves;
    for (let attempt = 0; attempt < 6 && list.length; attempt++) {
      let m;
      if (best) {
        const cap = { easy: 3, medium: 3, hard: 4 }[level] || 4;
        let pool = list.filter((x) => x.cells.length <= cap);
        if (!pool.length) pool = list.slice(-Math.min(list.length, 3));
        m = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
      } else m = pickMove(list);
      const res = scoreCells(m.cells, true);
      const uniq = [...new Set(res.words.map((w) => w.word.toLowerCase()))];
      // An error (offline, daily limit, timeout) is thrown: never play an unchecked word.
      const checks = await Promise.race([
        Promise.all(uniq.map(checkWord)),
        new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT')), 8000))
      ]);
      if (seq !== gameSeq) return null;
      if (checks.every((c) => c.valid)) {
        res.words.forEach((w) => {
          const d = checks[uniq.indexOf(w.word.toLowerCase())];
          if (d) { w.def = d.def; w.pos = d.pos; }
        });
        return { m, res };
      }
      list = list.filter((x) => x !== m);
    }
    return null;
  }

  function handoff(name) {
    return new Promise((resolve) => {
      $('#hdName').textContent = name;
      appEl.classList.add('handoff');
      const done = () => { dlgHand.removeEventListener('close', done); appEl.classList.remove('handoff'); resolve(); };
      dlgHand.addEventListener('close', done);
      dlgHand.showModal();
    });
  }

  async function nextPlayer(note) {
    const seq = gameSeq;
    [rack, aiRack] = [aiRack, rack];
    [swapsLeft, cpuSwapsLeft] = [cpuSwapsLeft, swapsLeft];
    [hintsLeft, cpuHintsLeft] = [cpuHintsLeft, hintsLeft];
    activeP = activeP === 1 ? 2 : 1;
    selectedId = null;
    hint = null;
    const refreshed = ensurePlayable(rack, 0);
    let msg = note + ' ' + curName() + ', it\'s your turn!';
    if (refreshed) msg += ' Some of your tiles were refreshed because no word fit the board.';
    if (!rackHasMove(rack)) msg += ' No word fits your tiles right now, so tap Pass.';
    setTurn(activeP === 1 ? 'you' : 'cpu');
    updateSwapBadge();
    updateHintBadge();
    setBusy(false);
    render();
    setMessage(msg, 'ok');
    flashTurn();
  }

  async function aiTurn(prefix) {
    if (over) return;
    const seq = gameSeq;
    setBusy(true);
    setTurn('cpu');
    setMessage((prefix ? prefix + ' ' : '') + 'The computer is thinking…', 'busy');
    try {
      await sleep(750);
      if (seq !== gameSeq) return;

      if (!WORDS.length) {
        setTurn('you');
        setBusy(false);
        setMessage('The computer\'s word list could not be loaded, so it skips its turn.', 'err');
        return;
      }

      ensurePlayable(aiRack);
      const moves = findAiMoves();
      if (seq !== gameSeq) return;

      cpuTurns++;
      const forcePass = bag.length > 0 && cpuPasses === 0 && cpuTurns >= cpuPassAt;
      let choice = (moves.length && !forcePass) ? await chooseVerifiedMove(moves, seq) : null;
      if (seq !== gameSeq) return;
      let usedHint = false;
      if (choice && cpuHintsLeft > 0 && cpuTurns - cpuLastHint >= 3 && score - aiScore >= 10 && moves[0].total - choice.res.total >= CPU_HINT_GAIN) {
        const better = await chooseVerifiedMove(moves.filter((x) => x.total <= choice.res.total + 8), seq, true).catch(() => null);
        if (seq !== gameSeq) return;
        if (better && better.res.total > choice.res.total) { choice = better; usedHint = true; cpuHintsLeft--; cpuLastHint = cpuTurns; }
      }

      let msg;
      if (choice) {
        const { m, res } = choice;
        const pool = aiRack.slice();
        const ordered = m.cells.slice().sort((a, b) => a.r - b.r || a.c - b.c);
        cpuBadge.textContent = '🤖 Computer is placing tiles…';
        setMessage('The computer found a word and is placing its tiles…', 'busy');
        const landed = new Set();
        const flights = [];
        const cpuMove = ++moveSeq;
        for (const x of ordered) {
          if (seq !== gameSeq) return;
          const i = x.blank ? pool.findIndex((t) => t.blank) : pool.findIndex((t) => !t.blank && t.letter === x.letter);
          const t = pool.splice(i, 1)[0];
          if (t.blank) t.letter = x.letter;
          flights.push(flyCpuTile(t, x).then(() => {
            if (seq !== gameSeq) return;
            board[x.r][x.c] = { tile: t, locked: true, by: 'cpu', moveNo: cpuMove };
            SFX.place('cpu');
            landed.add(x.r * SIZE + x.c);
            lastCpu = new Set(landed);
            render();
          }));
          await sleep(CPU_STAGGER_MS);
        }
        await Promise.all(flights);
        if (seq !== gameSeq) return;
        await sleep(350);
        aiRack = pool;
        const pts = usedHint ? Math.max(1, Math.floor(res.total / 2)) : res.total;
        aiScore += pts;
        animateCpuScore(pts);
        lastCpu = new Set(m.cells.map((x) => x.r * SIZE + x.c));
        const bingo = m.cells.length === BINGO_TILES;
        const entry = { who: 'cpu', words: res.words, bingo, total: pts };
        history.push(entry);
        endPass = 0; if (reshuffled) answeredAfter = true;
        draw(aiRack);
        msg = 'The computer played ' + res.words.map((w) => w.word).join(', ') + ' for ' + pts +
          ' points' + (bingo ? ' (bingo!)' : '') + (usedHint ? ' (used a hint: half points, ' + cpuHintsLeft + ' left)' : '') + '. Your turn, ' + playerName + '!';
      } else if (!forcePass && bag.length > 0 && aiRack.length && cpuSwapsLeft > 0) {
        cpuSwapsLeft--;
        const old = aiRack.splice(0, aiRack.length);
        old.forEach((t) => { if (t.blank) t.letter = ''; });
        bag.push(...old);
        shuffleArray(bag);
        draw(aiRack);
        history.push({ who: 'cpu', words: [], note: 'Computer swapped its tiles.', total: 0 });
        msg = 'The computer could not find a word and swapped its tiles (' + cpuSwapsLeft + (cpuSwapsLeft === 1 ? ' swap' : ' swaps') + ' left). Your turn, ' + playerName + '!';
      } else {
        cpuPasses++;
        history.push({ who: 'cpu', words: [], note: 'Computer passed.', total: 0 });
        msg = (forcePass ? 'The computer decided to pass' : 'The computer has no move and passed') + '. Your turn, ' + playerName + '!';
        const res = endgamePass(false, 'Computer');
        if (res === 'end') { setBusy(false); return; }
        if (res === 'shuffled') msg = 'The computer passed.' + RESHUFFLE_NOTE + ' Your turn, ' + playerName + '!';
      }

      render();
      if (!aiRack.length && !bag.length) { setBusy(false); setMessage(msg, 'ok'); finishGame('cpu'); return; }
      if (gameIsStuck()) { setBusy(false); setMessage(msg + ' No more words can be formed.', 'ok'); finishGame('stuck'); return; }
      if (ensurePlayable(rack, 0)) {
        msg += ' Some of your tiles were refreshed because no word fit the board.';
        render();
      }
      if (!rackHasMove(rack)) msg += ' No word fits your tiles right now, so tap Pass.';
      setTurn('you');
      setBusy(false);
      setMessage(msg, 'ok');
    } catch (e) {
      console.error(e);
      if (seq !== gameSeq) return;
      setTurn('you');
      setBusy(false);
      render();
      setMessage((e && e.message === 'LIMIT' ? MW_LIMIT_MSG + ' ' : '') + 'The computer skipped its turn. Your turn, ' + playerName + '!', 'err');
    }
  }

  function finishGame(reason, who) {
    if (over) return;
    over = true;
    clearSave();
    recallAll();
    let note = '';
    if (reason !== 'manual') {
      const rack1 = duo && activeP === 2 ? aiRack : rack;
      const rack2 = duo && activeP === 2 ? rack : aiRack;
      const pv = rack1.reduce((s, t) => s + t.value, 0);
      const cv = rack2.reduce((s, t) => s + t.value, 0);
      if (reason === 'stuck' || reason === 'passend' || reason === 'passloss') {
        const why = reason === 'passloss' ? who + ' passed although a word could be played. ' :
          reason === 'passend' ? 'Both players passed again. ' : 'No more words can be formed. ';
        // Tidak ada yang menghabiskan hurufnya, jadi tidak ada perpindahan poin tile
        note = why + 'Nobody used up all their tiles, so each player keeps their own points.';
      } else {
        score -= pv;
        aiScore -= cv;
        if (reason === 'you') {
          score += cv;
          note = duo ? playerName + ' finished first: +' + cv + ' from ' + p2Name + '\'s tiles.' : 'You finished first: +' + cv + ' from computer\'s tiles.';
        } else if (reason === 'cpu') {
          aiScore += pv;
          note = duo ? p2Name + ' finished first: +' + pv + ' from ' + playerName + '\'s tiles.' : 'Computer finished first: +' + pv + ' from your tiles.';
        } else {
          note = 'Leftover tiles were subtracted.';
        }
      }
    }
    setBusy(false);
    setTurn(turn);
    render();
    const won = score > aiScore, lost = score < aiScore;
    dlgEnd.classList.toggle('win', won);
    dlgEnd.classList.toggle('lose', lost);
    $('#endTrophy').textContent = won ? '🏆' : lost ? (duo ? '🏆' : '🤖') : '🤝';
    $('#endTitle').textContent = duo ? (won ? playerName + ' wins!' : lost ? p2Name + ' wins!' : 'It\'s a draw!') :
      (won ? 'You win!' : lost ? 'Computer wins' : 'It\'s a draw!');
    $('#endText').innerHTML = '<b>' + esc(playerName) + ' ' + score + '</b> &ndash; <b>' + (duo ? esc(p2Name) : 'Computer') + ' ' + aiScore + '</b>' +
      (note ? '<br>' + esc(note) : '');
    const totalTime = Math.max(1, Math.round((Date.now() - gameStartedAt) / 1000));
    dlgEnd.showModal();
    confetti.go();
    if (won || lost) SFX.win();
    if (duo) { endLbTok++; $('#endLB').innerHTML = ''; }
    else showEndLeaderboard(won && score > 0 && reason !== 'manual', totalTime, won && reason === 'manual');
  }

  const OVER_MSG = 'The game is over. Tap More to go to the main menu.';
  const dlgBag = $('#dlgBag');
  function openBag() {
    const cnt = {};
    let total = 0;
    bag.concat(aiRack).forEach((t) => {
      const k = t.blank ? '?' : t.letter;
      cnt[k] = (cnt[k] || 0) + 1;
      total++;
    });
    const grid = $('#bagGrid');
    grid.innerHTML = '';
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ?'.split('').forEach((ch) => {
      const n = cnt[ch] || 0;
      const el = document.createElement('div');
      el.className = 'bag-tile' + (n ? '' : ' zero') + (ch === '?' ? ' blank' : '');
      el.setAttribute('aria-label', (ch === '?' ? 'Blank' : ch) + ': ' + n);
      el.innerHTML = (ch === '?' ? '' : ch) + '<b>' + n + '</b>';
      grid.appendChild(el);
    });
    $('#bagNote').textContent = total + ' tiles unseen (the bag plus ' + (duo ? esc(otherName()) + '\'s' : 'the computer\'s') + ' rack). ' + bag.length + ' in the bag.';
    dlgBag.showModal();
  }
  btns.more.addEventListener('click', () => {
    if (busy) return;
    $('#btnResume').hidden = over;
    dlgMore.showModal();
  });
  [['submit', submit], ['swap', onSwap], ['hint', onHint], ['shuffle', onShuffle]].forEach(([k, fn]) => {
    btns[k].addEventListener('click', () => { if (over) { setMessage(OVER_MSG, 'ok'); return; } fn(); });
  });
  dlgEnd.addEventListener('close', () => { if (over) setMessage(OVER_MSG, 'ok'); });
  dlgEnd.addEventListener('cancel', (e) => e.preventDefault());
  $('#btnResume').addEventListener('click', () => dlgMore.close());
  btnDoSwap.addEventListener('click', doSwap);
  dlgSwap.addEventListener('close', () => { swapSel = []; });
  $('#btnBag').addEventListener('click', () => {
    dlgMore.close();
    openBag();
  });
  document.querySelectorAll('.bag-btn').forEach((b) => b.addEventListener('click', openBag));
  $('#btnMainMenu').addEventListener('click', () => {
    dlgMore.close();
    saveGame();
    showStart();
  });

  $('#blankGrid').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-l]');
    if (!b || !blankResolve) return;
    const done = blankResolve;
    blankResolve = null;
    dlgBlank.close();
    done(b.dataset.l);
  });
  dlgBlank.addEventListener('close', () => {
    if (blankResolve) {
      const done = blankResolve;
      blankResolve = null;
      done(null);
    }
  });

  $('#btnAgain').addEventListener('click', () => {
    dlgEnd.close();
    restartGame();
  });
  $('#btnEndChange').addEventListener('click', showStart);

  $('#btnResumeGame').addEventListener('click', () => {
    const d = loadSave();
    if (!d) { clearSave(); goStep(2); return; }
    resumeGame(d);
  });
  $('#btnNewGame').addEventListener('click', () => { clearSave(); goStep(2); });
  startForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = inpName.value.trim().replace(/\s+/g, ' ');
    if (!name) {
      nameErr.hidden = false;
      inpName.focus();
      return;
    }
    const dm = p2Mode === 'duo';
    const name2 = inpName2.value.trim().replace(/\s+/g, ' ');
    if (dm && !name2) { inpName2.focus(); return; }
    if (!startForm.querySelector('input[name="level"]:checked')) return;
    startGame(name, dm ? name2 : '');
  });
  inpName.addEventListener('input', () => { nameErr.hidden = true; updateStartBtn(); });
  inpName2.addEventListener('input', () => { p2Typed = inpName2.value; updateStartBtn(); });
  $('#btnP2Menu').addEventListener('click', () => p2MenuToggle(p2Menu.hidden));
  inpName2.addEventListener('click', () => { if (p2Mode === 'solo') p2MenuToggle(p2Menu.hidden); });
  p2Menu.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    p2Mode = li.dataset.v;
    p2MenuToggle(false);
    updateModeUI();
    updateStartBtn();
    if (p2Mode === 'duo' && !(window.matchMedia && matchMedia('(pointer: coarse)').matches)) inpName2.focus();
  });
  document.addEventListener('click', (e) => { if (!p2Menu.hidden && !p2Combo.contains(e.target)) p2MenuToggle(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !p2Menu.hidden) p2MenuToggle(false); });
  $('#btnReady').addEventListener('click', () => dlgHand.close());
  startForm.querySelectorAll('input[name="level"]').forEach((i) => i.addEventListener('change', () => { updateLevelHint(); updateStartBtn(); }));

  $('#btnLBStart').addEventListener('click', openLB);
  document.querySelectorAll('#dlgLB .lb-tabs button').forEach((b) => b.addEventListener('click', () => {
    lbLevel = b.dataset.lv;
    renderLB();
  }));
  dlgEnd.addEventListener('close', confetti.stop);
  dlgEnd.addEventListener('close', () => SFX.stopWin());
  $('#endTrophy').addEventListener('click', confetti.go);

  const dlgHelp = $('#dlgHelp');
  const hpPages = [...dlgHelp.querySelectorAll('.hp-page')];
  const hpDots = [...dlgHelp.querySelectorAll('.hp-dots button')];
  const hpPrev = $('#hpPrev'), hpNext = $('#hpNext');
  let hpIdx = 0;
  function hpShow(i) {
    hpIdx = Math.max(0, Math.min(hpPages.length - 1, i));
    hpPages.forEach((p, k) => p.classList.toggle('on', k === hpIdx));
    hpDots.forEach((d, k) => d.classList.toggle('on', k === hpIdx));
    hpPrev.disabled = hpIdx === 0;
    hpNext.disabled = hpIdx === hpPages.length - 1;
  }
  const btnHelp = $('#btnHelp');
  btnHelp.addEventListener('click', () => { hpShow(0); dlgHelp.showModal(); });

  const btnApi = $('#btnApi');
  const dlgApi = $('#dlgApi');
  btnApi.addEventListener('click', () => { if (!dlgApi.open) dlgApi.showModal(); });
  hpPrev.addEventListener('click', () => hpShow(hpIdx - 1));
  hpNext.addEventListener('click', () => hpShow(hpIdx + 1));
  hpDots.forEach((d) => d.addEventListener('click', () => hpShow(+d.dataset.go)));
  dlgHelp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') hpShow(hpIdx - 1);
    else if (e.key === 'ArrowRight') hpShow(hpIdx + 1);
  });
  let hpX = null;
  dlgHelp.addEventListener('touchstart', (e) => { hpX = e.touches[0].clientX; }, { passive: true });
  dlgHelp.addEventListener('touchend', (e) => {
    if (hpX === null) return;
    const dx = e.changedTouches[0].clientX - hpX;
    hpX = null;
    if (Math.abs(dx) > 50) hpShow(hpIdx + (dx < 0 ? 1 : -1));
  });
  // Pop up "?" dan "i" hanya bisa ditutup lewat tombol silang (tidak lewat klik di luar atau tombol Esc)
  [dlgHelp, dlgApi].forEach((d) => d.addEventListener('cancel', (e) => e.preventDefault()));
  hpShow(0);

  // ===== Sample play: panduan awal (muncul sekali per device, tinggal Next) =====
  const TOUR_STORE = 'scrabble-words-tour-seen';
  // true = sample play selalu muncul setiap kali game baru dimulai (mode vs Computer).
  // Ubah jadi false kalau ingin hanya muncul sekali per device.
  const TOUR_ALWAYS_SHOW = true;
  function tourSeen() { if (TOUR_ALWAYS_SHOW) return false; try { return localStorage.getItem(TOUR_STORE) === '1'; } catch (e) { return false; } }
  function markTourSeen() { try { localStorage.setItem(TOUR_STORE, '1'); } catch (e) { } }

  // Kata contoh selalu "CODE" dan rak contoh dibuat khusus (rak asli pemain disembunyikan selama sample play),
  // jadi sample play tidak membocorkan kata dari rak pemain sebenarnya.
  const TOUR_WORD = 'CODE';
  const TOUR_FAKE_RACK_7 = ['D', 'A', 'C', 'S', 'E', 'T', 'O'];
  const TOUR_FAKE_RACK_5 = ['D', 'S', 'C', 'E', 'O'];
  const tourRackLetters = () => (RACK_SIZE <= 5 ? TOUR_FAKE_RACK_5 : TOUR_FAKE_RACK_7);

  function tourFakeRack(on) {
    rackEl.querySelectorAll('.tour-fake-tile').forEach((el) => el.remove());
    rackEl.classList.toggle('tour-fake', on);
    if (!on) return;
    tourRackLetters().forEach((ch) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.className = 'rtile tour-fake-tile';
      b.setAttribute('aria-hidden', 'true');
      b.innerHTML = ch + '<span class="v">' + (VALUE[ch] || 1) + '</span>';
      rackEl.appendChild(b);
    });
  }

  const tour = { root: null, spot: null, card: null, tiles: [], pts: null, idx: 0, open: false, prevFocus: null, word: TOUR_WORD, c0: 0, src: [], pv: null, pvKey: '', pvTimer: 0, fxDone: false, fxSeq: 0, fxTimer: 0, chip: null, lift: null, bn: [] };

  function tourVisible(el) {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2 ? r : null;
  }
  function tourWordRect() {
    const r0 = CENTER, c0 = tour.c0;
    const a = cellEls[r0][c0].getBoundingClientRect();
    const b = cellEls[r0][c0 + tour.word.length - 1].getBoundingClientRect();
    return { left: a.left, top: a.top, width: b.right - a.left, height: a.height };
  }

  // Hitung skor kata contoh dengan aturan yang sama seperti game (kotak bonus di bawah tile)
  const TOUR_BONUS_NAME = { dl: 'DL (double letter)', tl: 'TL (triple letter)', dw: 'DW (double word)', tw: 'TW (triple word)', c: 'the ★ (double word)' };
  function tourScoreInfo() {
    const r0 = CENTER, c0 = tour.c0;
    const letters = tour.word.split('');
    const parts = [], bonus = [];
    let mult = 1, sum = 0, raw = 0;
    letters.forEach((ch, i) => {
      const base = VALUE[ch] || 1;
      let v = base;
      const pr = premium[r0][c0 + i];
      if (pr === 'dl') v *= 2;
      else if (pr === 'tl') v *= 3;
      else if (pr === 'dw' || pr === 'c') mult *= 2;
      else if (pr === 'tw') mult *= 3;
      if (pr && bonus.indexOf(pr) < 0) bonus.push(pr);
      parts.push(v); sum += v; raw += base;
    });
    return { letters, parts, bonus, mult, sum, raw, total: sum * mult };
  }
  function tourJoin(list) {
    return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  }

  const TOUR_STEPS = [
    {
      title: 'Welcome to Scrabble Words!',
      text: 'A quick sample play. Just tap Next.',
      target: null
    },
    {
      title: 'Your letters',
      text: 'Tap a tile, then tap a square (or drag it).',
      target: () => tourVisible(rackEl)
    },
    {
      title: 'Build a word',
      text: () => 'Spell ' + tour.word + '. The first word must cover the ★.',
      target: () => tourRowRect(),
      tiles: 'fly'
    },
    {
      title: 'Letters = points',
      text: () => {
        const i = tourScoreInfo();
        return i.letters.map((ch) => ch + ' ' + (VALUE[ch] || 1)).join(' + ') + ' = ' + i.raw + ' points.';
      },
      target: () => tourRowRect(),
      tiles: 'vals'
    },
    {
      title: 'Bonus squares',
      text: () => {
        const i = tourScoreInfo();
        if (!i.bonus.length) return 'No bonus squares here: ' + i.total + ' points.';
        return 'Lands on ' + tourJoin(i.bonus.map((k) => TOUR_BONUS_NAME[k])) +
          '. (' + i.parts.join(' + ') + ')' + (i.mult > 1 ? ' × ' + i.mult : '') + ' = ' + i.total + ' points.';
      },
      target: () => tourRowRect(),
      tiles: 'bonus'
    },
    {
      title: 'Submit your word',
      text: () => 'Tap Submit to score +' + tourScoreInfo().total + '. Use all ' + BINGO_TILES + ' tiles for +' + BINGO_BONUS + ' bonus!',
      target: () => tourVisible(btns.submit),
      tiles: 'score'
    },
    {
      title: () => duo ? 'Take turns' : 'Computer’s turn',
      text: () => duo ? 'Then Player 2 plays on this device. Most points wins!' : 'Then the computer plays. Most points wins!',
      target: () => tourVisible(cardCpu)
    },
    {
      title: 'Stuck? Use the tools',
      text: 'Swap, Hint, Shuffle, or Pass if you’re stuck.',
      target: () => tourVisible(document.querySelector('.actions-card'))
    },
    {
      title: 'You’re ready!',
      text: 'Score as high as you can. Tap ? for help anytime.',
      target: null,
      last: true
    }
  ];
  function tourRowRect() {
    const w = tourWordRect(); const p = w.height * .5;
    return { left: w.left - p, top: w.top - p, width: w.width + p * 2, height: w.height + p * 2 };
  }

  function tourBuild() {
    if (tour.root) return;
    const root = document.createElement('div');
    root.className = 'tour-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'tourTitle');
    root.innerHTML =
      '<div class="tour-spot" aria-hidden="true"></div>' +
      '<div class="tour-card">' +
      '<div class="tour-top"><span class="tour-badge">Sample play</span>' +
      '<button type="button" class="tour-skip" title="Skip sample play">Skip</button></div>' +
      '<h2 id="tourTitle" class="tour-title"></h2>' +
      '<p class="tour-text"></p>' +
      '<div class="tour-dots" aria-hidden="true"></div>' +
      '<div class="tour-nav">' +
      '<button type="button" class="btn ghost tour-back">Back</button>' +
      '<button type="button" class="btn primary tour-next">Next</button>' +
      '</div></div>';
    document.body.appendChild(root);
    tour.root = root;
    tour.spot = root.querySelector('.tour-spot');
    tour.card = root.querySelector('.tour-card');
    const dots = root.querySelector('.tour-dots');
    TOUR_STEPS.forEach(() => dots.appendChild(document.createElement('i')));
    root.querySelector('.tour-skip').addEventListener('click', () => tourEnd());
    root.querySelector('.tour-back').addEventListener('click', () => tourGo(tour.idx - 1));
    root.querySelector('.tour-next').addEventListener('click', () => {
      if (tour.idx >= TOUR_STEPS.length - 1) tourEnd(); else tourGo(tour.idx + 1);
    });
  }

  function tourClearTiles() {
    rackEl.querySelectorAll('.tour-fake-tile.used').forEach((el) => { el.style.transitionDelay = '0ms'; el.classList.remove('used'); });
    tour.tiles.forEach((t) => t.remove());
    tour.tiles = [];
    if (tour.pts) { tour.pts.remove(); tour.pts = null; }
    tourClearPreview(false);
    tourScoreReset();
    tourClearBonus();
  }

  function tourPlaceTiles(fly) {
    const r0 = CENTER, c0 = tour.c0;
    if (!tour.tiles.length) {
      tour.word.split('').forEach((ch) => {
        const t = document.createElement('div');
        t.className = 'tour-tile';
        const pr = premium[r0][c0 + tour.tiles.length];
        t.innerHTML = '<b>' + ch + '</b><i>' + (VALUE[ch] || 1) + '</i>' + (pr ? '<em class="bn-' + pr + '">' + (PREMIUM_LABEL[pr] || '') + '</em>' : '');
        document.body.appendChild(t);
        tour.tiles.push(t);
      });
    } else {
      fly = false;
    }
    const rackTiles = [...rackEl.querySelectorAll('.rtile.tour-fake-tile')];
    tour.tiles.forEach((t, i) => {
      const used = rackTiles[tour.src[i]];
      if (used) { used.style.transitionDelay = fly ? (350 + i * 330 + 250) + 'ms' : '0ms'; used.classList.add('used'); }
      const cr = cellEls[r0][c0 + i].getBoundingClientRect();
      t.style.left = cr.left + 'px';
      t.style.top = cr.top + 'px';
      t.style.width = cr.width + 'px';
      t.style.height = cr.height + 'px';
      t.style.fontSize = (cr.width * .62) + 'px';
      if (fly && t.animate) {
        const src = (rackTiles[tour.src[i]] || rackEl).getBoundingClientRect();
        const dx = (src.left + src.width / 2) - (cr.left + cr.width / 2);
        const dy = (src.top + src.height / 2) - (cr.top + cr.height / 2);
        const sc = Math.max(.4, src.width / cr.width);
        t.animate([
          { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + sc + ')', opacity: 1 },
          { transform: 'translate(' + (dx * .35) + 'px,' + (dy * .35 - 14) + 'px) scale(' + ((1 + sc) / 2) + ')', opacity: 1, offset: .55 },
          { transform: 'none', opacity: 1 }
        ], { duration: 650, delay: 350 + i * 330, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'both' });
      }
    });
  }


  // Pratinjau skor seperti game asli: begitu tile mendarat di papan, muncul outline kata + centang + poin
  function tourClearPreview(fade) {
    clearTimeout(tour.pvTimer);
    const o = tour.pv;
    tour.pv = null; tour.pvKey = '';
    if (!o) return;
    const box = o.parentElement && o.parentElement.classList.contains('tour-pv-wrap') ? o.parentElement : o;
    if (fade) { o.classList.add('out'); setTimeout(() => box.remove(), 320); } else box.remove();
  }
  function tourShowPreview(flying) {
    const bb = boardEl.getBoundingClientRect();
    const key = pvGeo() + '@' + Math.round(bb.left) + ',' + Math.round(bb.top);
    if (tour.pv && tour.pvKey === key) return;
    tourClearPreview(false);
    const build = () => {
      if (!tour.open) return;
      const cells = tour.word.split('').map((_, i) => ({ r: CENTER, c: tour.c0 + i }));
      const o = pvBuild(cells, tourScoreInfo().total, tour.word.toLowerCase());
      o.classList.add('ok');
      // pindahkan ke atas tile sample (fixed di body) supaya centang dan angka poin tidak tertutup tile
      // Di HP landscape seluruh tampilan game di-scale (--z), jadi bungkus kotak ini
      // dengan skala yang sama supaya posisi & ukurannya pas dengan papan
      const br = boardEl.getBoundingClientRect();
      const sc = boardEl.offsetWidth ? br.width / boardEl.offsetWidth : 1;
      const wrap = document.createElement('div');
      wrap.className = 'tour-pv-wrap';
      wrap.setAttribute('aria-hidden', 'true');
      wrap.style.cssText = 'position:fixed;left:' + (br.left + boardEl.clientLeft * sc) + 'px;top:' + (br.top + boardEl.clientTop * sc) +
        'px;width:0;height:0;transform:scale(' + sc + ');transform-origin:0 0;z-index:100002;pointer-events:none;';
      o.style.setProperty('--cell', cellEls[CENTER][tour.c0].offsetWidth + 'px');
      wrap.appendChild(o);
      document.body.appendChild(wrap);
      tour.pv = o; tour.pvKey = key;
    };
    if (flying) tour.pvTimer = setTimeout(build, 350 + (tour.word.length - 1) * 330 + 650 + 100);
    else build();
  }

  // Langkah Submit: poin terbang ke papan skor lalu skor bertambah (seperti saat benar-benar submit)
  function tourScoreReset() {
    tour.fxSeq++;
    clearTimeout(tour.fxTimer);
    if (tour.chip) { tour.chip.remove(); tour.chip = null; }
    if (tour.lift) { tour.lift.style.position = ''; tour.lift.style.zIndex = ''; tour.lift = null; }
  }
  function tourScoreRestore() {
    tour.fxDone = false;
    scoreEl.textContent = score;
  }
  // Skor di papan: sebelum Submit = asli, di langkah Submit = animasi, setelah Submit = tetap naik (seperti game asli)
  function tourScoreSync() {
    const subIdx = TOUR_STEPS.findIndex((x) => x.tiles === 'score');
    if (tour.idx === subIdx) return;
    tourScoreReset();
    tour.fxDone = false;
    scoreEl.textContent = tour.idx > subIdx ? score + tourScoreInfo().total : score;
  }
  function tourScoreFx(idx) {
    if (tour.fxDone) return;
    tour.fxDone = true;
    const seq = ++tour.fxSeq;
    const sb = document.querySelector('.scoreboard');
    if (sb) { sb.style.position = 'relative'; sb.style.zIndex = '100002'; tour.lift = sb; }
    const gain = tourScoreInfo().total, from = score, to = from + gain;
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    scoreEl.textContent = from;
    const alive = () => tour.open && tour.idx === idx && seq === tour.fxSeq;
    tour.fxTimer = setTimeout(() => {
      if (!alive()) return;
      if (reduce || !scoreEl.animate) { scoreEl.textContent = to; SFX.ding(gain); return; }
      const w = tourWordRect();
      const x0 = w.left + w.width / 2, y0 = w.top + w.height / 2;
      const sr = scoreEl.getBoundingClientRect();
      const x1 = sr.left + sr.width / 2, y1 = sr.top + sr.height / 2;
      const chip = document.createElement('div');
      chip.className = 'pts-fly';
      chip.style.zIndex = '100003';
      chip.textContent = '+' + gain;
      document.body.appendChild(chip);
      tour.chip = chip;
      const at = (x, y, sc) => 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%) scale(' + sc + ')';
      const a = chip.animate([
        { transform: at(x0, y0, .4), opacity: 0 },
        { transform: at(x0, y0, 1.3), opacity: 1, offset: .25 },
        { transform: at(x0, y0 - 14, 1.3), opacity: 1, offset: .45 },
        { transform: at(x1, y1, .7), opacity: .95 }
      ], { duration: 1000, easing: 'cubic-bezier(.45, 0, .3, 1)', fill: 'forwards' });
      a.onfinish = () => {
        chip.remove(); if (tour.chip === chip) tour.chip = null;
        if (!alive()) return;
        scoreEl.classList.remove('bump'); void scoreEl.offsetWidth; scoreEl.classList.add('bump');
        const t0 = performance.now(), dur = 600;
        (function step(now) {
          if (!alive()) return;
          const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
          scoreEl.textContent = Math.round(from + (to - from) * e);
          if (k < 1) requestAnimationFrame(step); else SFX.ding(gain);
        })(t0);
      };
    }, 450);
  }


  // Label bonus (★, TL, DW, ...) digambar terpisah di atas outline kata supaya tidak tertutup
  function tourClearBonus() {
    tour.bn.forEach((e) => e.remove());
    tour.bn = [];
  }
  function tourShowBonus() {
    tourClearBonus();
    tour.word.split('').forEach((ch, i) => {
      const pr = premium[CENTER][tour.c0 + i];
      if (!pr) return;
      const cr = cellEls[CENTER][tour.c0 + i].getBoundingClientRect();
      const w = document.createElement('div');
      w.className = 'tour-bnwrap';
      w.style.left = cr.left + 'px';
      w.style.top = cr.top + 'px';
      w.style.width = cr.width + 'px';
      w.style.height = cr.height + 'px';
      w.style.fontSize = (cr.width * .62) + 'px';
      w.innerHTML = '<em class="bn-' + pr + '">' + (PREMIUM_LABEL[pr] || '') + '</em>';
      document.body.appendChild(w);
      tour.bn.push(w);
    });
  }

  function tourShowPoints() {
    if (tour.pts) tour.pts.remove();
    const sum = tourScoreInfo().total;
    const w = tourWordRect();
    const el = document.createElement('div');
    el.className = 'tour-pts';
    el.textContent = '+' + sum;
    el.style.left = (w.left + w.width / 2) + 'px';
    el.style.top = (w.top - w.height * .2) + 'px';
    el.style.fontSize = (w.height * .9) + 'px';
    document.body.appendChild(el);
    tour.pts = el;
  }

  // Selama langkah Submit, tombol sementara ditampilkan sebagai "Submit" (aslinya "Pass" karena belum ada tile di papan)
  function tourSubmitLook(on) {
    const b = btns.submit;
    if (on) {
      b.classList.remove('pass');
      b.querySelector('.ico').innerHTML = ICON_SUBMIT;
      b.querySelector('.lbl').textContent = 'Submit';
      tour.submitFaked = true;
    } else if (tour.submitFaked) {
      tour.submitFaked = false;
      submitMode = null;
      updateSubmitBtn();
    }
  }

  function tourLayout(fly) {
    if (!tour.open) return;
    const step = TOUR_STEPS[tour.idx];
    const vw = window.innerWidth, vh = window.innerHeight;

    if (step.tiles) {
      const flying = fly && step.tiles === 'fly' && !tour.tiles.length;
      tourPlaceTiles(fly && step.tiles === 'fly');
      tour.tiles.forEach((t) => {
        t.classList.toggle('locked', step.tiles === 'score');
        t.classList.toggle('vals', step.tiles === 'vals');
        t.classList.toggle('bonus', step.tiles === 'bonus');
      });
      if (tour.pts) { tour.pts.remove(); tour.pts = null; }
      if (step.tiles === 'bonus') tourShowBonus(); else tourClearBonus();
      if (step.tiles === 'score') { tourClearPreview(true); tourScoreFx(tour.idx); }
      else tourShowPreview(flying);
    } else {
      tourClearTiles();
    }
    tourScoreSync();

    tourSubmitLook(step.tiles === 'score');
    const r = step.target ? step.target() : null;
    const spot = tour.spot, card = tour.card;
    const pad = 6;
    if (r) {
      spot.style.left = (r.left - pad) + 'px';
      spot.style.top = (r.top - pad) + 'px';
      spot.style.width = (r.width + pad * 2) + 'px';
      spot.style.height = (r.height + pad * 2) + 'px';
      spot.classList.remove('none');
    } else {
      spot.style.left = (vw / 2) + 'px';
      spot.style.top = (vh / 2) + 'px';
      spot.style.width = '0px';
      spot.style.height = '0px';
      spot.classList.add('none');
    }

    const cw = card.offsetWidth, ch = card.offsetHeight, m = 10;
    let x, y;
    if (!r) {
      x = (vw - cw) / 2;
      y = (vh - ch) / 2;
    } else {
      const below = vh - (r.top + r.height + pad) - m;
      const above = r.top - pad - m;
      x = r.left + r.width / 2 - cw / 2;
      if (below >= ch + 8) y = r.top + r.height + pad + 12;
      else if (above >= ch + 8) y = r.top - pad - 12 - ch;
      else if (vw - (r.left + r.width) - m >= cw + 8) { x = r.left + r.width + pad + 12; y = r.top + r.height / 2 - ch / 2; }
      else if (r.left - m >= cw + 8) { x = r.left - pad - 12 - cw; y = r.top + r.height / 2 - ch / 2; }
      else y = below > above ? vh - ch - m : m;
    }
    x = Math.max(m, Math.min(vw - cw - m, x));
    y = Math.max(m, Math.min(vh - ch - m, y));
    card.style.left = x + 'px';
    card.style.top = y + 'px';
  }

  function tourGo(i, first) {
    const prev = tour.idx;
    tour.idx = Math.max(0, Math.min(TOUR_STEPS.length - 1, i));
    const step = TOUR_STEPS[tour.idx];
    const root = tour.root;
    root.querySelector('.tour-title').textContent = typeof step.title === 'function' ? step.title() : step.title;
    root.querySelector('.tour-text').textContent = typeof step.text === 'function' ? step.text() : step.text;
    root.querySelectorAll('.tour-dots i').forEach((d, k) => d.classList.toggle('on', k === tour.idx));
    const back = root.querySelector('.tour-back'), next = root.querySelector('.tour-next');
    back.hidden = tour.idx === 0;
    next.textContent = step.last ? 'Start playing' : (tour.idx === 0 ? 'Start sample play' : 'Next');
    root.querySelector('.tour-skip').hidden = !!step.last;
    tourLayout(!first && prev < tour.idx);
    next.focus({ preventScroll: true });
  }

  function tourOnKey(e) {
    if (!tour.open) return;
    if (e.key === 'Escape') { e.preventDefault(); tourEnd(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (tour.idx < TOUR_STEPS.length - 1) tourGo(tour.idx + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (tour.idx > 0) tourGo(tour.idx - 1); }
  }
  function tourOnResize() { if (tour.open) setTimeout(() => tourLayout(false), 120); }

  function startTour() {
    if (tour.open) return;
    tourBuild();
    zoomOut();
    tourFakeRack(true);
    tour.word = TOUR_WORD;
    tour.c0 = CENTER - Math.floor((TOUR_WORD.length - 1) / 2);
    tour.src = TOUR_WORD.split('').map((ch) => tourRackLetters().indexOf(ch));
    tour.open = true;
    tour.idx = 0;
    tour.prevFocus = document.activeElement;
    tour.root.hidden = false;
    document.addEventListener('keydown', tourOnKey, true);
    window.addEventListener('resize', tourOnResize);
    window.addEventListener('orientationchange', tourOnResize);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (tour.open) tourGo(0, true); }));
  }

  function tourEnd() {
    if (!tour.open) return;
    const cardRect = tour.card && tour.root && !tour.root.hidden ? tour.card.getBoundingClientRect() : null;
    tour.open = false;
    markTourSeen();
    tourClearTiles();
    tourScoreRestore();
    tourFakeRack(false);
    tourSubmitLook(false);
    document.removeEventListener('keydown', tourOnKey, true);
    window.removeEventListener('resize', tourOnResize);
    window.removeEventListener('orientationchange', tourOnResize);
    tour.root.hidden = true;
    try { if (tour.prevFocus && tour.prevFocus.focus) tour.prevFocus.focus({ preventScroll: true }); } catch (e) { }
    tourFlyToHelp(cardRect);
  }

  // Akhir sample play: kartu mengecil terbang ke tombol "?" lalu tombol berdenyut + petunjuk singkat
  function tourFlyToHelp(from) {
    const bh = $('#btnHelp');
    if (!bh) return;
    const to = bh.getBoundingClientRect();
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ping = () => {
      bh.classList.remove('hp-ping');
      void bh.offsetWidth;
      bh.classList.add('hp-ping');
      bh.addEventListener('animationend', () => bh.classList.remove('hp-ping'), { once: true });
    };
    if (reduce || !from || to.width < 2 || !document.body.animate) { ping(); return; }
    const g = document.createElement('div');
    g.className = 'tour-ghost';
    g.innerHTML = '<span class="tour-badge">Sample play</span>';
    g.style.left = from.left + 'px';
    g.style.top = from.top + 'px';
    g.style.width = from.width + 'px';
    g.style.height = from.height + 'px';
    document.body.appendChild(g);
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const sc = Math.max(.08, Math.min(to.width / from.width, to.height / from.height));
    const a = g.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: 'translate(' + (dx * .12) + 'px,' + (dy * .12 - 18) + 'px) scale(.92)', opacity: 1, offset: .25 },
      { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + sc + ')', opacity: .25 }
    ], { duration: 850, easing: 'cubic-bezier(.5, 0, .25, 1)', fill: 'forwards' });
    a.onfinish = () => { g.remove(); ping(); };
  }

  (function syncRackFont() {
    const root = document.documentElement;
    const rk = document.getElementById('rack');
    if (!rk) return;
    let raf = 0, last = 0;
    function apply() {
      raf = 0;
      const t = rk.querySelector('.rtile');
      const w = t ? t.offsetWidth : 0;
      if (!w || Math.abs(w - last) < 0.5) return;
      last = w;
      root.style.setProperty('--rtile-fs', (w * 0.62).toFixed(1) + 'px');
    }
    const sched = () => { if (!raf) raf = requestAnimationFrame(apply); };
    if (window.ResizeObserver) new ResizeObserver(sched).observe(rk);
    if (window.MutationObserver) new MutationObserver(sched).observe(rk, { childList: true });
    window.addEventListener('resize', sched);
    window.addEventListener('orientationchange', () => setTimeout(sched, 250));
    sched();
  })();

  applyLevelConfig();
  buildBlankGrid();
  showStart();
})();

// ===== WORD LIST (ideas for the computer and Hint only) =====
function loadThemeWords() {
window.THEME_NAME = "";

// General English vocabulary (no special theme). Common words, 2-15 letters.
// Candidate words for the computer and Hint only; Merriam-Webster decides whether a word is valid.
// To use a themed list again, set THEME_NAME and replace the words below.
window.THEME_TECH_RANK = false;

window.THEME_WORDS = `
abandoned abilities ability able aboriginal about above abroad abs absence absent absolute
absolutely absorption abstract abstracts abuse academic academics academy accent accept acceptable
acceptance accepted accepting accepts access accessed accessibility accessible accessing accessories
accessory accident accidents accommodate accommodation accommodations accompanied accompanying
accomplish accomplished accordance according accordingly account accountability accounting accounts
accreditation accredited accuracy accurate accurately accused ace acer achieve achieved achievement
achievements achieving acid acids acknowledge acknowledged acne acoustic acquire acquired
acquisition acquisitions acre acres acrobat across acrylic act acting action actions activated
activation active actively activists activities activity actor actors actress acts actual actually
acute adaptation adapted adapter adapters adaptive adaptor add added addiction adding addition
additional additionally additions address addressed addresses addressing adds adequate adjacent
adjust adjustable adjusted adjustment adjustments admin administered administration administrative
administrator administrators admission admissions admit admitted adobe adolescent adopt adopted
adoption ads advance advanced advancement advances advantage advantages adventure adventures adverse
advert advertise advertisement advertisements advertiser advertisers advertising advice advise
advised advisor advisors advisory advocacy advocate adware aerial aerospace affair affairs affect
affected affecting affects affiliate affiliated affiliates affiliation afford affordable afraid
after afternoon afterwards again against age aged agencies agency agenda agent agents ages aggregate
aggressive aging ago agree agreed agreement agreements agrees agricultural agriculture ahead aid
aids aim aimed aims air aircraft airfare airline airlines airplane airport airports aka ala alan
alarm alaska albert album albums alcohol alert alerts alexander algebra algorithm algorithms alias
alien align alignment alike alive all alleged allergy alliance allied allocated allocation allow
allowance allowed allowing allows alloy almost alone along alpha alphabetical alpine already also
alt alter altered alternate alternative alternatively alternatives although alto aluminium aluminum
alumni always am amateur amazing amazon ambassador amber ambient amend amended amendment amendments
amenities amino among amongst amount amounts amp amplifier an ana analog analysis analyst analysts
analytical analyze analyzed analyzes anatomy anchor ancient and angel angels anger angle angola
angry animal animals animated animation anime ann anna annex anniversary annotated annotation
announce announced announcement announcements announces annoying annual annually anonymous another
answer answered answering answers ant antenna anthropology anti antibodies antibody anticipated
antique antiques antivirus anxiety any anybody anymore anyone anything anytime anyway anywhere
apache apart apartment apartments apollo app apparatus apparel apparent apparently appeal appeals
appear appearance appeared appearing appears appendix apple appliance appliances applicable
applicant applicants application applications applied applies apply applying appointed appointment
appointments appraisal appreciate appreciated appreciation approach approaches appropriate
appropriations approval approve approved approximate approximately apps apt aqua aquarium aquatic
arabic arbitrary arbitration arbor arc arcade arch architect architects architectural architecture
archive archived archives arctic are area areas arena argue argued argument arguments arise arising
arm armed armor arms army around arrange arranged arrangement arrangements array arrest arrested
arrival arrivals arrive arrived arrives arrow art arthritis article articles artificial artist
artistic artists arts artwork as asbestos ash aside ask asked asking asks aspect aspects assault
assembled assembly assess assessed assessing assessment assessments asset assets assign assigned
assignment assignments assist assistance assistant assisted assists associate associated associates
association associations assume assumed assumes assuming assumption assumptions assurance assure
assured asthma astrology astronomy asylum at ate athletes athletic athletics atlas atmosphere
atmospheric atom atomic attach attached attachment attachments attack attacked attacks attempt
attempted attempting attempts attend attendance attended attending attention attitude attitudes
attorney attorneys attract attraction attractions attractive attribute attributes auburn auction
auctions audience audio audit auditor august aurora authentic authentication author authorities
authority authorization authorized authors auto automated automatic automatically automation
automobile automobiles automotive autos autumn availability available avatar ave avenue average
aviation avoid avoiding award awarded awards aware awareness away awesome awful axis aye babe babes
babies baby bachelor back backed background backgrounds backing backup bacon bacteria bacterial bad
badge badly bag bags bailey baker baking balance balanced bald ball ballet balloon ballot ban banana
band bands bandwidth bang bangkok bank banking bankruptcy banks banned banner banners baptist bar
barbie bare barely bargain bargains barn barrel barrier barriers barry bars base baseball based
baseline basement bases basic basically basics basin basis basket basketball baskets bass bat batch
bath bathroom bathrooms baths batman batteries battery battle battlefield bay be beach beaches beads
beam bean beans bear bearing bears beast beat beats beautiful beautifully beauty beaver became
because become becomes becoming bed bedding bedroom bedrooms beds bee beef been beer before began
begin beginner beginners beginning begins begun behalf behavior behavioral behind being beings
belief beliefs believe believed believes bell belle belly belong belongs below belt belts ben bench
benchmark bend beneath beneficial benefit benefits benjamin bent berlin berry beside besides best
bestsellers bet beta beth better betty between beverage beverages beyond bias bible biblical
bibliographic bibliography bicycle bid bidder bidding bids big bigger biggest bike bikes bill
billing billion bills billy bin binary bind binding bingo bio biodiversity biographies biography
biological biology bios biotechnology bird birds birth birthday bishop bit bite bits bizarre black
blackberry blackjack blacks blade blades blah blame blank blanket blast bleeding blend bless blessed
blind blink block blocked blocking blocks blogger bloggers blogging blond blonde blood bloom blow
blowing blue blues board boards boat boating boats bob bobby bodies body bold bolivia bolt bon bond
bonds bone bones bonus book booking bookings bookmark bookmarks books bookstore bool boom boost boot
booth boots booty border borders bored boring born borough boss boston both bother bottle bottles
bottom bought boulder boulevard bound boundaries boundary bouquet boutique bow bowl bowling box
boxed boxes boxing boy boys bra bracelet bracelets bracket brad brain brake brakes branch branches
brand brands bras brass brave brazil breach bread break breakdown breakfast breaking breaks breath
breathing breed breeding breeds brick bridal bride bridge bridges brief briefing briefly briefs
bright brilliant bring bringing brings bristol broad broadband broadcast broadcasting broader
broadway brochure brochures broke broken broker brokers bronze brook brooks brother brothers brought
brown browse browser browsers browsing brunette brush brussels brutal bubble buck bucks buddy budget
budgets buffalo buffer bug bugs build builder builders building buildings builds built bulk bull
bullet bulletin bumper bunch bundle bunny burden bureau buried burke burn burner burning burns burst
burton bus buses bush business businesses busy but butler butter butterfly button buttons butts buy
buyer buyers buying buys buzz by bye byte bytes cab cabin cabinet cabinets cable cables cache cached
cad cafe cage cake cakes calcium calculate calculated calculation calculations calculator
calculators calendar calendars calibration call called calling calls calm camcorder camcorders came
camel camera cameras camp campaign campaigns camping camps campus can canada canal cancel
cancellation cancelled cancer candidate candidates candle candles candy cannon canon cant canvas
canyon cap capabilities capability capable capacity cape capital capitol caps captain capture
captured car carb carbon card cardiac cardiovascular cards care career careers careful carefully
cargo caring carl carmen carnival carol carpet carried carrier carriers carries carry carrying cars
cart carter cartoon cartoons cartridge cartridges casa case cases cash cashiers cassette cast
casting castle casual cat catalog catalogs catalogue catalyst catch categories category catering
cathedral catholic cats cattle caught cause caused causes causing caution cave cayman cedar ceiling
celebrate celebration celebrities celebrity celebs cell cells cellular cement cemetery census cent
center centered centers central centre centres cents centuries century ceramic ceremony certain
certainly certificate certificates certification certified chad chain chains chair chairman chairs
challenge challenged challenges challenging chamber chambers champagne champion champions
championship championships chance chancellor chances change changed changes changing channel
channels chaos chapel chapter chapters char character characteristic characteristics characterized
characters charge charged charger chargers charges charging charitable charity charleston charlie
charlotte charm charming charms chart charter charts chase chassis chat cheap cheaper cheapest cheat
cheats check checked checking checklist checkout checks cheers cheese chef chemical chemicals
chemistry cheque cherry chess chest chevy chi chicken chief child childhood children chile china
chinese chip chips chocolate choice choices choir cholesterol choose choosing chorus chose chosen
christian christians chrome chronic chronicle chronicles chubby chuck church churches ciao cigarette
cigarettes cinema cingular circle circles circuit circuits circular circulation circumstances circus
cisco citation citations cite cited cities citizen citizens citizenship city civic civil civilian
civilization claim claimed claims clan clarity class classes classic classical classics
classification classified classroom clause clay clean cleaner cleaners cleaning cleanup clear
clearance cleared clearing clearly clerk click clicking clicks client clients cliff climate climb
climbing clinic clinical clinics clip clips clock clocks clone close closed closely closer closes
closest closing closure cloth clothes clothing cloud clouds cloudy club clubs cluster clusters coach
coaches coaching coal coalition coast coastal coat coated coating cocktail cod code codes coding
coffee cognitive cohen coin coins col cold cole colin collaboration collaborative collapse collar
colleague colleagues collect collectables collected collectible collectibles collecting collection
collections collective collector collectors college colleges collins cologne colon colonial colony
color colorado colored colors column columnists columns combat combination combinations combine
combined combines combining combo come comedy comes comfort comfortable comic comics coming comm
command commander commands comment commentary commented comments commerce commercial commission
commissioner commissioners commissions commit commitment commitments committed committee committees
commodities commodity common commonly commons commonwealth communicate communication communications
communist communities community comp compact companies companion company comparable comparative
compare compared comparing comparison comparisons compatibility compatible compensation compete
competent competing competition competitions competitive competitors compilation compile compiled
compiler complaint complaints complement complete completed completely completing completion complex
complexity compliance compliant complicated complications complimentary comply component components
composed composer composite composition compound compounds comprehensive compressed compression
compromise computation computational compute computed computer computers computing con concentrate
concentration concentrations concept concepts conceptual concern concerned concerning concerns
concert concerts conclude concluded conclusion conclusions concord concrete condition conditional
conditioning conditions condo condos conduct conducted conducting conf conference conferences
conferencing confidence confident confidential confidentiality configuration configurations
configure configured configuring confirm confirmation confirmed conflict conflicts confused
confusion congo congratulations congress congressional conjunction connect connected connecting
connection connections connectivity connector connectors cons conscious consciousness consecutive
consensus consent consequence consequences consequently conservation conservative consider
considerable consideration considerations considered considering considers consist consistency
consistent consistently consisting consists console consoles consolidated consolidation consortium
conspiracy constant constantly constitute constitutes constitution constitutional constraint
constraints construct constructed construction consult consultancy consultant consultants
consultation consulting consumer consumers consumption contact contacted contacting contacts contain
contained container containers containing contains contamination contemporary content contents
contest contests context continent continental continually continue continued continues continuing
continuity continuous continuously contract contracting contractor contractors contracts contrary
contrast contribute contributed contributing contribution contributions contributor contributors
control controlled controller controllers controlling controls controversial controversy convenience
convenient convention conventional conventions convergence conversation conversations conversion
convert converted converter convertible convicted conviction convinced cook cookbook cooked cookie
cookies cooking cool cooler cooling cooper cooperation cooperative coordinate coordinated
coordinates coordination coordinator cop cope copied copies copper copy copying copyright
copyrighted copyrights coral cord cordless core cork corn corner corners corporate corporation
corporations corps corpus correct corrected correction corrections correctly correlation
correspondence corresponding corruption cos cosmetic cosmetics cost costa costs costume costumes
cottage cottages cotton could council councils counsel counseling count counted counter counters
counties counting countries country counts county couple coupled couples coupon coupons courage
courier course courses court courtesy courts cove cover coverage covered covering covers cow cowboy
crack cradle craft crafts craig craps crash crazy cream create created creates creating creation
creations creative creativity creator creature creatures credit credits creek crest crew cricket
crime crimes criminal crisis criteria criterion critical criticism critics crop crops cross crossing
crossword crowd crown crucial crude cruise cruises cry crystal cube cubic cuisine cult cultural
culture cultures cumulative cup cups cure curious currencies currency current currently curriculum
cursor curve curves custody custom customer customers customize customized customs cut cute cuts
cutting cyber cycle cycles cycling cylinder cyprus dad daddy daily dairy daisy dale dam damage
damaged damages dame dan dance dancing danger dangerous danish danny dans dare dark darkness das
dash data database databases date dated dates dating daughter daughters dawn day days dead deadline
deadly deaf deal dealer dealers dealing deals dealt dean dear death deaths debate debt debug debut
decade decades decent decide decided decimal decision decisions deck declaration declare declared
decline declined decor decorating decorative decrease decreased dedicated dee deemed deep deeper
deeply deer def default defeat defects defence defend defendant defense defensive deferred deficit
define defined defines defining definitely definition definitions degree degrees del delay delayed
delays delegation delete deleted delicious delight deliver delivered delivering delivers delivery
dell delta deluxe demand demanding demands demo democracy democrat democratic democrats demographic
demonstrate demonstrated demonstrates demonstration den denial denied dense density dental dentists
deny department departmental departments departure depend dependence dependent depending depends
deployment deposit deposits depot depression depth deputy derby derived descending describe
described describes describing description descriptions desert deserve design designated designation
designed designer designers designing designs desirable desire desired desk desktop desktops
desperate despite destination destinations destiny destroy destroyed destruction detail detailed
details detect detected detection detective detector determination determine determined determines
determining dev devel develop developed developer developers developing development developmental
developments develops deviant deviation device devices devil devon devoted diabetes diagnosis
diagnostic diagram dial dialog dialogue diameter diamond diamonds diane diary dice dictionaries
dictionary did die died dies diesel diet dietary diff differ difference differences different
differential differently difficult difficulties difficulty diffs dig digest digit digital dim
dimension dimensional dimensions dining dinner dip diploma direct directed direction directions
directive directly director directories directors directory dirt dirty dis disabilities disability
disable disabled disagree disappointed disaster disc discharge disciplinary discipline disciplines
disclaimer disclaimers disclose disclosure disco discount discounted discounts discover discovered
discovery discrete discretion discrimination discs discuss discussed discusses discussing discussion
discussions disease diseases dish dishes disk disks disorder disorders dispatch dispatched display
displayed displaying displays disposal disposition dispute disputes distance distances distant
distinct distinction distinguished distribute distributed distribution distributions distributor
distributors district districts disturbed div dive diverse diversity divide divided dividend divine
diving division divisions divorce do doc dock docs doctor doctors doctrine document documentary
documentation documented documents dod dodge doe does dog dogs doing doll dollar dollars dolls dom
domain domains dome domestic dominant don donate donated donation donations done donna donor donors
doom door doors dos dosage dose dot double doubt dover dow down download downloadable downloaded
downloading downloads downtown dozen dozens draft drag dragon drain drainage drama dramatic
dramatically draw drawing drawings drawn draws dream dreams dress dressed dresses dressing drew
dried drill drilling drink drinking drinks drive driven driver drivers drives driving drop dropped
drops drove drum drums drunk dry dryer dual duck dude due dui duke dumb dump duo duplicate durable
duration during dust dutch duties duty dying dynamic dynamics each eagle eagles ear earl earlier
earliest early earn earned earning earnings earrings ears earth earthquake ease easier easily east
easter eastern easy eat eating eau ebony ebook ebooks echo eclipse eco ecological ecology ecommerce
economic economics economies economy edge edges edit edited editing edition editions editor
editorial editorials editors eds educated education educational educators effect effective
effectively effectiveness effects efficiency efficient efficiently effort efforts egg eggs egyptian
eight either elder elderly elect elected election elections electoral electric electrical
electricity electro electron electronic electronics elegant element elementary elements elephant
elevation eleven eligibility eligible eliminate elimination elite else elsewhere emacs email emails
embassy embedded emerald emergency emerging emirates emission emissions emma emotional emotions
emperor emphasis empire empirical employ employed employee employees employer employers employment
empty enable enabled enables enabling enclosed enclosure encoding encounter encountered encourage
encouraged encourages encouraging encryption encyclopedia end endangered ended ending endless
endorsed endorsement ends enemies enemy energy enforcement eng engage engaged engagement engaging
engine engineer engineering engineers engines english enhance enhanced enhancement enhancements
enhancing enjoy enjoyed enjoying enlarge enlargement enormous enough enquiries enquiry enrolled
enrollment ensemble ensure ensures ensuring enter entered entering enterprise enterprises enters
entertaining entertainment entire entirely entities entitled entity entrance entrepreneur
entrepreneurs entries entry envelope environment environmental environments enzyme epic episode
episodes equal equality equally equation equations equilibrium equipment equipped equity equivalent
era eric error errors escape especially essay essays essence essential essentially essentials est
establish established establishing establishment estate estates estimate estimated estimates
estimation eternal ethical ethics ethnic euro euros evaluate evaluated evaluating evaluation
evaluations evanescence eve even evening event events eventually ever every everybody everyday
everyone everything everywhere evidence evident evil evolution exact exactly exam examination
examinations examine examined examines examining example examples exams exceed excel excellence
excellent except exception exceptional exceptions excerpt excess excessive exchange exchanges
excited excitement exciting exclude excluded excluding exclusion exclusive exclusively excuse exec
execute executed execution executive executives exempt exemption exercise exercises exhaust exhibit
exhibition exhibitions exhibits exist existed existence existing exists exit exotic expand expanded
expanding expansion expect expectations expected expects expenditure expenditures expense expenses
expensive experience experienced experiences experiencing experiment experimental experiments expert
expertise experts expiration expired expires explain explained explaining explains explanation
explicit explicitly exploration explore explorer exploring explosion expo export exports exposed
exposure express expressed expression expressions extend extended extending extends extension
extensions extensive extent exterior external extra extract extraction extraordinary extras extreme
extremely eye eyed eyes fabric fabrics fabulous face faced faces facial facilitate facilities
facility facing fact factor factors factory facts faculty fail failed failing fails failure failures
fair fairly fairy faith fake fall fallen falling falls false fame familiar families family famous
fan fancy fans fantastic fantasy far fare fares farm farmer farmers farming farms fascinating
fashion fast faster fastest fat fatal fate father fathers fatty fault favor favorite favorites
favors fax fear fears feat feature featured features featuring fed federal federation fee feed
feedback feeding feeds feel feeling feelings feels fees feet fell fellow fellowship felt female
females fence ferry festival festivals fever few fewer fiber fibre fiction field fields fifteen
fifth fifty fig fight fighter fighters fighting figure figured figures file filed filename files
filing fill filled filling film films filter filtering filters fin final finally finals finance
finances financial financing find finder finding findings finds fine finest finger fingers finish
finished finishing finite fire fired fireplace fires firewall firm firms firmware first fiscal fish
fisher fisheries fishing fist fit fitness fits fitted fitting five fix fixed fixes fixtures flag
flags flame flash flashers flashing flat flavor fleece fleet flesh flex flexibility flexible flight
flights flip float floating flood floor flooring floors floppy floral florence florist florists
flour flow flower flowers flows flu fluid flush flux fly flyer flying foam focal focus focused
focuses focusing fog fold folder folders folding folk folks follow followed following follows font
fonts food foods fool foot footage football footwear for forbidden force forced forces ford forecast
forecasts foreign forest forestry forests forever forge forget forgot forgotten fork form formal
format formation formats formatting formed former formerly forming forms formula fort forth fortune
forty forum forums forward forwarding fossil foster fought foul found foundation foundations founded
founder fountain four fourth fox fraction fragrance fragrances frame framed frames framework framing
franchise frank frankfurt franklin fraud free freedom freelance freely freeware freeze freight
french frequencies frequency frequent frequently fresh fridge friend friendly friends friendship
frog from front frontier frontpage frost frozen fruit fruits fuel fuji full fully fun function
functional functionality functioning functions fund fundamental fundamentals funded funding
fundraising funds funeral funk funky funny fur furnished furnishings furniture further furthermore
fusion future futures fuzzy gadgets gage gain gained gains galaxy gale galleries gallery game games
gaming gamma gang gap gaps garage garbage garden gardening gardens garlic gas gasoline gate gates
gateway gather gathered gathering gauge gave gazette gear geek gel gem gen gender gene genealogy
general generally generate generated generates generating generation generations generator
generators generic generous genes genesis genetic genetics geneva genius genome genre genres gentle
gentleman gently genuine geo geographic geographical geography geological geology geometry german
get gets getting ghost giant giants gibson gift gifts gig gilbert girl girlfriend girls gis give
given gives giving glad glance glass glasses glen global globe glory glossary gloves glow glucose
gnome gnu go goal goals goat gods goes going gold golden golf gone gonna good goods google gore
gorgeous gospel gossip got gothic gotta gotten gourmet governance governing government governmental
governments governor grab grace grad grade grades gradually graduate graduated graduates graduation
graham grain grammar grams grand grande granny grant granted grants graph graphic graphical graphics
graphs grass grateful gratis grave gravity gray great greater greatest greatly greece greek green
greenhouse greeting greetings grew grey grid griffin grill grip grocery groove gross ground grounds
groundwater group groups grove grow growing grown grows growth guarantee guaranteed guarantees guard
guardian guards guess guest guestbook guests guidance guide guided guidelines guides guild guilty
guinea guitar guitars gulf guru guy guys gym habitat habits hack hacker had hair hairy half hall
halo ham hamburg hammer hand handbags handbook handed handheld handhelds handle handled handles
handling handmade hands handy hang hanging happen happened happening happens happiness happy
harassment harbor hard hardcover harder hardly hardware hardwood harm harmful harmony harper harry
hart harvest has hash hat hate hats have haven having hawk hay hazard hazardous hazards he head
headed header headers heading headline headlines headphones headquarters heads headset healing
health healthcare healthy hear heard hearing hearings heart hearts heat heated heater heath heather
heating heaven heavily heavy heel height heights held helicopter hello helmet help helped helpful
helping helps hence henry hepatitis her herald herb herbal herbs here hereby herein heritage hero
heroes herself hey hi hidden hide hierarchy high higher highest highland highlight highlighted
highlights highly highs highway highways hiking hill hills him himself hint hints hip hire hired
hiring his hist historic historical history hit hits hitting hobbies hobby hockey hold holder
holders holding holdings holds hole holes holiday holidays holland hollow holly holocaust holy home
homeland homeless homepage homes hometown homework hon honda honest honey hong honor honors hood
hook hop hope hoped hopefully hopes hoping horizon horizontal hormone horn horrible horror horse
horses hose hospital hospitality hospitals host hosted hostel hostels hosting hosts hot hotel hotels
hottest hour hourly hours house household households houses housewares housewives housing how
however hub huge hull human humanitarian humanities humanity humans humidity humor hundred hundreds
hung hunger hungry hunt hunter hunting hurricane hurt husband hybrid hydraulic hydrocodone hydrogen
hygiene hypothesis hypothetical ice icon icons ide idea ideal ideas identical identification
identified identifier identifies identify identifying identity idle idol ids if ignore ignored ill
illegal illness illustrated illustration illustrations image images imagination imagine imaging
immediate immediately immigrants immigration immune immunology impact impacts impaired imperial
implement implementation implemented implementing implications implied implies import importance
important importantly imported imports impose imposed impossible impressed impression impressive
improve improved improvement improvements improving in inappropriate inbox incentive incentives inch
inches incidence incident incidents include included includes including inclusion inclusive income
incoming incomplete incorporate incorporated incorrect increase increased increases increasing
increasingly incredible incurred indeed independence independent independently index indexed indexes
india indicate indicated indicates indicating indication indicator indicators indices indie
indigenous indirect individual individually individuals indoor induced induction industrial
industries industry inexpensive infant infants infected infection infections infectious infinite
inflation influence influenced influences inform informal information informational informative
informed infrared infrastructure infringement ing ingredients inherited initial initially initiated
initiative initiatives injection injured injuries injury ink inkjet inn inner innocent innovation
innovations innovative inns input inputs inquire inquiries inquiry ins insects insert inserted
insertion inside insider insight insights inspection inspections inspector inspiration inspired
install installation installations installed installing instance instances instant instantly instead
institute institutes institution institutional institutions instruction instructional instructions
instructor instructors instrument instrumental instrumentation instruments insulation insulin
insurance insured intake integer integral integrate integrated integrating integration integrity
intel intellectual intelligence intelligent intend intended intense intensity intensive intent
intention inter interact interaction interactions interactive interest interested interesting
interests interface interfaces interference interim interior intermediate internal international
internationally internet internship interpretation interpreted interracial intersection interstate
interval intervals intervention interventions interview interviews intimate into intranet intro
introduce introduced introduces introducing introduction introductory invalid invasion invention
inventory invest investigate investigated investigation investigations investigator investigators
investing investment investments investor investors invisible invitation invitations invite invited
invoice involve involved involvement involves involving ion iron irrigation is island islands isle
iso isolated isolation issue issued issues it italic item items its itself ivory jack jacket jackets
jade jaguar jail jake jam james jane japan jar java jay jazz jean jeans jeep jeff jenny jerry jersey
jesse jesus jet jets jewel jewellery jewelry jews jill jimmy job jobs joe john johnny johns johnson
join joined joining joins joint joke jokes jones jordan joseph josh journal journalism journalist
journalists journals journey joy judge judges judgment judicial judy juice jump jumping jun junction
jungle junior junk jurisdiction jury just justice justify juvenile kai karaoke karma kay keen keep
keeping keeps kelly ken keno kent kept kernel kerry key keyboard keyboards keys keyword keywords
kick kid kidney kids kilometers kinase kind kinda kinds king kingdom kings kirk kiss kissing kit
kitchen kits kitty knee knew knife knight knights knit knitting knives knock know knowing knowledge
known knows kyle lab label labeled labels labor laboratories laboratory labs lace lack ladder laden
ladies lady laid lake lakes lamb lambda lamp lamps lance land landing lands landscape landscapes
lane lanes lang language languages lap laptop laptops large largely larger largest las laser last
lasting lat late lately later latest latex latina latinas latino latitude latter laugh laughing
launch launched launches laundry laura law lawn laws lawsuit lawyer lawyers lay layer layers layout
lazy lead leader leaders leadership leading leads leaf league lean learn learned learners learning
lease leasing least leather leave leaves leaving lecture lectures led lee left leg legacy legal
legally legend legendary legends legislation legislative legislature legitimate legs leisure lemon
lender lenders lending length lens lenses leone les less lesser lesson lessons let lets letter
letters letting leu level levels levy lewis liabilities liability liable lib liberal liberty
librarian libraries library libs licence license licensed licenses licensing licking lid lie lies
life lifestyle lifetime lift light lighter lighting lightning lights lightweight like liked
likelihood likely likes likewise lime limit limitation limitations limited limiting limits
limousines line linear lined lines link linked linking links linux lion lions lip lips liquid list
listed listen listening listing listings lists lit lite literacy literally literary literature
litigation little live lived liver lives livestock living load loaded loading loads loan loans lobby
local locale locally locate located location locations locator lock locked locking locks lodge
lodging log logan logged logging logic logical logistics logo logos logs lone lonely long longer
longest longitude look looked looking looks lookup loop loops loose lord los lose losing loss losses
lost lot lots lotus lou loud louis lounge love loved lovely lover lovers loves loving low lower
lowest lows luck lucky luggage luke lunch lung luxury lying lyric lyrics mac machine machinery
machines macintosh macro mad made madison madness madonna mae mag magazine magazines magic magical
magnet magnetic magnificent magnitude maiden mail mailed mailing mailman mails main mainland mainly
mainstream maintain maintained maintaining maintains maintenance major majority make maker makers
makes makeup making male males mali mall malpractice mambo man manage managed management manager
managers managing manchester mandate mandatory manga manhattan manner manor manual manually manuals
manufacture manufactured manufacturer manufacturers manufacturing many map maple mapping maps mar
marathon marble marc march margin maria marina marine maritime mark marked marker markers market
marketing marketplace markets marking marks marriage married mars marsh marshall mart martial martin
marvel mary mas mask mason mass massage massive master masters mat match matched matches matching
mate material materials maternity math mathematical mathematics mating matrix mats matt matter
matters mattress mature max maximize maximum may maybe mayor me meal meals mean meaning meaningful
means meant meanwhile measure measured measurement measurements measures measuring meat mechanical
mechanics mechanism mechanisms med medal media median medicaid medical medicare medication
medications medicine medicines medieval meditation mediterranean medium meet meeting meetings meets
mega mel mem member members membership membrane memo memorabilia memorial memories memory men ment
mental mention mentioned mentor menu menus merchandise merchant merchants mercury mercy mere merely
merge merger merit merry mesa mesh mess message messages messaging messenger met meta metabolism
metadata metal metallic metals meter meters method methodology methods metres metric metro
metropolitan mic mice michael michigan micro microphone microwave mid middle midi midlands midnight
might mighty migration mike mil mild mile mileage miles military milk mill millennium miller million
millions mills mime mind minds mine mineral minerals mines mini miniature minimal minimize minimum
mining minister ministers ministries ministry minor minority mint minus minute minutes miracle
mirror mirrors miscellaneous miss missed missile missing mission missions mistake mistakes mistress
mix mixed mixer mixing mixture mobile mobiles mobility mod mode model modeling modelling models
modem modems moderate moderator moderators modern modes modification modifications modified modify
mods modular module modules moisture mold molecular molecules mom moment moments momentum moms mon
monetary money monitor monitored monitoring monitors monkey mono monster monsters monte month
monthly months mood moon moral more moreover morgan morning morocco morris mortality mortgage
mortgages moses moss most mostly motel motels mother motherboard mothers motion motivated motivation
motor motorcycle motorcycles motors mount mountain mountains mounted mounting mounts mouse mouth
move moved movement movements movers moves movie movies moving much mud mug multimedia multiple
municipal municipality murphy murray muscle muscles museum museums music musical musician musicians
must mustang mutual my myrtle myself myspace mysterious mystery myth nail nails nam name named
namely names nancy narrative narrow nasty nat nation national nationally nations nationwide native
natural naturally naturals nature naughty naval navigate navigation navigator navy near nearby
nearest nearly necessarily necessary necessity neck necklace need needed needle needs negative
negotiation negotiations neighbor neighborhood neighbors neither nelson neon nerve nervous nest
nested network networking networks neural neutral never nevertheless new newbie newer newest newly
news newsletter newsletters newspaper newspapers newton next nice nick nickel nickname niger night
nightlife nightmare nights nil nine nirvana nitrogen no noble nobody node nodes noise nominated
nomination nominations non none nonprofit noon nor norm normal normally norman north northeast
northern northwest nose not note notebook notebooks noted notes nothing notice noticed notices
notification notifications notified notify notion nova novel novels novelty november now nowhere
nuclear nuke null number numbers numeric numerical numerous nurse nursery nurses nursing nut
nutrition nutritional nuts nylon oak oaks oasis obesity obituaries object objective objectives
objects obligation obligations observation observations observe observed observer obtain obtained
obtaining obvious obviously occasion occasional occasionally occasions occupation occupational
occupations occupied occur occurred occurrence occurring occurs ocean odd odds of off offense
offensive offer offered offering offerings offers office officer officers offices official
officially officials offline offset offshore often oh oil oils okay old older oldest olive oliver
olympics omega omissions on once one ones ongoing onion online only ons onto oops open opened
opening openings opens opera operate operated operates operating operation operational operations
operator operators opinion opinions opponent opponents opportunities opportunity opposed opposite
opposition opt optical optics optimal optimization optimize optimum option optional options or
oracle oral orange orbit orchestra order ordered ordering orders ordinance ordinary organ organic
organisation organisations organisms organization organizational organizations organize organized
organizer organizing oriental orientation oriented origin original originally origins orleans oscar
other others otherwise ought our ours ourselves out outcome outcomes outdoor outdoors outer outlet
outlets outline outlined outlook output outputs outreach outside outsourcing outstanding oval oven
over overall overcome overhead overnight overseas overview own owned owner owners ownership owns
oxford oxide oxygen ozone pac pace pacific pack package packages packaging packed packet packets
packing packs pad pads page pages paid pain painful paint paintball painted painting paintings pair
pairs pal palace pale palm palmer pam pan panama panel panels panic pants pantyhose paper paperback
paperbacks papers par para parade paradise paragraph paragraphs parallel parameter parameters parcel
parent parental parenting parents paris parish park parker parking parks parliament parliamentary
part partial partially participant participants participate participated participating participation
particle particles particular particularly parties partition partly partner partners partnership
partnerships parts party pas pass passage passed passenger passengers passes passing passion passive
passport passwords past pasta paste pastor pat patch patches patent patents path pathology paths
patient patients patio patrick patrol pattern patterns paul pavilion pay payable payday paying
payment payments payroll pays peace peaceful peak pearl peas pediatric pee peeing peer peers pen
penalties penalty pencil pendant pending penetration penguin peninsula penny pens pension pensions
people peoples pepper per perceived percent percentage perception perfect perfectly perform
performance performances performed performer performing performs perfume perhaps period periodic
periodically periods peripheral peripherals permalink permanent permission permissions permit
permits permitted perry persistent person personal personality personalized personally personals
personnel persons perspective perspectives pest pet peter petite petition petroleum pets phantom
pharmaceutical pharmaceuticals pharmacies pharmacology pharmacy phase phases phenomenon phi
philippines philosophy phoenix phone phones photo photograph photographer photographers photographic
photographs photography photos photoshop phrase phrases physical physically physician physicians
physics physiology piano pic pick picked picking picks pickup picnic pics picture pictures pie piece
pieces pierce pig pike pillow pilot pin pine ping pink pins pioneer pipe pipeline pipes pirates pit
pitch pix pixel pixels pizza place placed placement places placing plain plains plaintiff plan plane
planes planet planets planned planner planners planning plans plant plants plasma plastic plastics
plate plates platform platforms platinum play playback played player players playing playlist plays
plaza pleasant please pleased pleasure pledge plenty plot plots plug plumbing plus pocket pockets
pod podcast podcasts poem poems poet poetry point pointed pointer pointing points poison polar pole
police policies policy polish polished political politicians politics poll polls pollution polo poly
polyester polymer polyphonic pond pool pools poor pop pope popular popularity population populations
porcelain pork port portable portal porter portfolio portion portions portland portrait portraits
ports pos pose posing position positioning positions positive possess possession possibilities
possibility possible possibly post postage postal postcard postcards posted poster posters posting
postings posts pot potato potatoes potential potentially potter pottery poultry pound pounds pour
poverty powder power powered powerful powers practical practice practices practitioner practitioners
prairie praise pray prayer prayers pre preceding precious precipitation precise precisely precision
predict predicted prediction predictions prefer preference preferences preferred prefers prefix
preliminary premier premiere premises premium prep prepaid preparation prepare prepared preparing
prerequisite prescribed prescription presence present presentation presentations presented
presenting presently presents preservation preserve president presidential press pressed pressing
pressure pretty prevent preventing prevention preview previews previous previously price priced
prices pricing pride priest primarily primary prime prince princess principal principle principles
print printable printed printer printers printing prints prior priorities priority prison prisoner
prisoners privacy private privilege privileges prize prizes pro probability probably probe problem
problems procedure procedures proceed proceeding proceedings proceeds process processed processes
processing processor processors procurement produce produced producer producers produces producing
product production productions productive productivity products profession professional
professionals professor profile profiles profit profits program programme programmer programmers
programmes programming programs progress progressive prohibited project projected projection
projector projectors projects prominent promise promised promises promising promo promote promoted
promotes promoting promotion promotional promotions prompt promptly proof proper properly properties
property prophet proportion proposal proposals propose proposed proposition proprietary pros
prospect prospective prospects prostate protect protected protecting protection protective protein
proteins protest protocol protocols prototype proud proudly prove proved proven provide provided
providence provider providers provides providing province provinces provincial provision provisions
proxy psi pst psychiatry psychological psychology pub public publication publications publicity
publicly publish published publisher publishers publishing pubs pull pulled pulling pulse pump pumps
punch punishment punk pupils puppy purchase purchased purchases purchasing pure purple purpose
purposes purse pursuant pursue pursuit push pushed pushing put puts putting puzzle puzzles python
quad qualification qualifications qualified qualify qualifying qualities quality quantitative
quantities quantity quantum quarter quarterly quarters quebec queen queens queries query quest
question questionnaire questions queue quick quickly quiet quilt quit quite quiz quizzes quotations
quote quoted quotes rabbit race races racial racing rack racks radar radiation radical radio radios
radius rage raid rail railroad railway rain rainbow raise raised raises raising rally ralph ran
ranch rand random randy range ranger rangers ranges ranging rank ranked ranking rankings ranks rap
rapid rapidly rapids rare rarely rat rate rated rates rather rating ratings ratio rational ratios
rats raw ray rays reach reached reaches reaching reaction reactions read reader readers readily
reading readings reads ready real realistic reality realize realized really realm realtor realtors
realty rear reason reasonable reasonably reasoning reasons rebate rebates rebel rebound rec recall
receipt receive received receiver receivers receives receiving recent recently reception receptor
receptors recipe recipes recipient recipients recognition recognize recognized recommend
recommendation recommendations recommended recommends reconstruction record recorded recorder
recorders recording recordings records recover recovered recovery recreation recreational recruiting
recruitment recycling red redeem redhead reduce reduced reduces reducing reduction reductions reed
reef reel ref refer reference referenced references referral referrals referred referring refers
refinance refine refined reflect reflected reflection reflections reflects reform reforms refresh
refrigerator refugees refund refurbished refuse refused reg regard regarded regarding regardless
regards reggae regime region regional regions register registered registrar registration registry
regression regular regularly regulated regulation regulations regulatory rehab rehabilitation reject
rejected relate related relates relating relation relations relationship relationships relative
relatively relatives relax relaxation relay release released releases relevance relevant reliability
reliable reliance relief religion religions religious reload relocation rely relying remain
remainder remained remaining remains remark remarkable remarks remedies remedy remember remembered
remind reminder remix remote removable removal remove removed removing renaissance render rendered
rendering renew renewable renewal rent rental rentals rep repair repairs repeat repeated replace
replaced replacement replacing replica replication replied replies reply report reported reporter
reporters reporting reports repository represent representation representations representative
representatives represented representing represents reprint reprints reproduce reproduced
reproduction reproductive republic republican republicans reputation request requested requesting
requests require required requirement requirements requires requiring res rescue research researcher
researchers reseller reservation reservations reserve reserved reserves reservoir reset residence
resident residential residents resist resistance resistant resolution resolutions resolve resolved
resort resorts resource resources respect respected respective respectively respiratory respond
responded respondent respondents responding response responses responsibility responsible rest
restaurant restaurants restoration restore restored restrict restricted restriction restrictions
restructuring result resulted resulting results resume resumes retail retailer retailers retain
retained retention retired retirement retreat retrieval retrieve retrieved retro return returned
returning returns reunion rev reveal revealed reveals revelation revenge revenue revenues reverse
review reviewed reviewer reviewing reviews revised revision revisions revolution revolutionary
reward rewards rhythm ribbon rice rich rick rid ride rider riders rides ridge riding right rights
rim ring rings ringtone ringtones rip ripe rise rising risk risks river rivers riverside road roads
rob robin robot robots robust rock rocket rocks rocky rod roger rogers role roles roll rolled roller
rolling rolls roman romance romantic roof room roommate roommates rooms root roots rope rose roses
roster rotary rotation rouge rough roughly roulette round rounds route router routers routes routine
routines routing rover row rows royal royalty rubber ruby rug rugby rugs rule ruled rules ruling run
runner running runs rural rush russia ruth sacred sacrifice sad safari safe safely safer safety sage
said sail sailing saint saints sake salad salaries salary sale sales sally salmon salon salt
salvation sam samba same sample samples sampling san sand sandwich sandy sans sap sapphire sat
satellite satin satisfaction satisfactory satisfied satisfy sauce savage savannah save saved saver
saves saving savings saw say saying says scale scales scan scanned scanner scanners scanning scared
scary scenario scenarios scene scenes scenic schedule scheduled schedules scheduling schema scheme
schemes scholar scholars scholarship scholarships school schools science sciences scientific
scientist scientists scoop scope score scored scores scoring scotia scout scratch screen screening
screens screensaver screensavers screenshot screenshots screw script scripting scripts scroll scuba
sculpture sea seafood seal sealed sean search searched searches searching seas season seasonal
seasons seat seating seats sec second secondary seconds secret secretariat secretary secrets section
sections sector sectors secure secured securely securities security see seed seeds seeing seek
seeker seekers seeking seeks seem seemed seems seen sees segment segments select selected selecting
selection selections selective self sell seller sellers selling sells semester semi semiconductor
seminar seminars sen senate senator senators send sender sending sends senior seniors sense
sensitive sensitivity sensor sensors sent sentence sentences separate separated separately
separation sept sequence sequences ser serial series serious seriously serum serve served server
servers serves service services serving session sessions set sets setting settings settle settled
settlement setup seven seventh several severe sewing shade shades shadow shadows shaft shake shall
shame shanghai shape shaped shapes share shared shareholders shares shareware sharing shark sharon
sharp shaved shaw she shed sheep sheer sheet sheets shelf shell shelter shepherd sheriff shield
shift shine ship shipment shipments shipped shipping ships shirt shirts shock shoe shoes shoot
shooting shop shopper shoppers shopping shops shore short shortcuts shorter shortly shorts shot
shots should shoulder show showcase showed shower showers showing shown shows showtimes shut shuttle
sic sick side sides siemens sierra sight sigma sign signal signals signature signatures signed
significance significant significantly signing signs silence silent silicon silk silly silver sim
similar similarly simple simplified simply sims simulation simulations simultaneously sin since sing
singer singing single singles sink sip sir sister sisters sit site sites sitting situated situation
situations six sixth size sized sizes skating ski skiing skill skilled skills skin skins skip skirt
skirts sky slave sleep sleeping sleeps sleeve slide slides slight slightly slim slip slope slot
slots slow slowly small smaller smallest smart smell smile smith smoke smoking smooth snake snap
snapshot snow snowboard so soap soc soccer social societies society sociology socket socks sodium
sofa soft softball software soil sol solar sold soldier soldiers sole solely solid solo solution
solutions solve solved solving soma some somebody somehow someone somerset something sometimes
somewhat somewhere son song songs sonic sons soon soonest sophisticated sorry sort sorted sorts
sought soul souls sound sounds soundtrack soup source sources south southeast southern southwest
soviet sox spa space spaces spain spam span spank spanking spare spas spatial speak speaker speakers
speaking speaks spears spec special specialist specialists specialized specializing specially
specials specialties specialty species specific specifically specification specifications specifics
specified specifies specify specs spectacular spectrum speech speeches speed speeds spell spelling
spencer spend spending spent sphere spice spider spies spin spine spirit spirits spiritual
spirituality split spoke spoken spokesman sponsor sponsored sponsors sponsorship sport sporting
sports spot spotlight spots spouse spray spread spreading spring springer springs sprint spy spyware
squad square sri stability stable stack stadium staff staffing stage stages stainless stake
stakeholders stamp stamps stand standard standards standing standings stands star starring stars
start started starter starting starts startup stat state stated statement statements states
statewide static stating station stationery stations statistical statistics stats status statute
statutes statutory stay stayed staying stays steady steal steam steel steering stem step steps
stereo sterling steven stevens stick sticker stickers sticks sticky still stock stockings stocks
stolen stomach stone stones stood stop stopped stopping stops storage store stored stores stories
storm story straight strain strand strange stranger strap strategic strategies strategy stream
streaming streams street streets strength strengthen strengthening strengths stress stretch strict
strictly strike strikes striking string strings strip stripes strips stroke strong stronger strongly
struck structural structure structured structures struggle stuck stud student students studied
studies studio studios study studying stuff stuffed stunning stupid style styles stylish stylus sub
subcommittee subdivision subject subjective subjects sublime submission submissions submit submitted
submitting subscribe subscriber subscribers subscription subscriptions subsection subsequent
subsequently subsidiaries subsidiary substance substances substantial substantially substitute
subtle suburban succeed success successful successfully such sucking sudden suddenly sue suffer
suffered suffering sufficient sufficiently sugar suggest suggested suggesting suggestion suggestions
suggests suit suitable suite suited suites suits sum summaries summary summer summit sun sunglasses
sunny sunrise sunset sunshine super superb superintendent superior supervision supervisor
supervisors supplement supplemental supplements supplied supplier suppliers supplies supply support
supported supporters supporting supports suppose supposed supreme sur sure surely surf surface
surfaces surfing surge surgeon surgeons surgery surgical surname surplus surprise surprised
surprising surrey surround surrounded surrounding surveillance survey surveys survival survive
survivor survivors suspect suspected suspended suspension sustainability sustainable sustained swap
sweet swift swim swimming swing swiss switch switched switches switching sword symbol symbols
sympathy symphony symposium symptoms sync syndicate syndication syndrome synopsis syntax synthesis
synthetic system systematic systems tab table tables tablet tablets tabs tackle tactics tag tagged
tags tail take taken takes taking tale talent talented tales talk talked talking talks tall tan tank
tanks tap tape tapes tar target targeted targets tariff task tasks taste tattoo taught tax taxation
taxes taxi tea teach teacher teachers teaches teaching team teams tear tears tech technical
technician technique techniques techno technological technologies technology ted teddy tee teen
teenage teens teeth tel telecom telephone telephony telescope television televisions tell telling
tells temp temperature temperatures template templates temple temporal temporarily temporary ten
tenant tend tender tennis tension tent term terminal terminals termination terminology terms terrace
terrain terrible territories territory terry test testament tested testimonials testimony testing
tests tex texas text textbook textbooks textile textiles texts texture than thank thanks
thanksgiving that the theater theaters theatre thee theft their them theme themes themselves then
theology theorem theoretical theories theory therapeutic therapist therapy there thereafter thereby
therefore thereof thermal thesaurus these thesis theta they thick thickness thin thing things think
thinking thinks third thirty this thong thongs thorough thoroughly those thou though thought
thoughts thousand thousands thread threaded threads threat threatened threatening threats three
threshold thriller throat through throughout throw throwing thrown throws thru thumb thumbnail
thumbnails thumbs thunder thus thy ticket tickets tide tie tied tier ties tiffany tiger tigers tight
til tile tiles till timber time timeline timely timer times timing timothy tin tiny tip tips tire
tired tires tissue titanium titans title titled titles to tobacco today toddler toe together toilet
token told tolerance toll tom tomato tomatoes tommy tomorrow ton tone toner tones tongue tonight
tons tony too took tool toolbar toolbox toolkit tools tooth top topic topics tops torture total
totally totals touch touched tough tour touring tourism tourist tournament tournaments tours toward
towards tower towers town towns township toxic toy toys trace track tracked tracker tracking tracks
tract tractor trade trademark trademarks trader trades trading tradition traditional traditions
traffic tragedy trail trailer trailers trails train trained trainer trainers training trains trance
trans transaction transactions transcript transcription transcripts transfer transferred transfers
transform transformation transit transition translate translated translation translations translator
transmission transmit transmitted transparency transparent transport transportation trap trash
trauma travel traveler travelers traveling traveller travelling travels travis tray treasure
treasurer treasures treasury treat treated treating treatment treatments treaty tree trees trek
tremendous trend trends trial trials triangle tribal tribe tribes tribunal tribune tribute trick
tricks tried tries trigger trim trinity trio trip triple trips triumph trivia troops tropical
trouble troubleshooting trout troy truck trucks true truly trunk trust trusted trustee trustees
trusts truth try trying tsunami tub tube tubes tuition tumor tune tuner tunes tuning tunnel turbo
turkey turn turned turner turning turns turtle tutorial tutorials twelve twenty twice twin twins
twist twisted two tyler type types typical typically typing ugly ultimate ultimately ultra unable
unauthorized unavailable uncertainty uncle undefined under undergraduate underground underlying
understand understanding understood undertake undertaken underwear undo unemployment unexpected
unfortunately uni unified uniform union unions unique unit united units unity universal universe
universities university unknown unless unlike unlikely unlimited unlock unnecessary unsigned
unsubscribe until untitled unto unusual unwrap up upcoming update updated updates updating upgrade
upgrades upgrading upload uploaded upon upper ups upset urban urge urgent us usage use used useful
user users uses using usual usually utilities utility utilization utilize vacancies vacation
vacations vaccine vacuum valentine valid validation validity valium valley valuable valuation value
valued values valve valves vampire van vanilla var variable variables variance variation variations
varied varies varieties variety various vary varying vast vat vault vector vegas vegetable
vegetables vegetarian vegetation vehicle vehicles velocity velvet vendor vendors venture ventures
venue venues verbal verification verified verify verse version versions versus vertex vertical very
vessel vessels veteran veterans veterinary via vice victim victims victor victoria victory vid video
videos vids vienna view viewed viewer viewers viewing views viking villa village villages villas
vintage vinyl violation violations violence violent violin viral virgin virginia virtual virtually
virtue virus viruses visa visibility visible vision visit visited visiting visitor visitors visits
vista visual vital vitamin vitamins vocabulary vocal vocals vocational voice voices void voip vol
volleyball volt voltage volume volumes voluntary volunteer volunteers vote voted voters votes voting
vulnerability vulnerable wage wages wagon wait waiting waiver wake wales walk walked walker walking
walks wall wallet wallpaper wallpapers walls walnut wan wanna want wanted wanting wants war warcraft
ward ware warehouse warm warming warned warner warning warnings warrant warranties warranty warren
warrior warriors wars was wash washer washing waste watch watched watches watching water waterproof
waters watershed watt watts wave waves wax way ways we weak wealth wear wearing weather web webcast
weblog weblogs webmaster webmasters webpage website websites webster wed wedding weddings weed week
weekend weekends weekly weeks weight weighted weights weird welcome welding welfare well wellington
wellness wells welsh went were west western wet whale what whatever whats wheat wheel wheels when
whenever where whereas wherever whether which while whilst white who whole wholesale whom whose why
wicked wide widely wider widescreen widespread width wife wiki wild wilderness wildlife will william
williams willing willow win wind window windows winds wine wines wing wings winner winners winning
wins winter wire wired wireless wires wiring wisdom wise wish wishes wishing wit witch with
withdrawal within without witness witnesses wives wizard wolf woman women won wonder wonderful
wondering wood wooden woods wool worcester word words work worked worker workers workflow workforce
working workout workplace works workshop workshops workstation world worlds worldwide worm worn
worried worry worse worship worst worth worthy would wound wow wrap wrapped wrapping wrestling
wright wrist write writer writers writes writing writings written wrong wrote xerox yacht yahoo yale
yang yard yards yarn yea yeah year yearly years yeast yellow yen yes yesterday yet yield yields yoga
york you young younger your yours yourself youth zero zinc zip zone zones zoning zoo zoom
`;
}
