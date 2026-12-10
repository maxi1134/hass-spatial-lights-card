// Pins WHEN a hiding floating panel is handed back to its CSS anchor after a deselect.
//
// A deselect drops `.visible` and keeps the panel's placement until its opacity fade is over
// (the fade starts at the next style flush, not at the call; cf-jitter.test.js pins that
// half). The clear is a timer of fade + two frames. On a slow tablet still busy with the
// deselect's own task, that flush can come LATE: the timer then fired before the fade had
// run and threw the box to its anchor at full opacity. So when the timer fires the card asks
// the fade itself (getAnimations(), which flushes style and so starts a pending fade) and
// waits out what is left of it. Not in a hidden document, though: it runs no frames, its
// fade stands still, and waiting on it re-armed the timer for as long as the tab stayed
// hidden, so it is handed back at once there, as before.
//
// Runs the SHIPPED _placeFloatingControls / _clearAutoPlacement (the whole card file,
// evaluated as the other .harness node tests read it) against a panel stub whose
// getAnimations() models a CSS opacity transition that starts at the FIRST style flush --
// getAnimations() is one, and so is a frame. Time is a fake clock: a "busy task" moves it
// without running any timer, which is exactly what a late frame is.
//   node .harness/cf-fadeclear.test.js [card.js]
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const SRC = fs.readFileSync(FILE, 'utf8');

// ---- a fake clock ----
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
    NOW = Math.max(NOW, t.at);   // an overdue timer fires late, at the current time
    t.fn();
  }
  NOW = end;
}
const busy = (ms) => { NOW += ms; };   // the main thread is busy: time passes, nothing fires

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
global.document = {
  createElement: () => new HTMLElementStub(),
  addEventListener() {}, removeEventListener() {},
  hidden: false, body: new HTMLElementStub(),
};
global.navigator = { userAgent: 'node' };
global.customCards = [];
global.Image = class { set src(_) { if (this.onerror) this.onerror(); } };
global.ResizeObserver = class { observe() {} disconnect() {} };
// No getComputedStyle: the panel here is about placement and its clear, not the slide
// (cf-slide.test.js), and the fade length is stubbed through _cfFadeMs.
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

const FADE = 60;   // the opacity fade, ms; the clear timer is FADE + 34 (two frames)
function stub(withAnims = true) {
  const cls = new Set();
  let fade = null;          // { start, dir }
  let pendingDir = null;    // a class change no style flush has seen yet
  const flush = () => { if (pendingDir) { fade = { start: NOW, dir: pendingDir }; pendingDir = null; } };
  const el = {
    classList: {
      add: (c) => { if (c === 'visible' && !cls.has(c)) pendingDir = 'in'; cls.add(c); },
      remove: (...cs) => { for (const c of cs) { if (c === 'visible' && cls.has(c)) pendingDir = 'out'; cls.delete(c); } },
      contains: (c) => cls.has(c),
    },
    style: { setProperty: (k, v) => { c.styles[k] = v; }, removeProperty: (k) => { delete c.styles[k]; } },
    parentElement: { getBoundingClientRect: () => ({ width: 900, height: 563 }) },
    getBoundingClientRect: () => ({ width: 420, height: 321, left: 0, top: 0 }),
  };
  if (withAnims) {
    el.getAnimations = () => {
      c.gaCalls++;
      flush();
      if (!fade) return [];
      if (NOW - fade.start >= FADE) { fade = null; return []; }
      return [{ transitionProperty: 'opacity', playState: 'running',
        effect: { getComputedTiming: () => ({ endTime: FADE, localTime: NOW - fade.start }) } }];
    };
  }
  const c = Object.assign(Object.create(Card.prototype), {
    styles: {}, gaCalls: 0,
    _cfSide: null, _cfAt: null, _cfKey: null, _cfFreeY: null, _cfTier: null, _cfClearTimer: null,
    _els: { controlsFloating: el }, _selectedLights: new Set(),
    _config: { positions: {}, size_overrides: {}, light_size: 40, default_entity: null },
    _loadFloatingPos: () => null, _applyFloatingPos() {}, _dropStaleFloatingPos: () => false,
    _fitFloatingControls: () => {}, _toScreenPct: (x, y) => ({ x, y }), _planRotation: () => 0,
    _lightScreenRadius: () => 20,
    _cfFadeMs: () => FADE,
    frame: flush,             // the browser's own style flush, which starts a pending transition
    fading: () => !!fade,
  });
  return c;
}
const cls = (c) => c._els.controlsFloating.classList;
const placed = (c) => cls(c).contains('auto-placed');
const at = (c) => `${c.styles['--cf-x']}/${c.styles['--cf-y']}`;
// updateLights toggles .visible BEFORE it places, so these do the same.
const pick = (c, id, x, y) => { c._selectedLights.clear(); c._config.positions[id] = { x, y }; c._selectedLights.add(id); cls(c).add('visible'); c._placeFloatingControls(); };
const drop = (c) => { c._selectedLights.clear(); cls(c).remove('visible'); c._placeFloatingControls(); };
const settle = (c) => { c.frame(); advance(150); };
const show = () => { global.document.hidden = false; };

section('1', () => {
  // The deselect's task runs 150 ms past the timer's 94: the fade starts at the overdue timer's
  // own flush (getAnimations) and the clear waits it out.
  show(); const c = stub();
  pick(c, 'a', 15, 12); settle(c);
  drop(c);
  busy(150);                 // the busy deselect task; no frame runs
  advance(5);                // the overdue timer fires now (~150 ms), before any frame
  const atTimer = [placed(c), c.fading(), !!c._cfClearTimer];
  advance(40);               // ~195 ms: the fade (from ~150 ms) still runs
  const mid = placed(c);
  advance(80);               // ~275 ms: the fade ended ~210, the re-armed clear was due ~244
  eq('1 late frame: the overdue timer starts the fade and waits (placed, fading, re-armed)', atTimer, [true, true, true]);
  eq('1 late frame: still placed while the fade runs', mid, true);
  eq('1 late frame: cleared once the fade is over, nothing left armed', [placed(c), c.styles['--cf-x'], !c._cfClearTimer], [false, undefined, true]);
});
section('2', () => {
  // The fade started by a frame before the timer: cleared once, at the first timer.
  show(); const c = stub();
  pick(c, 'a', 15, 12); settle(c);
  drop(c); c.frame();
  advance(93); const before = placed(c);
  advance(17);
  eq('2 normal frame: placed through the fade, cleared at the first timer (94 ms)', [before, placed(c), !c._cfClearTimer], [true, false, true]);
});
section('3', () => {
  // A selection during the re-armed wait cancels the clear, as during the first wait.
  show(); const c = stub();
  pick(c, 'a', 15, 12); settle(c);
  drop(c);
  busy(120);
  advance(5);                // the timer fired at ~120 ms, the fade starts there, clear re-armed
  const rearmed = !!c._cfClearTimer;
  pick(c, 'b', 85, 88);      // reselect at ~125 ms
  const second = at(c);
  advance(150);
  eq('3 the late timer re-arms', rearmed, true);
  eq('3 a reselect during the re-armed wait cancels it', [placed(c), at(c), !c._cfClearTimer], [true, second, true]);
});
section('4', () => {
  // Shown again with nothing to track (a selection with no saved position): not hiding, so it
  // is handed back when the timer fires even though a fade-IN is running.
  show(); const c = stub();
  pick(c, 'a', 15, 12); settle(c);
  drop(c);
  busy(150);
  c._selectedLights.add('nopos'); cls(c).add('visible'); c._placeFloatingControls();
  advance(10);
  eq('4 shown again before the timer: handed back at the timer, not after the fade-in', placed(c), false);
});
section('5', () => {
  // No getAnimations (an old engine): the timer alone.
  show(); const c = stub(false);
  pick(c, 'a', 15, 12); settle(c);
  drop(c);
  busy(150);
  advance(5);
  eq('5 no getAnimations: the overdue timer clears at once', [placed(c), !c._cfClearTimer], [false, true]);
});
section('6', () => {
  // The timer fires while the document is HIDDEN, the fade never ran (frozen): handed back at
  // once, nothing re-armed, getAnimations() not even asked.
  show(); const c = stub();
  pick(c, 'a', 15, 12); settle(c);
  drop(c);
  busy(150);
  global.document.hidden = true;
  const calls = c.gaCalls;
  advance(5);
  eq('6 hidden document at the timer: cleared at once, no re-arm, getAnimations not called',
    [placed(c), !c._cfClearTimer, c.gaCalls - calls], [false, true, 0]);
  show();
});
section('7', () => {
  // Hidden at the RE-ARMED timer (the fade was running when it was shown): cleared, stops.
  show(); const c = stub();
  pick(c, 'a', 15, 12); settle(c);
  drop(c);
  busy(150);
  advance(5);                // fired while shown: the fade starts, the clear re-arms
  const rearmed = !!c._cfClearTimer;
  global.document.hidden = true;
  advance(120);
  eq('7 re-armed, then hidden: cleared once, nothing left armed', [rearmed, placed(c), !c._cfClearTimer, timers.length], [true, false, true, 0]);
  show();
});

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} fade-clear assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
