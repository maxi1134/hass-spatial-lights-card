// Pins the light field's PARTIAL REPAINT: the off-screen scratch canvas it composes on (a
// second backing store the size of the field, ~10 MB at the 2.6 Mpx cap) and what it draws.
//
// The scratch is made by the first partial repaint and kept, so a run of updates does not
// re-allocate it per update (it used to go 2 s after each one, and a wall tablet whose updates
// came further apart allocated and dropped the whole store every time). It goes:
//   - FIELD_SCRATCH_IDLE_MS (30 s) after the last partial repaint while the page can be seen;
//   - at once when the page hides (the visibilitychange handler);
//   - at teardown (disconnectedCallback);
//   - BEFORE the field's backing store changes size, so the old scratch and the new field
//     store are never held at once (the editor's own canvas leaves it alone).
// FIELD_SCRATCH_HIDDEN_MS (2 s) is a guard: the idle check uses it if it ever finds the page
// hidden, which nothing in the card leaves it to do (K3 drives it by hand).
// And the repaint itself: the rectangle is cleared and recomposed on the full-size scratch at
// the same device coordinates, the FILLS meeting it clipped to it (a declared look change of
// up to 16 levels, almost always 1, bought for a software raster filling the rectangle
// instead of each fill's whole area), the walls NOT clipped (a clip moved their strokes by
// up to 91 levels), and only the rectangle copied back, 1:1. A fill that throws mid-region,
// before saving its own state, leaves no save and no clip on the kept scratch (K8).
// While the page is HIDDEN no partial repaint runs: a hidden draw that changes something
// repaints in full, as v1.56.3 did, so no scratch is allocated for a page nobody can see, and
// the first draw after the page shows again is full too (K9).
//
// Runs the SHIPPED card class (the whole file, evaluated with just enough browser stubbed, as
// the other .harness node tests read the shipped file) on `new SpatialLightColorCard()`:
// _fieldScratchCanvas, _armFieldScratchRelease, _releaseFieldScratch, _releaseFieldBuffers,
// _sizeFieldCanvas, _paintFieldRegion, connectedCallback's visibilitychange handler and
// disconnectedCallback are the real ones; K9 also runs the real setConfig, `set hass`,
// _requestLightFieldDraw, _renderLightField and the visibility solver on a synthetic 12-light
// plan. Canvases are stubs that log every width/height write; the 2D context records the
// clip and transform each drawing call runs under; the fill and wall painters are recorded
// instead of run. Time is a fake clock.
//   node .harness/field-scratch.test.js [card.js]
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const SRC = fs.readFileSync(FILE, 'utf8');

// ---- a fake clock ----
let NOW = 0, seq = 0;
const timers = [];
global.setTimeout = (fn, ms) => { const id = ++seq; timers.push({ id, at: NOW + Math.max(0, +ms || 0), fn }); return id; };
global.clearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
global.requestAnimationFrame = () => 1;
global.cancelAnimationFrame = () => {};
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
const hide = (v) => { global.document.hidden = v; };

// Canvases log every width/height write, in one shared log, so ORDER across canvases shows.
const LOG = [];
let allocs = 0;
function canvas(tag, ctx) {
  const c = { tag, w: 0, h: 0 };
  Object.defineProperty(c, 'width', { get: () => c.w, set: (v) => { LOG.push(`${tag}.width=${v}`); if (!(c.w > 0 && c.h > 0) && v > 0 && c.h > 0) allocs++; c.w = v; } });
  Object.defineProperty(c, 'height', { get: () => c.h, set: (v) => { LOG.push(`${tag}.height=${v}`); if (!(c.w > 0 && c.h > 0) && v > 0 && c.w > 0) allocs++; c.h = v; } });
  c.getContext = () => ctx || null;
  return c;
}
let scratchCtx = null;
global.document.createElement = (t) => (t === 'canvas' ? canvas('scratch', scratchCtx) : new HTMLElementStub());
const W = 600, H = 400;
const mk = () => {
  const o = new Card();
  let connected = true;
  Object.defineProperty(o, 'isConnected', { get: () => connected, configurable: true });
  o.setConnected = (v) => { connected = v; };
  o.classList = { remove() {}, add() {}, contains: () => false, toggle() {} };
  o.shadowRoot = { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
  o._els = {};
  o._config = { entities: [], positions: {}, light_field: { quality: 'low', max_pixels: 2.6e6 } };
  return o;
};
const held = (o) => !!(o._fieldScratch && o._fieldScratch.width > 0 && o._fieldScratch.height > 0);
const need = (o) => { if (typeof o._fieldScratchCanvas !== 'function') throw new Error('this build keeps no scratch canvas (_fieldScratchCanvas)'); };

section('K0', () => {
  eq('K0 the limits: 30 s while visible; 2 s, the guard for an idle check that finds the page hidden',
    [Card.FIELD_SCRATCH_IDLE_MS, Card.FIELD_SCRATCH_HIDDEN_MS], [30000, 2000]);
});
section('K1', () => {
  hide(false); const o = mk(); need(o);
  o._fieldScratchCanvas(W, H);
  advance(29999); const a = held(o);
  advance(1); const b = held(o);
  eq('K1 visible: held at 29.999 s, released at 30 s, no timer left', [a, b, o._fieldScratchTimer], [true, false, null]);
  o._fieldScratchCanvas(W, H); advance(20000);
  o._fieldScratchCanvas(W, H); const pending = timers.length;
  advance(10000); const c = held(o);           // 30 s after the first use, 10 s after the second
  advance(19999); const d = held(o);
  advance(1); const e = held(o);
  eq('K1 a use at +20 s moves the release to +50 s, with one timer pending (not one per repaint)',
    [pending, c, d, e], [1, true, true, false]);
});
section('K2', () => {
  // A wall tablet: a partial repaint every 5 s, ten of them.
  hide(false); const o = mk(); need(o);
  allocs = 0;
  const before = [];
  for (let i = 0; i < 10; i++) { before.push(held(o)); o._fieldScratchCanvas(W, H); advance(5000); }
  eq('K2 updates 5 s apart: the scratch is allocated once and kept between them',
    [allocs, before.filter(Boolean).length, held(o)], [1, 9, true]);
  o._releaseFieldScratch();
});
section('K3', () => {
  // The guard, driven by hand: the card itself runs no partial repaint while hidden (K9).
  hide(true); const o = mk(); need(o);
  o._fieldScratchCanvas(W, H);
  advance(1999); const a = held(o);
  advance(1); const b = held(o);
  eq('K3 a scratch used while hidden (by hand): held at 1.999 s, released at 2 s', [a, b], [true, false]);
  o._fieldScratchCanvas(W, H);                 // hidden again
  advance(1000); hide(false);                  // shown before its 2 s check
  advance(1000); const c = held(o);            // the check re-arms for the visible limit
  advance(30000 - 2000 - 1); const d = held(o);
  advance(1); const e = held(o);
  eq('K3 shown again before that check: kept to 30 s after the use', [c, d, e], [true, true, false]);
});
section('K4', () => {
  // The REAL visibilitychange handler, as connectedCallback installs it.
  hide(false); const o = mk(); need(o);
  const calls = [];
  for (const m of ['_cancelActiveInteractions', '_refreshEntityIcons', '_updateAllGlows', '_requestLightFieldDraw']) o[m] = () => calls.push(m);
  o._isInsideEditorPreview = () => false;
  o._installCanvasObserver = () => {};
  o._repaintCanvasLayers = () => {};
  o._syncGridVisibility = () => {};
  o.connectedCallback();
  o._fieldScratchCanvas(W, H);
  advance(500);
  hide(true); o._boundVisibilityChange();
  eq('K4 the page hides: the scratch goes at once, no timer left', [held(o), o._fieldScratchTimer == null, timers.length], [false, true, 0]);
  const gen = o._fieldGen || 0;
  calls.length = 0;
  hide(false); o._boundVisibilityChange();
  eq('K4 shown again: the next field draw is a full repaint (_fieldGen bumped) and one is requested',
    [(o._fieldGen || 0) - gen, calls.includes('_requestLightFieldDraw')], [1, true]);
});
section('K5', () => {
  hide(false); const o = mk(); need(o);
  o._els = { lightField: canvas('field') };
  o._fieldScratchCanvas(W, H);
  o.setConnected(false);
  o.disconnectedCallback();
  eq('K5 disconnectedCallback: the scratch is zeroed and its timer cleared', [held(o), o._fieldScratchTimer == null, timers.length], [false, true, 0]);
});
section('K6', () => {
  hide(false); const o = mk(); need(o);
  const field = canvas('field'); field.w = W; field.h = H;
  o._els = { lightField: field };
  o._fieldScratchCanvas(W, H);
  LOG.length = 0;
  o._sizeFieldCanvas(field, { width: W, height: H });          // the same size: nothing
  const same = LOG.slice(), keptSame = held(o);
  const gen = o._fieldGen || 0;
  o._sizeFieldCanvas(field, { width: 700, height: 450 });
  eq('K6 the same size: no write, the scratch kept', [same, keptSame], [[], true]);
  eq('K6 a resize: the scratch is zeroed FIRST, then the field\'s width and height, then a full repaint',
    [LOG, (o._fieldGen || 0) - gen], [['scratch.width=0', 'scratch.height=0', 'field.width=700', 'field.height=450'], 1]);
  o._fieldScratchCanvas(700, 450);
  const other = canvas('editor'); LOG.length = 0;
  o._sizeFieldCanvas(other, { width: 900, height: 500 });     // the wall editor's canvas, not the in-card field
  eq('K6 sizing another canvas (the editor\'s) keeps the scratch', [LOG, held(o)], [['editor.width=900', 'editor.height=500'], true]);
  o._releaseFieldScratch();
});

// ---- the repaint itself ----
function ctx2d(tag, log) {
  let st = { m: [1, 0, 0, 1, 0, 0], clip: null, gco: 'source-over' };
  const stack = [];
  let p = [];
  const dev = (x, y) => [st.m[0] * x + st.m[2] * y + st.m[4], st.m[1] * x + st.m[3] * y + st.m[5]];
  const c = {
    state: () => ({ m: st.m.slice(), clip: st.clip, gco: st.gco }),
    save() { stack.push({ ...st, m: st.m.slice() }); },
    restore() { if (stack.length) st = stack.pop(); },
    setTransform(a, b, cc, d, e, f) { st.m = [a, b, cc, d, e, f]; },
    resetTransform() { st.m = [1, 0, 0, 1, 0, 0]; },
    beginPath() { p = []; },
    rect(x, y, w, h) { p.push([...dev(x, y), ...dev(x + w, y + h)]); },
    clip() { st.clip = JSON.stringify(p); },
    clearRect(x, y, w, h) { log.push({ op: 'clearRect', on: tag, box: [...dev(x, y), ...dev(x + w, y + h)], clip: st.clip }); },
    drawImage(img, ...a) { log.push({ op: 'drawImage', on: tag, from: img.tag, a, m: st.m.slice(), clip: st.clip }); },
    isContextLost: () => false,
    depth: () => stack.length,
  };
  Object.defineProperty(c, 'globalCompositeOperation', { get: () => st.gco, set: (v) => { st.gco = v; } });
  return c;
}
section('K7', () => {
  hide(false); const o = mk(); need(o);
  if (typeof o._paintFieldRegion !== 'function') throw new Error('this build has no partial repaint (_paintFieldRegion)');
  const ops = [];
  scratchCtx = ctx2d('scratch', ops);
  const fctx = ctx2d('field', ops);
  const cv = canvas('field', fctx); cv.w = 1000; cv.h = 600;
  o._els = { lightField: cv };
  o._fillFieldPolygon = (c, em, poly, rgb, alpha, slot) => ops.push({ op: 'fill', on: c === scratchCtx ? 'scratch' : 'field', slot, ...c.state() });
  o._drawFieldWalls = (c, rect, style) => ops.push({ op: 'walls', on: c === scratchCtx ? 'scratch' : 'field', style, ...c.state() });
  const DPR = 1.5, DIRTY = [50, 50, 120, 120];
  const fill = (slot, bb) => ({ slot, bb, em: {}, poly: [], rgb: { r: 1, g: 2, b: 3 }, alpha: 1 });
  const fills = [fill('a', [0, 0, 100, 100]), fill('far', [500, 500, 600, 600]), fill('b', [80, 80, 300, 300]), fill('big', [400, 0, 1000, 600])];
  const painted = o._paintFieldRegion(fctx, cv, DPR, { width: 1000 / DPR, height: 600 / DPR }, fills, DIRTY, 'lighter', '#123');
  const clipRect = JSON.stringify([[50, 50, 120, 120]]);
  const on = (t) => ops.filter((x) => x.on === t);
  eq('K7 a small change repaints partially, on a scratch the size of the field',
    [painted, o._fieldScratch && [o._fieldScratch.width, o._fieldScratch.height]], [true, [1000, 600]]);
  eq('K7 the scratch: the rectangle cleared first, at identity, unclipped',
    on('scratch')[0], { op: 'clearRect', on: 'scratch', box: [50, 50, 120, 120], clip: null });
  eq('K7 the fills meeting the rectangle, in order, each CLIPPED to exactly the rectangle, in CSS px at the dpr, lighter',
    ops.filter((x) => x.op === 'fill').map((x) => [x.slot, x.clip === clipRect, x.m, x.gco]),
    [['a', true, [DPR, 0, 0, DPR, 0, 0], 'lighter'], ['b', true, [DPR, 0, 0, DPR, 0, 0], 'lighter']]);
  eq('K7 the walls after them, NOT clipped, source-over, in the colour the field resolved',
    ops.filter((x) => x.op === 'walls').map((x) => [x.on, x.clip, x.gco, x.style]), [['scratch', null, 'source-over', '#123']]);
  eq('K7 the field: the rectangle cleared and copied from the scratch 1:1, nothing else',
    on('field').map((x) => (x.op === 'clearRect' ? [x.op, x.box, x.clip] : [x.op, x.from, x.a, x.m, x.clip])),
    [['clearRect', [50, 50, 120, 120], null], ['drawImage', 'scratch', [50, 50, 70, 70, 50, 50, 70, 70], [1, 0, 0, 1, 0, 0], null]]);
  o._releaseFieldScratch();
  scratchCtx = null;
});
section('K8', () => {
  // No fill is known to throw; one is made to here. The scratch is KEPT between repaints, so a
  // clip (and the save under it) left on its context by a throw would put the next repaint's
  // clear and walls under the old rectangle, and its copy would carry stale pixels from outside it.
  hide(false); const o = mk(); need(o);
  if (typeof o._paintFieldRegion !== 'function') throw new Error('this build has no partial repaint (_paintFieldRegion)');
  const ops = [];
  scratchCtx = ctx2d('scratch', ops);
  const fctx = ctx2d('field', ops);
  const cv = canvas('field', fctx); cv.w = 1000; cv.h = 600;
  o._els = { lightField: cv };
  let calls = 0, boom = 2;
  o._fillFieldPolygon = (c, em, poly, rgb, alpha, slot) => {
    if (++calls === boom) throw new Error('injected fill fault');
    ops.push({ op: 'fill', on: c === scratchCtx ? 'scratch' : 'field', slot, ...c.state() });
  };
  o._drawFieldWalls = (c, rect, style) => ops.push({ op: 'walls', on: c === scratchCtx ? 'scratch' : 'field', style, ...c.state() });
  const DPR = 1.5, RECT = { width: 1000 / DPR, height: 600 / DPR };
  const fill = (slot, bb) => ({ slot, bb, em: {}, poly: [], rgb: { r: 1, g: 2, b: 3 }, alpha: 1 });
  const fills = [fill('a', [0, 0, 100, 100]), fill('b', [80, 80, 300, 300]), fill('big', [400, 0, 1000, 600])];
  let threw = null;
  try { o._paintFieldRegion(fctx, cv, DPR, RECT, fills, [50, 50, 120, 120], 'lighter', '#123'); } catch (e) { threw = e && e.message; }
  eq('K8 a fill that throws mid-region (the 2nd of 2, before its own save): the error still reaches the caller, and the kept scratch is left with no save and no clip',
    [threw, scratchCtx.depth(), scratchCtx.state().clip], ['injected fill fault', 0, null]);
  ops.length = 0; boom = 0;
  const painted = o._paintFieldRegion(fctx, cv, DPR, RECT, fills, [200, 200, 260, 240], 'lighter', '#123');
  const sops = ops.filter((x) => x.on === 'scratch');
  eq('K8 the next partial repaint: its clear and walls unclipped, its fill clipped to ITS rectangle, nothing left saved',
    [painted, sops.filter((x) => x.op !== 'fill').map((x) => [x.op, x.clip]),
      sops.filter((x) => x.op === 'fill').map((x) => [x.slot, x.clip]), scratchCtx.depth()],
    [true, [['clearRect', null], ['walls', null]], [['b', JSON.stringify([[200, 200, 260, 240]])]], 0]);
  o._releaseFieldScratch();
  scratchCtx = null;
});

// ---- a hidden page: the REAL draw path, on a synthetic plan ----
// 12 lights in a 4x3 grid on a 400x300 plan at dpr 1.5, three walls, one of them a door. Every
// call on the field's and the scratch's contexts is logged, in order; the fill and wall painters
// are recorded with what they were given. A "fresh card" is a second card on the same config,
// drawing the same states once: a first draw repaints in full in every build, so it is the
// full repaint for that state.
function rec2d(tag, log) {
  let st = { m: [1, 0, 0, 1, 0, 0], clip: null, gco: 'source-over', stroke: '#000000' };
  const stack = [];
  let p = [];
  const dev = (x, y) => [st.m[0] * x + st.m[2] * y + st.m[4], st.m[1] * x + st.m[3] * y + st.m[5]];
  const c = {
    state: () => ({ m: st.m.slice(), clip: st.clip, gco: st.gco }),
    depth: () => stack.length,
    save() { log.push({ on: tag, op: 'save' }); stack.push({ ...st, m: st.m.slice() }); },
    restore() { log.push({ on: tag, op: 'restore' }); if (stack.length) st = stack.pop(); },
    setTransform(a, b, cc, d, e, f) { log.push({ on: tag, op: 'setTransform', a: [a, b, cc, d, e, f] }); st.m = [a, b, cc, d, e, f]; },
    translate(x, y) { log.push({ on: tag, op: 'translate', a: [x, y] }); const m = st.m; st.m = [m[0], m[1], m[2], m[3], m[4] + m[0] * x + m[2] * y, m[5] + m[1] * x + m[3] * y]; },
    beginPath() { p = []; },
    rect(x, y, w, h) { p.push([...dev(x, y), ...dev(x + w, y + h)]); },
    clip() { log.push({ on: tag, op: 'clip', path: JSON.stringify(p) }); st.clip = JSON.stringify(p); },
    clearRect(x, y, w, h) { log.push({ on: tag, op: 'clearRect', box: [...dev(x, y), ...dev(x + w, y + h)], clip: st.clip }); },
    drawImage(img, ...a) { log.push({ on: tag, op: 'drawImage', from: img.tag, a }); },
    isContextLost: () => false,
  };
  Object.defineProperty(c, 'globalCompositeOperation', { get: () => st.gco, set: (v) => { log.push({ on: tag, op: 'gco', v }); st.gco = v; } });
  Object.defineProperty(c, 'strokeStyle', { get: () => st.stroke, set: (v) => { log.push({ on: tag, op: 'strokeStyle', v }); st.stroke = v; } });
  return c;
}
const r6 = (v) => Math.round(v * 1e6) / 1e6;
function planConfig() {
  const entities = [], positions = {};
  for (let i = 0; i < 12; i++) {
    entities.push(`light.l${i}`);
    positions[`light.l${i}`] = { x: 8 + (i % 4) * 25, y: 15 + Math.floor(i / 4) * 30 };
  }
  return { type: 'custom:spatial-light-color-card', entities, positions,
    light_field: { enabled: true, samples: 3, ambient: 0.3, quality: 'high', radius: '7%', show_walls: 'always' },
    glow_walls: [[40, 0, 40, 100], [5, 50, 35, 50], { x1: 45, y1: 50, x2: 95, y2: 50, entity: 'binary_sensor.door' }] };
}
const lamp = (i, b) => ({ entity_id: `light.l${i}`, state: 'on',
  attributes: { brightness: b, rgb_color: [255, 120 + i * 10, 60], color_mode: 'rgb', supported_color_modes: ['rgb'] } });
function planStates() {
  const s = { 'binary_sensor.door': { entity_id: 'binary_sensor.door', state: 'off', attributes: {} } };
  for (let i = 0; i < 12; i++) s[`light.l${i}`] = lamp(i, 200);
  return s;
}
function planCard(tag, ops) {
  const o = new Card();
  o.setConfig(planConfig());
  Object.defineProperty(o, 'isConnected', { get: () => true, configurable: true });
  o.classList = { remove() {}, add() {}, contains: () => false, toggle() {} };
  o.shadowRoot = { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
  const cv = canvas(tag, rec2d(tag, ops));
  cv.addEventListener = () => {};
  o._els = { canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }) }, lightField: cv };
  const on = (c) => (c === scratchCtx ? 'scratch' : tag);
  o._fillFieldPolygon = (c, em, poly, rgb, alpha, slot) => ops.push({ on: on(c), op: 'fill', slot, alpha: r6(alpha),
    rgb: [rgb.r, rgb.g, rgb.b], em: [em.x, em.y, em.sx, em.sy, em.rot].map(r6), n: poly.length, ...c.state() });
  o._drawFieldWalls = (c, rect, style) => ops.push({ on: on(c), op: 'walls', rect: [rect.width, rect.height], style: style || null, ...c.state() });
  o._renderAll = () => {};                      // the first hass's render is not under test
  o._initZigbeeGroupTracking = () => {};
  o.updateLights = function () { this._requestLightFieldDraw(); };   // its last statement, the field's request
  return o;
}
section('K9', () => {
  hide(false);
  Card._canvas2dSupported = true;
  global.devicePixelRatio = 1.5;
  const ops = [];
  scratchCtx = rec2d('scratch', ops);
  const fresh = (states) => {
    const keep = new Set(timers.map((t) => t.id));
    const f = planCard('fresh', ops);
    f._hass = { states };
    const from = ops.length;
    f._renderLightField();
    for (let i = timers.length - 1; i >= 0; i--) if (!keep.has(timers[i].id)) timers.splice(i, 1);
    return ops.splice(from).map(({ on, ...x }) => x);
  };
  const o = planCard('field', ops);
  let S = planStates();
  o.hass = { states: S };
  o._isInsideEditorPreview = () => false;
  o._installCanvasObserver = () => {};
  o._repaintCanvasLayers = () => {};
  o._syncGridVisibility = () => {};
  o._cancelActiveInteractions = () => {};
  o._refreshEntityIcons = () => {};
  o._updateAllGlows = () => {};
  o.connectedCallback();
  o._requestLightFieldDraw();
  // One draw's ops on the main card, and what kind of draw it was.
  const take = () => ops.splice(0).filter((x) => x.on === 'field' || x.on === 'scratch');
  const fieldOps = (d) => d.filter((x) => x.on === 'field').map(({ on, ...x }) => x);
  const kind = (d) => {
    const f = d.filter((x) => x.on === 'field');
    if (!f.length) return 'none';
    if (f.some((x) => x.op === 'drawImage' && x.from === 'scratch')) return 'partial';
    return f.some((x) => x.op === 'clearRect' && x.box[0] === 0 && x.box[1] === 0 && x.box[2] === 600 && x.box[3] === 450) ? 'full' : 'other';
  };
  const same = (d, states) => JSON.stringify(fieldOps(d)) === JSON.stringify(fresh(states));
  const scratchAllocs = () => LOG.filter((s) => /^scratch\.width=[1-9]/.test(s)).length;
  advance(300); take();                                   // the first draw
  LOG.length = 0;
  S = { ...S, 'light.l5': lamp(5, 60) };
  o.hass = { states: S };
  advance(300);
  eq('K9 visible: a one-light update repaints partially, on a scratch (control: the partial path is live on this plan)',
    [kind(take()), scratchAllocs(), held(o)], ['partial', 1, true]);
  hide(true); o._boundVisibilityChange();
  eq('K9 the page hides: the scratch goes at once, its timer with it', [held(o), o._fieldScratchTimer == null], [false, true]);
  LOG.length = 0;
  const kinds = [], asFresh = [];
  for (let i = 0; i < 6; i++) {
    const n = 2 + i;                                      // ONE light per update, a new state object for it
    S = { ...S, [`light.l${n}`]: lamp(n, 40 + i * 30) };
    o.hass = { states: S };
    advance(3000);                                        // no frame while hidden: the 250 ms backstop draws
    const d = take();
    kinds.push(kind(d));
    asFresh.push(same(d, S));
  }
  eq('K9 hidden: six one-light updates 3 s apart, each drawn as a FULL repaint, op for op what a fresh card draws for that state',
    [kinds, asFresh], [Array(6).fill('full'), Array(6).fill(true)]);
  eq('K9 hidden: no scratch is allocated, none is held and no release is pending',
    [scratchAllocs(), held(o), o._fieldScratchTimer == null], [0, false, true]);
  hide(false); o._boundVisibilityChange();
  advance(300);
  const shown = take();
  eq('K9 shown again: the first draw is a full repaint, op for op a fresh card\'s', [kind(shown), same(shown, S)], ['full', true]);
  S = { ...S, 'light.l9': lamp(9, 120) };
  o.hass = { states: S };
  advance(300);
  eq('K9 visible again: the next one-light update is partial again', [kind(take()), held(o)], ['partial', true]);
  if (typeof o._releaseFieldScratch === 'function') o._releaseFieldScratch();
  scratchCtx = null;
  delete global.devicePixelRatio;
});

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} field scratch assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
