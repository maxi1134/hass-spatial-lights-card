// Pins the floating panel's SLIDE: a script animation on `transform` (FLIP, el.animate),
// started only when the box moves while it can be seen, timed from the panel's COMPUTED
// animation longhands, and cancelled on every path that ends the conditions it runs under.
// A script animation is restarted by nothing but script, so a detach, a display:none or a
// re-parent mid-slide cannot replay it -- which is the defect a CSS animation has: it starts
// again from its first keyframe whenever its rule matches a rendered box again.
//
// Runs the SHIPPED card class -- the whole file, evaluated with just enough of the browser
// stubbed, read from the shipped file name as the other .harness node tests read it -- on
// `new SpatialLightColorCard()`. _placeFloatingControls, _clearAutoPlacement,
// _applyFloatingPos, _syncSelectingClass, the grip handlers of _bindFloatingDrag and
// disconnectedCallback are the real ones; only their outside dependencies are stubbed (the
// fit, the screen mapping, storage). The panel is a small ENGINE MODEL: el.animate()
// animations run on the document timeline (a fake clock), are untouched by display or
// connection, and end at their duration (onfinish); through a delay (the before phase) they
// apply their first keyframe only if they fill backwards, as Web Animations does, and nothing
// otherwise; its el.animate validates the timing the way Web Animations does (a TypeError for
// a list, a NaN, a negative duration, an unknown fill). The browser is the proof that nothing
// replays; this pins the mechanism that guarantees it.
//
// The slide FILLS BACKWARDS: a positive delay (only a custom_css can give one) holds the box at
// the slide's start, as the left/top transition's delay used to, instead of showing it at its
// target and throwing it back when the slide begins (section E).
//   node .harness/cf-slide.test.js [card.js]
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const SRC = fs.readFileSync(FILE, 'utf8');
// The source checks below read the text; a CRLF checkout must not change what they see.
const TEXT = SRC.replace(/\r\n/g, '\n');

// ---- a fake clock: every timer and performance.now() the card reads comes from here ----
let NOW = 0, seq = 0;
const timers = [];
global.setTimeout = (fn, ms) => { const id = ++seq; timers.push({ id, at: NOW + Math.max(0, +ms || 0), fn }); return id; };
global.clearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
global.requestAnimationFrame = (fn) => setTimeout(() => fn(NOW), 16);
global.cancelAnimationFrame = (id) => clearTimeout(id);
Object.defineProperty(globalThis, 'performance', { value: { now: () => NOW }, configurable: true, writable: true });
function advance(ms) {
  const end = NOW + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at || a.id - b.id);
    if (!timers.length || timers[0].at > end) break;
    const t = timers.shift();
    NOW = Math.max(NOW, t.at);
    t.fn();
  }
  NOW = end;
}

// ---- just enough browser to evaluate the card file ----
class HTMLElementStub {
  attachShadow() { return { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }; }
  addEventListener() {} removeEventListener() {} dispatchEvent() { return true; }
  setAttribute() {} getAttribute() { return null; } remove() {}
  appendChild(c) { return c; }
}
global.HTMLElement = HTMLElementStub;
global.customElements = { define() {}, get() { return undefined; }, whenDefined: () => Promise.resolve() };
global.window = global;
global.addEventListener = () => {};
global.removeEventListener = () => {};
global.document = {
  createElement: () => new HTMLElementStub(),
  addEventListener() {}, removeEventListener() {},
  hidden: false, body: new HTMLElementStub(),
};
global.navigator = { userAgent: 'node' };
global.customCards = [];
global.Image = class { set src(_) { if (this.onerror) this.onerror(); } };
global.ResizeObserver = class { observe() {} disconnect() {} };
global.DOMMatrixReadOnly = class {
  constructor(s) { const v = /matrix\(([^)]+)\)/.exec(s)[1].split(',').map(Number); this.m41 = v[4]; this.m42 = v[5]; }
};
global.getComputedStyle = (el) => new Proxy({}, { get: (_, p) => (typeof p === 'string' && el._cs ? el._cs(p) : undefined) });
const Card = new Function(`${SRC}\nreturn SpatialLightColorCard;`)();

let fails = 0, oks = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { console.log(`FAIL ${name}: got ${g} want ${w}`); fails++; } else { console.log(`  ok  ${name}`); oks++; }
};
// Each section starts with no timer pending, so one cannot see another's.
const section = (name, fn) => {
  timers.length = 0;
  try { fn(); } catch (e) { console.log(`FAIL ${name}: threw ${e && e.message}`); fails++; }
};

// ---- the panel and its engine ----
const W = 900, H = 563, PW = 420, PH = 200;
const EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';
// What Web Animations accepts as ONE easing; a comma list is a TypeError there.
const ONE_EASING = /^(linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|cubic-bezier\(\s*[-\d.e]+\s*,\s*[-\d.e]+\s*,\s*[-\d.e]+\s*,\s*[-\d.e]+\s*\)|steps\(\s*\d+\s*(,\s*(jump-start|jump-end|jump-none|jump-both|start|end)\s*)?\)|linear\([^()]*\))$/;
// What Web Animations accepts as a fill; anything else is a TypeError there.
const FILLS = ['none', 'forwards', 'backwards', 'both', 'auto'];
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const xy =(s) => s.match(/-?[\d.e+-]+(?=px)/g).map(Number).map(r6);

function world(anim) {
  const E = { connected: true, displayed: true, opacity: 1, anims: [], threw: [], log: null, rects: [],
    anim: { duration: '0.12s', easing: EASE, delay: '0s', ...(anim || {}) } };
  const rendered = () => E.connected && E.displayed;
  const cls = new Set();
  const styles = {};
  const placed = () => cls.has('auto-placed') || cls.has('dragged');
  const posX = () => (placed() ? parseFloat(styles['--cf-x'] || `${W / 2}`) : W / 2 - PW / 2);
  const posY = () => (placed() ? parseFloat(styles['--cf-y'] || '20') : H - 20 - PH);
  const note = (what) => { if (E.log) E.log.push(what); };
  E.running = () => E.anims.find((a) => a.playState === 'running') || null;
  E.offset = () => {
    const a = E.running();
    if (!a) return [0, 0];
    // The before phase (the delay): an effect applies only if it fills backwards ('auto' is 'none').
    if (NOW < a.start && a.fill !== 'backwards' && a.fill !== 'both') return [0, 0];
    const p = Math.max(0, Math.min(1, (NOW - a.start) / a.dur));
    return [r6(a.from[0] * (1 - p)), r6(a.from[1] * (1 - p))];
  };
  E.visibleAt = () => { const o = E.offset(); return [r6(posX() + o[0]), r6(posY() + o[1])]; };
  // Time passes in 10 ms frames; the timeline runs whatever the display.
  E.run = (ms) => {
    for (let i = 0; i < ms; i += 10) {
      advance(10);
      for (const a of E.anims) {
        if (a.playState === 'running' && NOW - a.start >= a.dur) { a.playState = 'finished'; if (a.onfinish) a.onfinish(); }
      }
    }
  };
  E.sample = (ts) => { let last = 0; return ts.map((t) => { E.run(t - last); last = t; return `${t}:${E.offset().join(',')}`; }); };
  const el = {
    cls, styles,
    classList: {
      add: (c) => { if (!cls.has(c)) note('W:+' + c); cls.add(c); },
      remove: (...cs) => { for (const c of cs) { if (cls.has(c)) note('W:-' + c); cls.delete(c); } },
      contains: (c) => cls.has(c),
      toggle: (c, on) => { if (on) el.classList.add(c); else el.classList.remove(c); },
    },
    style: {
      setProperty: (k, v) => { note(`W:${k}`); styles[k] = v; },
      removeProperty: (k) => { note(`W:${k}=X`); delete styles[k]; },
    },
    parentElement: { getBoundingClientRect: () => { note('R:host-rect'); return rendered() ? { width: W, height: H, left: 0, top: 0 } : { width: 0, height: 0, left: 0, top: 0 }; } },
    getBoundingClientRect: () => {
      note('R:rect');
      if (!rendered()) return { width: 0, height: 0, left: 0, top: 0 };
      const at = E.visibleAt();
      E.rects.push(at);
      return { width: PW, height: PH, left: at[0], top: at[1] };
    },
    addEventListener: () => {}, removeEventListener: () => {},
    _cs: (p) => {
      note('R:' + p);
      switch (p) {
        case 'opacity': return String(cls.has('selecting') ? 0 : E.opacity);
        case 'left': return placed() ? (styles['--cf-x'] || `${W / 2}px`) : `${W / 2}px`;
        case 'top': return placed() ? (styles['--cf-y'] || '20px') : `${H - 20 - PH}px`;
        case 'transform': { const o = E.offset(); return o[0] || o[1] ? `matrix(1, 0, 0, 1, ${o[0]}, ${o[1]})` : 'none'; }
        case 'animationDuration': return E.anim.duration;
        case 'animationTimingFunction': return E.anim.easing;
        case 'animationDelay': return E.anim.delay;
        default: return '';
      }
    },
    animate(kf, t) {
      note('W:animate');
      const bad = !t || typeof t.duration !== 'number' || !(t.duration >= 0) || !Number.isFinite(t.duration)
        || typeof t.delay !== 'number' || !Number.isFinite(t.delay) || typeof t.easing !== 'string' || !ONE_EASING.test(t.easing.trim())
        || (t.fill !== undefined && !FILLS.includes(t.fill));
      if (bad) { E.threw.push(t); throw new TypeError('invalid timing'); }
      const a = { kf, t, from: xy(kf[0].transform), start: NOW + t.delay, dur: t.duration, fill: t.fill || 'auto', playState: 'running', onfinish: null, cancels: 0,
        cancel() { note('W:cancel'); this.cancels++; if (this.playState === 'running') this.playState = 'idle'; } };
      E.anims.push(a);
      return a;
    },
  };
  const grip = { handlers: {}, addEventListener(t, fn) { this.handlers[t] = fn; }, setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => true };
  const o = new Card();
  o.classList = { remove() {}, add() {}, contains: () => false };
  o.shadowRoot = { getElementById: (id) => (id === 'cfGrip' ? grip : null), querySelectorAll: () => [], querySelector: () => null };
  o._els = { controlsFloating: el };
  o._config = { positions: {}, size_overrides: {}, light_size: 40, default_entity: null, entities: [] };
  o._selectedLights = new Set();
  o._fitFloatingControls = () => {};
  o._dropStaleFloatingPos = () => false;
  o._loadFloatingPos = () => null;
  o._saveFloatingPos = () => {};
  o._toScreenPct = (x, y) => ({ x, y });
  o._planRotation = () => 0;
  o._lightScreenRadius = () => 20;
  o._cfFadeMs = () => 200;
  o._bindFloatingDrag();
  // updateLights' call: select one light and place.
  E.select = (id, x, y) => {
    o._selectedLights = new Set([id]);
    o._config.positions[id] = { x, y };
    el.classList.add('visible');
    E.log = [];
    o._placeFloatingControls();
    const log = E.log; E.log = null;
    return log;
  };
  E.target = () => [parseFloat(styles['--cf-x']), parseFloat(styles['--cf-y'])];
  return { E, o, el, grip };
}

// Unseen first placement (opacity 0: no slide), settle, then a far selection while visible.
function start(anim) {
  const w = world(anim);
  w.E.opacity = 0; w.E.select('k', 15, 50); w.E.run(500); w.E.opacity = 1;
  w.unseenAnims = w.E.anims.length;
  w.before = w.E.target();
  w.log = w.E.select('g', 75, 52);
  w.after = w.E.target();
  w.slide = w.E.anims[w.E.anims.length - 1] || null;
  return w;
}
// The sections below need a slide to have started; a build without one fails them by name.
function slid(anim) {
  const w = start(anim);
  if (!w.slide) throw new Error('no el.animate slide was started (this build does not slide with a script animation)');
  return w;
}
const timingOf = (a) => (a ? [a.t.duration, a.t.easing, a.t.delay, a.t.id] : null);
const afterFirstWrite = (log) => { const i = log.findIndex((e) => e.startsWith('W:')); return i < 0 ? [] : log.slice(i).filter((e) => e.startsWith('R:')); };

// ---- A. what a placement does ---------------------------------------------------------------
section('A1', () => {
  const w = start();
  eq('A1 an unseen panel (opacity < 0.05) gets no slide: it is placed where it is going', [w.unseenAnims, !!w.before[0]], [0, true]);
  eq('A1 a visible move starts ONE script animation, timed from the computed longhands, id cf-slide',
    [w.E.anims.length, timingOf(w.slide)], [1, [120, EASE, 0, 'cf-slide']]);
  eq('A1 FLIP: left/top jump to the answer; the transform runs from (old - new) to none',
    w.slide && [w.slide.from, w.slide.kf[1]], [[r6(w.before[0] - w.after[0]), r6(w.before[1] - w.after[1])], { transform: 'none' }]);
  eq('A1 no style is read after the first write of the placement (nothing forces a flush)', afterFirstWrite(w.log), []);
  eq('A1 the placement writes --cf-x/--cf-y and the animation, nothing else (auto-placed is already on)',
    w.log.filter((e) => e.startsWith('W:')).sort(), ['W:--cf-x', 'W:--cf-y', 'W:animate']);
});
section('A2', () => {
  const w = world();
  w.E.opacity = 0; w.E.select('a', 15, 12);
  w.el.classList.add('selecting'); w.E.opacity = 1;
  const log = w.E.select('b', 85, 88);
  eq('A2 a panel placed while a band is live (.selecting) never slides, and reads no timing',
    [w.E.anims.length, log.includes('R:animationDuration')], [0, false]);
});
section('A3', () => {
  const w = slid();
  w.E.run(40);
  const seen = w.E.visibleAt();
  const log = w.E.select('c', 50, 15);
  const next = w.E.anims[1];
  const tgt = w.E.target();
  eq('A3 a retarget mid-slide cancels the running slide once, before its first position write',
    [w.slide.cancels, log.filter((e) => e.startsWith('W:'))[0]], [1, 'W:cancel']);
  eq('A3 ...and the new slide starts where the box visibly is (old target + running translate)',
    next && next.from, [r6(seen[0] - tgt[0]), r6(seen[1] - tgt[1])]);
  eq('A3 the transform is read only while a slide may be running, before any write', afterFirstWrite(log), []);
});
section('A4', () => {
  const w = slid();
  const running = [];
  for (const [id, x, y] of [['b', 85, 88], ['c', 15, 88], ['d', 85, 12], ['e', 50, 50]]) {
    w.E.select(id, x, y);
    running.push(w.E.anims.filter((a) => a.playState === 'running').length);
  }
  eq('A4 consecutive slides: exactly one running after each; every earlier one cancelled exactly once',
    [running, w.E.anims.slice(0, -1).map((a) => a.cancels)], [[1, 1, 1, 1], [1, 1, 1, 1]]);
  const stale = w.E.anims[0], cur = w.E.anims[w.E.anims.length - 1];
  if (stale.onfinish) stale.onfinish();
  const kept = w.o._cfSlide === cur;
  cur.playState = 'finished'; if (cur.onfinish) cur.onfinish();
  const dropped = w.o._cfSlide == null;
  const log = w.E.select('f', 15, 12);
  eq('A4 a stale onfinish keeps the current slide; its own onfinish drops it; the next placement reads no transform',
    [kept, dropped, log.includes('R:transform')], [true, true, false]);
});
section('A5', () => {
  const w = world();
  w.E.select('a', 15, 70);          // visible from the start, box at its CSS anchor (left: 50%)
  eq('A5 from the CSS anchor: x from `left: 50%`, y in place (top: auto cannot interpolate)',
    w.E.anims[0] && w.E.anims[0].from, [r6(W / 2 - w.E.target()[0]), 0]);
  const v = world();
  v.el.classList.add('dragged'); v.el.style.setProperty('--cf-x', '300px'); v.el.style.setProperty('--cf-y', '40px');
  v.E.select('a', 15, 70);
  eq('A5 a hand-placed box re-placed: slides from its computed left/top',
    v.E.anims[0] && v.E.anims[0].from, [r6(300 - v.E.target()[0]), r6(40 - v.E.target()[1])]);
});

// ---- B. timing: the computed animation longhands, first item of a list ---------------------
section('B', () => {
  const CASES = [
    ['B1 the card\'s own rule', { duration: '0.12s', easing: EASE, delay: '0s' }, [120, EASE, 0]],
    ['B2 a duration in ms is read as ms', { duration: '120ms' }, [120, EASE, 0]],
    ['B3 a delay is carried over', { delay: '0.05s' }, [120, EASE, 50]],
    ['B4 reduced motion (the * rule pins 0.01ms, computed 1e-05s): a 0.01 ms slide', { duration: '1e-05s' }, [0.01, EASE, 0]],
    ['B5 custom_css list: the FIRST item of each longhand', { duration: '0.12s, 2s', easing: `${EASE}, linear`, delay: '0s, 0.5s' }, [120, EASE, 0]],
    ['B6 list: units read on the first item (ms, then s)', { duration: '120ms, 2s', easing: 'ease, linear', delay: '10ms, 1s' }, [120, 'ease', 10]],
    ['B7 list: units read on the first item (s, then ms)', { duration: '2s, 120ms', easing: 'linear, ease', delay: '0.25s, 5ms' }, [2000, 'linear', 250]],
    ['B8 list: a comma inside the first easing\'s parentheses', { duration: '0.3s, 1s', easing: 'steps(4, jump-end), cubic-bezier(0, 0, 1, 1)' }, [300, 'steps(4, jump-end)', 0]],
    ['B9 reduced motion with a list', { duration: '1e-05s, 1e-05s', easing: `${EASE}, linear`, delay: '0s, 0s' }, [0.01, EASE, 0]],
    ['B10 first duration 0: no slide, the box just moves', { duration: '0s, 2s', easing: 'linear, ease' }, null],
    ['B11 0s: no slide', { duration: '0s' }, null],
    ['B12 an empty duration: no slide', { duration: '' }, null],
    ['B13 an unparsable duration: no slide', { duration: 'auto' }, null],
  ];
  for (const [name, anim, want] of CASES) {
    let thrown = null, w = null;
    try { w = start(anim); } catch (e) { thrown = e.message; }
    eq(`${name}: el.animate timing`, w && w.slide ? [w.slide.t.duration, w.slide.t.easing, w.slide.t.delay] : null, want);
    eq(`${name}: never an invalid timing handed to el.animate, nothing thrown, box placed`,
      [thrown, w ? w.E.threw.length : -1, w ? w.el.cls.has('auto-placed') : false], [null, 0, true]);
  }
  {
    const w = world();
    w.el.animate = () => { throw new TypeError('bad easing'); };
    w.E.opacity = 0; w.E.select('a', 15, 12); w.E.opacity = 1;
    let threw = false;
    try { w.E.select('b', 85, 88); } catch (_) { threw = true; }
    eq('B14 an engine that rejects the timing: no throw, no slide kept, box still placed',
      [threw, w.o._cfSlide == null, w.el.cls.has('auto-placed')], [false, true, true]);
  }
  {
    const w = world();
    delete w.el.animate;
    w.E.opacity = 0; w.E.select('a', 15, 12); w.E.opacity = 1;
    const log = w.E.select('b', 85, 88);
    eq('B15 no el.animate (an old engine): no slide and no timing read', [w.o._cfSlide == null, log.includes('R:animationDuration')], [true, false]);
  }
});
section('B16', () => {
  // The CSS half. The timing reaches the computed longhands only through this rule, and reduced
  // motion only through the global `*` pin (el.animate() would never see it on its own).
  eq('B16 _styles: exactly one `.controls-floating { animation: none var(--transition-fast); }`',
    (TEXT.match(/\.controls-floating \{ animation: none var\(--transition-fast\); \}/g) || []).length, 1);
  eq('B16 _styles: reduced motion pins every animation-duration to 0.01ms !important',
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,300}?\* \{ animation-duration: 0\.01ms !important;/.test(TEXT), true);
});

// ---- C. nothing replays: detach, display:none, re-parent ------------------------------------
// Re-entry is _placeFloatingControls, called synchronously by connectedCallback (through
// _repaintCanvasLayers) and by the canvas ResizeObserver when the box comes back.
const T = [0, 20, 40, 80, 160, 400];
const atRest = (ts) => ts.map((t) => `${t}:0,0`);
section('C1', () => {
  const w = slid(); w.E.run(30);
  w.E.connected = false; w.o.disconnectedCallback();
  const cancelled = [w.slide.cancels, w.o._cfSlide];
  w.E.run(300);
  w.E.connected = true; w.o._placeFloatingControls();
  eq('C1 detach mid-slide: disconnectedCallback cancels it once and drops it', cancelled, [1, null]);
  eq('C1 re-attached (a re-parent): no slide starts; the panel sits at its target throughout',
    [w.E.anims.length, w.E.sample(T)], [1, atRest(T)]);
});
section('C2', () => {
  const w = slid(); w.E.run(30);
  w.E.displayed = false; w.E.run(300);
  w.E.displayed = true; w.o._placeFloatingControls();
  eq('C2 ancestor display:none mid-slide, shown 300 ms later: nothing restarts; it finished on the timeline',
    [w.E.anims.length, w.slide.playState, w.o._cfSlide, w.E.sample(T)], [1, 'finished', null, atRest(T)]);
});
section('C3', () => {
  const w = slid(); w.E.run(30);
  w.E.displayed = false; w.E.run(30);
  w.E.displayed = true; w.o._placeFloatingControls();
  const half = w.slide.from.map((v) => r6(v * 0.5));
  eq('C3 display:none for 30..60 ms: no restart, the original slide is half done at 60 ms and done at 120 ms',
    [w.E.anims.length, w.E.sample([0, 60])], [1, [`0:${half.join(',')}`, '60:0,0']]);
});
section('C4', () => {
  const w = slid(); w.E.run(130);
  const ended = [w.slide.playState, w.o._cfSlide];
  w.E.displayed = false; w.E.run(50); w.E.displayed = true; w.o._placeFloatingControls();
  w.E.connected = false; w.o.disconnectedCallback(); w.E.run(50); w.E.connected = true; w.o._placeFloatingControls();
  eq('C4 after the slide ended (onfinish dropped it), hide/show and detach/attach start nothing',
    [ended, w.E.anims.length, w.E.sample([0, 100])], [['finished', null], 1, atRest([0, 100])]);
  const v = world();
  let threw = null;
  try { v.o.disconnectedCallback(); } catch (e) { threw = e.message; }
  eq('C4 disconnect with no slide: nothing to cancel, no throw', [threw, v.o._cfSlide == null], [null, true]);
});

// ---- D. every path that ends the slide's conditions cancels it -------------------------------
section('D1', () => {
  const w = slid(); w.E.run(30);
  w.o._selectionBox = {}; w.o._syncSelectingClass();
  const during = [w.slide.cancels, w.o._cfSlide, w.el.cls.has('selecting'), w.E.offset()];
  w.o._syncSelectingClass();
  w.E.run(300);
  w.o._selectionBox = null; w.o._syncSelectingClass();
  eq('D1 a band starting (_syncSelectingClass): cancelled once and dropped, .selecting on, box at target',
    during, [1, null, true, [0, 0]]);
  eq('D1 the band ending replays nothing', [w.slide.cancels, w.E.anims.length, w.E.sample([0, 40])], [1, 1, atRest([0, 40])]);
});
section('D2', () => {
  const w = slid(); w.E.run(30);
  const ev = (type) => ({ type, pointerType: 'touch', button: 0, pointerId: 7, clientX: 100, clientY: 100, preventDefault() {}, stopPropagation() {} });
  const n = w.E.rects.length;
  w.grip.handlers.pointerdown(ev('pointerdown'));
  const grab = w.E.rects.slice(n)[0];
  w.grip.handlers.pointerup(ev('pointerup'));
  eq('D2 the grip\'s pointerdown cancels the slide once, and the grab measures the target, not a mid-slide frame',
    [w.slide.cancels, grab], [1, w.after]);
  eq('D2 released without a drag: nothing replays', [w.E.anims.length, w.E.sample([0, 40])], [1, atRest([0, 40])]);
});
section('D3', () => {
  const w = slid(); w.E.run(30);
  w.grip.handlers.keydown({ key: 'ArrowLeft', shiftKey: false, preventDefault() {}, stopPropagation() {} });
  eq('D3 a keyboard nudge on the grip: cancelled once, the box is hand-placed, no new slide',
    [w.slide.cancels, w.o._cfSlide, w.el.cls.has('dragged'), w.E.anims.length, w.E.sample([0, 40])], [1, null, true, 1, atRest([0, 40])]);
});
section('D4', () => {
  const w = slid(); w.E.run(30);
  w.o._loadFloatingPos = () => ({ fx: 0.1, fy: 0.1 });
  w.o._placeFloatingControls();
  eq('D4 the selection becomes a hand-placed group (_applyFloatingPos): cancelled once, synchronously',
    [w.slide.cancels, w.o._cfSlide, w.el.cls.has('dragged'), w.E.sample([0, 40])], [1, null, true, atRest([0, 40])]);
});
section('D5', () => {
  const w = slid(); w.E.run(30);
  w.o._clearAutoPlacement(w.el);
  eq('D5 _clearAutoPlacement: auto-placed gone, slide cancelled once and dropped',
    [w.el.cls.has('auto-placed'), w.slide.cancels, w.o._cfSlide], [false, 1, null]);
});
section('D6', () => {
  // _renderAll replaces the panel element; running it needs the whole DOM, so this one is read
  // from the shipped source: it must cancel a slide still running on the old element.
  const s = TEXT.indexOf('  _renderAll() {');
  const body = s < 0 ? '' : TEXT.slice(s, TEXT.indexOf('\n  }\n', s));
  eq('D6 _renderAll cancels and drops a running slide (source)',
    /if \(this\._cfSlide\) \{\s*const slide = this\._cfSlide;\s*this\._cfSlide = null;\s*slide\.cancel\(\);\s*\}/.test(body), true);
});

// ---- E. a delay holds the box at the slide's START (fill: 'backwards') ----------------------
// HEAD slid with a left/top TRANSITION, and through a transition-delay a transition shows its
// start value. A script animation with fill 'none' applies nothing during its delay: the box
// would sit at its target for the delay and then be thrown back to start the slide.
section('E1', () => {
  const w = slid();
  eq('E1 the slide\'s timing fills backwards (not forwards or both: a finished slide holds no transform)',
    w.slide.t.fill, 'backwards');
});
section('E2', () => {
  const w = slid({ delay: '0.05s' });
  const from = w.slide.from.join(','), half = w.slide.from.map((v) => r6(v * 0.5)).join(',');
  eq('E2 a custom_css animation-delay of 50 ms: held at the slide START through the delay, then slides (never shown at the target first)',
    [w.slide.t.delay, w.E.sample([0, 20, 40, 110, 170])], [50, [`0:${from}`, `20:${from}`, `40:${from}`, `110:${half}`, '170:0,0']]);
});
section('E3', () => {
  const w = slid();
  const at = (p) => w.slide.from.map((v) => r6(v * (1 - p))).join(',');
  eq('E3 no delay (the default): the same duration, easing and delay, and the box leaves the slide start at once, as it did without the fill',
    [timingOf(w.slide), w.E.sample([0, 30, 60, 90, 120])], [[120, EASE, 0, 'cf-slide'], [`0:${at(0)}`, `30:${at(0.25)}`, `60:${at(0.5)}`, `90:${at(0.75)}`, '120:0,0']]);
});

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} floating-panel slide assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
