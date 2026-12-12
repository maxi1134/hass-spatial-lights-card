// What the light field does after it fails. The field latches off (`_fieldFailed`) when a draw
// throws, and the card shows markers until a setConfig clears the latch.
//
// W1-W3  The WALLS stay. A card that shows its walls (`show_walls: always`, or wall mode) keeps the
//        field canvas after the latch, and it used to keep it BLANK: both draw entry points
//        returned on `_fieldFailed`, so the walls went with the light (249,797 lit pixels to 0 on a
//        projecting card, measured in Chrome). The walls-only branch now runs while latched, with
//        a latch of its own (`_wallsFailed`) and no re-render, so a walls draw that throws stops
//        the drawing instead of looping. setConfig clears both latches.
// V1-V3  A card that projects NO light but shows its walls has no field to fail, so its walls
//        throwing latches the walls directly: no 'light field disabled' warning and no re-render
//        to retry the same throwing draw.
// N1-N2  A canvas with NO 2D context latches through the same catch as any other failure, so the
//        card re-renders (the halos come back) instead of setting the latch and leaving a blank
//        canvas until something else re-renders.
// S1     The catch RELEASES the kept scratch canvas. A fill that throws after its own save() leaves
//        a save and a clip on the scratch (_paintFieldRegion undoes one level, not that one), and
//        the scratch is kept between partial repaints, so the next one would clear and stroke
//        under the old clip. Zeroing its size resets its context.
//
// Runs the SHIPPED card class (the whole file, evaluated with just enough browser stubbed, as the
// other .harness node tests read the shipped file): setConfig, `set hass`, connectedCallback,
// _requestLightFieldDraw (its rAF/timeout and its catch), _renderLightField, _paintFieldRegion,
// _fieldScratchCanvas and _releaseFieldScratch are the real ones, on a synthetic 12-light plan
// with three walls. The fill and wall painters are recorded instead of run, and made to throw
// where a section needs a fault; _renderAll is counted, not run (the DOM is a stub). Canvases
// reset their context when a size is written, as the HTML spec says. Time is a fake clock.
//   node field-failure.test.js [card.js]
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
const section = (name, fn) => {
  timers.length = 0;
  try { fn(); } catch (e) { console.log(`FAIL ${name}: threw ${e && e.message}`); fails++; }
};
const WARN = [];
console.warn = (...a) => WARN.push(a.map((x) => (x && x.message) || String(x)).join(' '));

// A recording 2D context; reset() is what a size write does to a real one.
function rec2d(tag, log) {
  let st, stack, p;
  const reset = () => { st = { m: [1, 0, 0, 1, 0, 0], clip: null, gco: 'source-over', stroke: '#000000' }; stack = []; p = []; };
  reset();
  const dev = (x, y) => [st.m[0] * x + st.m[2] * y + st.m[4], st.m[1] * x + st.m[3] * y + st.m[5]];
  const c = {
    reset,
    state: () => ({ m: st.m.slice(), clip: st.clip, gco: st.gco }),
    depth: () => stack.length,
    save() { log.push({ on: tag, op: 'save' }); stack.push({ ...st, m: st.m.slice() }); },
    restore() { log.push({ on: tag, op: 'restore' }); if (stack.length) st = stack.pop(); },
    setTransform(a, b, cc, d, e, f) { st.m = [a, b, cc, d, e, f]; },
    translate(x, y) { const m = st.m; st.m = [m[0], m[1], m[2], m[3], m[4] + m[0] * x + m[2] * y, m[5] + m[1] * x + m[3] * y]; },
    beginPath() { p = []; },
    rect(x, y, w, h) { p.push([...dev(x, y), ...dev(x + w, y + h)]); },
    clip() { st.clip = JSON.stringify(p); },
    clearRect(x, y, w, h) { log.push({ on: tag, op: 'clearRect', box: [...dev(x, y), ...dev(x + w, y + h)], clip: st.clip }); },
    drawImage(img) { log.push({ on: tag, op: 'drawImage', from: img.tag }); },
    isContextLost: () => false,
  };
  Object.defineProperty(c, 'globalCompositeOperation', { get: () => st.gco, set: (v) => { st.gco = v; } });
  Object.defineProperty(c, 'strokeStyle', { get: () => st.stroke, set: (v) => { st.stroke = v; } });
  return c;
}
function canvas(tag, ctx) {
  const c = { tag, w: 0, h: 0 };
  Object.defineProperty(c, 'width', { get: () => c.w, set: (v) => { c.w = v; if (ctx && ctx.reset) ctx.reset(); } });
  Object.defineProperty(c, 'height', { get: () => c.h, set: (v) => { c.h = v; if (ctx && ctx.reset) ctx.reset(); } });
  c.getContext = () => ctx || null;
  c.addEventListener = () => {};
  return c;
}
let scratchCtx = null;
global.document.createElement = (t) => (t === 'canvas' ? canvas('scratch', scratchCtx) : new HTMLElementStub());

// ---- a synthetic plan: 12 lights in a 4x3 grid on a 400x300 plan, three walls, one a door ----
function planConfig(extra) {
  const entities = [], positions = {};
  for (let i = 0; i < 12; i++) {
    entities.push(`light.l${i}`);
    positions[`light.l${i}`] = { x: 8 + (i % 4) * 25, y: 15 + Math.floor(i / 4) * 30 };
  }
  return Object.assign({ type: 'custom:spatial-light-color-card', entities, positions,
    light_field: { enabled: true, quality: 'high', radius: '7%', show_walls: 'always' },
    glow_walls: [[40, 0, 40, 100], [5, 50, 35, 50], { x1: 45, y1: 50, x2: 95, y2: 50, entity: 'binary_sensor.door' }] }, extra);
}
const lamp = (i, b) => ({ entity_id: `light.l${i}`, state: 'on',
  attributes: { brightness: b, rgb_color: [255, 120 + i * 10, 60], color_mode: 'rgb', supported_color_modes: ['rgb'] } });
function planStates() {
  const s = { 'binary_sensor.door': { entity_id: 'binary_sensor.door', state: 'off', attributes: {} } };
  for (let i = 0; i < 12; i++) s[`light.l${i}`] = lamp(i, 200);
  return s;
}
// A connected card on that plan. `fault` decides when the recorded painters throw.
function planCard(ops, fault, { noContext = false } = {}) {
  const o = new Card();
  o.setConfig(planConfig());
  Object.defineProperty(o, 'isConnected', { get: () => true, configurable: true });
  o.classList = { remove() {}, add() {}, contains: () => false, toggle() {} };
  o.shadowRoot = { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
  const cv = canvas('field', noContext ? null : rec2d('field', ops));
  o._els = { canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }) }, lightField: cv };
  const on = (c) => (c === scratchCtx ? 'scratch' : 'field');
  o._fillFieldPolygon = (c, em, poly, rgb, alpha, slot) => {
    if (fault.fill && fault.fill(c)) throw new Error('injected fill fault');
    ops.push({ on: on(c), op: 'fill', slot });
  };
  o._drawFieldWalls = (c) => {
    if (fault.walls) throw new Error('injected walls fault');
    ops.push({ on: on(c), op: 'walls' });
  };
  o.renders = 0;
  o._renderAll = () => { o.renders++; };       // the DOM is a stub; what matters is THAT it ran
  o._initZigbeeGroupTracking = () => {};
  o.updateLights = function () { this._requestLightFieldDraw(); };   // its last statement, the field's request
  o._isInsideEditorPreview = () => false;
  o._installCanvasObserver = () => {};
  o._repaintCanvasLayers = () => {};
  o._syncGridVisibility = () => {};
  o._cancelActiveInteractions = () => {};
  o._refreshEntityIcons = () => {};
  return o;
}
const take = (ops) => ops.splice(0);
const kinds = (d) => d.map((x) => `${x.on}.${x.op}`).filter((k, i, a) => a.indexOf(k) === i);
Card._canvas2dSupported = true;
global.devicePixelRatio = 1.5;

section('W', () => {
  const ops = [];
  const fault = { fill: () => true, walls: false };            // every fill throws: the field fails on its first draw
  const o = planCard(ops, fault);
  o.hass = { states: planStates() };
  o.connectedCallback();
  o.renders = 0; WARN.length = 0; take(ops);
  o._requestLightFieldDraw();
  advance(300);
  eq('W1 a fill throws: the field latches, the card re-renders once, and says so',
    [o._fieldFailed === true, o.renders, WARN.filter((w) => /light field disabled/.test(w)).length], [true, 1, 1]);
  take(ops);
  // The card still shows its walls (show_walls: always), so it keeps the canvas and asks for draws.
  o._requestLightFieldDraw();
  advance(300);
  const d = take(ops);
  eq('W1 latched: the next draw clears the canvas and draws the WALLS on it (and no light)',
    [kinds(d).includes('field.clearRect'), kinds(d).includes('field.walls'), d.some((x) => x.op === 'fill')], [true, true, false]);
  eq('W1 latched: that draw re-renders nothing', o.renders, 1);
  // Now the walls throw as well.
  fault.walls = true; WARN.length = 0;
  o._requestLightFieldDraw();
  advance(300);
  eq('W2 the walls throw too: their own latch, a warning, and still no re-render',
    [o._wallsFailed === true, WARN.filter((w) => /walls disabled/.test(w)).length, o.renders], [true, 1, 1]);
  take(ops);                                                     // the clear that ran before the walls threw
  o._requestLightFieldDraw();
  const pending = timers.length;
  advance(1000);
  eq('W2 nothing is scheduled after that, so a throwing walls draw cannot loop', [pending, take(ops).length, o.renders], [0, 0, 1]);
  // setConfig clears both latches, and the field paints again.
  fault.fill = () => false; fault.walls = false;
  o.setConfig(planConfig());
  const cleared = [!!o._fieldFailed, !!o._wallsFailed];
  o._requestLightFieldDraw();
  advance(300);
  const d3 = take(ops);
  eq('W3 setConfig clears both latches and the next draw paints the lights and the walls again',
    [cleared, d3.filter((x) => x.op === 'fill').length, kinds(d3).includes('field.walls')], [[false, false], 12, true]);
});

section('V', () => {
  // A card that projects NO light (no light_field.enabled, no glow) but shows its walls: there is
  // no field to fail, so a walls draw that throws is the walls failing. It used to be taken for a
  // field failure first: a 'light field disabled' warning and a re-render, whose retry ran the same
  // throwing draw before the walls latched.
  const ops = [];
  const fault = { fill: () => false, walls: true };
  const o = planCard(ops, fault);
  o.setConfig(planConfig({ light_field: { show_walls: 'always' } }));
  o.hass = { states: planStates() };
  o.connectedCallback();
  eq('V1 control: the card projects nothing and keeps a canvas for its walls', [o._fieldActive, o._fieldCanvasNeeded], [false, true]);
  o.renders = 0; WARN.length = 0; take(ops);
  o._requestLightFieldDraw();
  advance(300);
  eq('V1 its walls draw throws: the walls latch at once -- no field warning, no re-render, one walls warning',
    [o._wallsFailed === true, WARN.filter((w) => /light field disabled/.test(w)).length,
      WARN.filter((w) => /walls disabled/.test(w)).length, o.renders], [true, 0, 1, 0]);
  take(ops);
  o._requestLightFieldDraw();
  const pending = timers.length;
  advance(1000);
  eq('V2 and nothing is drawn or scheduled after that', [pending, take(ops).length, o.renders, WARN.length], [0, 0, 0, 1]);
  fault.walls = false;
  o.setConfig(planConfig({ light_field: { show_walls: 'always' } }));
  const cleared = [!!o._fieldFailed, !!o._wallsFailed];
  o._requestLightFieldDraw();
  advance(300);
  const d = take(ops);
  eq('V3 setConfig clears both latches and the walls draw again (no light: nothing projects)',
    [cleared, kinds(d).includes('field.walls'), d.some((x) => x.op === 'fill')], [[false, false], true, false]);
});

section('N', () => {
  const ops = [];
  const o = planCard(ops, {}, { noContext: true });
  o.hass = { states: planStates() };
  o.connectedCallback();
  o.renders = 0; WARN.length = 0;
  o._requestLightFieldDraw();
  advance(300);
  eq('N1 no 2D context: the field latches AND the card re-renders, through the one catch',
    [o._fieldFailed === true, o.renders, WARN.filter((w) => /light field disabled/.test(w)).length], [true, 1, 1]);
  o._requestLightFieldDraw();
  advance(300);
  o._requestLightFieldDraw();
  const pending = timers.length;
  advance(1000);
  eq('N2 the walls-only draw on that canvas fails the same way: its latch, no second re-render, nothing left scheduled',
    [o._wallsFailed === true, o.renders, pending], [true, 1, 0]);
});

section('S', () => {
  const ops = [];
  scratchCtx = rec2d('scratch', ops);
  // Fills on the SCRATCH save their own state and then throw, once armed.
  const fault = { fill: null, walls: false };
  const o = planCard(ops, fault);
  let S = planStates();
  o.hass = { states: S };
  o.connectedCallback();
  o._requestLightFieldDraw();
  advance(300); take(ops);                                       // the first draw: full
  S = { ...S, 'light.l5': lamp(5, 60) };
  o.hass = { states: S };
  advance(300);
  const control = take(ops);
  eq('S1 control: a one-light update repaints partially, on the kept scratch',
    [control.some((x) => x.on === 'field' && x.op === 'drawImage' && x.from === 'scratch'), !!(o._fieldScratch && o._fieldScratch.width > 0)], [true, true]);
  fault.fill = (c) => { if (c !== scratchCtx) return false; c.save(); return true; };
  S = { ...S, 'light.l6': lamp(6, 40) };
  o.hass = { states: S };
  advance(300);
  eq('S1 a fill that throws after its own save(): the field latches', o._fieldFailed === true, true);
  eq('S1 and the catch has released the scratch (size 0, no idle timer left)',
    [o._fieldScratch ? [o._fieldScratch.width, o._fieldScratch.height] : null, o._fieldScratchTimer == null], [[0, 0], true]);
  const sc = o._fieldScratchCanvas(600, 450);
  const c = sc.getContext('2d');
  eq('S1 so the next partial repaint starts on a clean context: no save, no clip', [c.depth(), c.state().clip], [0, null]);
  o._releaseFieldScratch();
  scratchCtx = null;
});

delete global.devicePixelRatio;
console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} field failure assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
