// Pins what a card does, and what it keeps, while it is OFF the page or in a hidden tab.
//
// A. Updates. HA keeps assigning hass to a card it has REMOVED (hui-card's visibility
//    conditions and screen-size rules detach the element and keep feeding it). A detached card
//    therefore HOLDS updates: `_hass` still becomes the newest, nothing runs, and connecting
//    again applies everything held as ONE update before the canvas layers repaint, so the
//    field draws the same state the markers show. A card in a HIDDEN TAB is still on the page
//    and is NOT held: it applies every update as it always did, and its field draws through
//    the 250 ms backstop with no frame, so whatever reads a background page sees current state.
// B. Caches. Nothing the card caches may be page-wide or outlive the card leaving the page.
//    The solved light-field polygons, their occluder tokens and per-polygon bounds are the
//    card's own, bounded, and dropped wherever the per-slot records always were -- every
//    setConfig and disconnectedCallback among them. Room geometry is one per card, known by
//    CONTENT, so a same-content setConfig keeps it and nothing shares it.
//
// Runs the SHIPPED card class (the whole file, evaluated with just enough browser stubbed, as
// the other .harness node tests read the shipped file) on `new SpatialLightColorCard()`: `set
// hass`, the relevance diff, connectedCallback, disconnectedCallback, _requestLightFieldDraw,
// _roomModel/roomGeometry/roomMembership, _visibilityPolygonCached, _fieldToken,
// _fieldPolyMeta and _invalidateLightField are the real ones. updateLights, _renderAll and
// _repaintCanvasLayers are RECORDED instead of run, and the visibility solver is counted and
// returns a tiny polygon. The walls are a synthetic two-room box. Time is a fake clock.
//   node .harness/offpage-lifecycle.test.js [card.js]
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const SRC = fs.readFileSync(FILE, 'utf8');
// The source checks below read the text; a CRLF checkout must not change what they see.
const TEXT = SRC.replace(/\r\n/g, '\n');

// ---- a fake clock; requestAnimationFrame never fires (a hidden page runs no frames) ----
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
const P = Card.prototype;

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
const kind = (v) => Object.prototype.toString.call(v).slice(8, -1);
const hide = (v) => { global.document.hidden = v; };

// A card the lifecycle can run on: connected or not, with the DOM-side work recorded.
const H = (n) => ({ n, states: { 'light.a': { state: `s${n}` } } });
const nOf = (h) => (h ? h.n : null);
function mk() {
  const o = new Card();
  let connected = true;
  Object.defineProperty(o, 'isConnected', { get: () => connected, configurable: true });
  o.setConnected = (v) => { connected = v; };
  o.classList = { remove() {}, add() {}, contains: () => false, toggle() {} };
  o.shadowRoot = { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
  o._els = {};
  o._config = { entities: ['light.a'], positions: {} };
  o.log = [];
  o.updateLights = function () { this.log.push(['updateLights', nOf(this._hass)]); };
  o._renderAll = function () { this.log.push(['_renderAll', nOf(this._hass)]); };
  o._repaintCanvasLayers = function () { this.log.push(['repaint', nOf(this._hass)]); };
  o._initZigbeeGroupTracking = () => {};
  o._refreshEntityIcons = () => {};
  o._iconsSettled = true;
  o._watchedEntityIds = () => ['light.a'];
  const diff = o._isRelevantHassChange;
  o._isRelevantHassChange = function (a, b) { this.log.push(['diff', nOf(a), nOf(b)]); return diff.call(this, a, b); };
  o._isInsideEditorPreview = () => false;
  o._installCanvasObserver = () => {};
  o._syncGridVisibility = () => {};
  return o;
}
// Off the page and back, through the real callbacks.
const detach = (o) => { o.setConnected(false); o.disconnectedCallback(); };
const attach = (o) => { o.setConnected(true); o.connectedCallback(); };

// ---- A. updates -------------------------------------------------------------------------------
section('A0', () => {
  hide(false); const o = mk(); o.setConnected(false);
  o.hass = H(1);
  eq('A0 the first hass is never held: a detached card renders at once (HA assigns it before appending)',
    [o.log, nOf(o._hass)], [[['_renderAll', 1]], 1]);
});
section('A1', () => {
  hide(false); const o = mk(); o.hass = H(1); o.log.length = 0;
  hide(true);
  o.hass = H(2);
  o.hass = H(3);
  eq('A1 hidden tab, card on the page: every relevant hass runs updateLights at once, diffed from the previous one',
    o.log, [['diff', 1, 2], ['updateLights', 2], ['diff', 2, 3], ['updateLights', 3]]);
  eq('A1 hidden tab: nothing is held', [o._hassShown == null, nOf(o._hass)], [true, 3]);
  hide(false);
});
section('A2', () => {
  hide(false); const o = mk(); o.hass = H(1); o.log.length = 0;
  detach(o);
  o.hass = H(2); o.hass = H(3);
  eq('A2 detached: nothing runs, but _hass is the newest (a service call or a setConfig render sees current state)',
    [o.log, nOf(o._hass)], [[], 3]);
  attach(o);
  eq('A2 reconnected: ONE update, diffed from what the DOM showed to the newest, BEFORE the canvas layers repaint',
    o.log, [['diff', 1, 3], ['updateLights', 3], ['repaint', 3]]);
  o.log.length = 0;
  attach(o);
  eq('A2 a second connect catches up nothing more', o.log, [['repaint', 3]]);
  o.hass = H(4);
  eq('A2 and the next assignment diffs from the newest', o.log.slice(1), [['diff', 3, 4], ['updateLights', 4]]);
});
section('A3', () => {
  hide(false); const o = mk(); o.hass = H(1); o.log.length = 0;
  detach(o); o.hass = H(2);
  o.setConnected(true); o.hass = H(3);        // HA's next assignment lands before the connect's release
  o.connectedCallback();
  eq('A3 HA assigns first after the card is back: one update from the shown hass; the connect adds only its repaint',
    o.log, [['diff', 1, 3], ['updateLights', 3], ['repaint', 3]]);
});
section('A4', () => {
  hide(false); const o = mk(); o.hass = H(1); o.log.length = 0;
  detach(o); o.hass = H(2);
  hide(true);
  attach(o);                                   // re-attached while the tab is hidden
  eq('A4 reconnected in a hidden tab: the held update still lands before the repaint (markers and field agree)',
    o.log, [['diff', 1, 2], ['updateLights', 2], ['repaint', 2]]);
  hide(false);
});
section('A5', () => {
  // A hidden tab's update reaches the field: updateLights ends in _requestLightFieldDraw, and with no
  // frame coming the 250 ms timeout backstop runs the draw, once per request burst.
  hide(true);
  const o = new Card();
  Object.defineProperty(o, '_fieldCanvasNeeded', { get: () => true, configurable: true });
  let draws = 0; o._renderLightField = () => { draws++; };
  o._requestLightFieldDraw();
  o._requestLightFieldDraw();
  advance(249); const before = draws;
  advance(1); const at = draws;
  advance(1000);
  eq('A5 hidden tab: no frame, the backstop draws once at 250 ms', [before, at, draws], [0, 1, 1]);
  hide(false);
});

// ---- B. caches ----------------------------------------------------------------------------
// HEAD's object-valued statics (v1.56.3): settings tables, plus the page-wide image-size cache,
// which predates this rule. Anything else on the class is a page-wide cache: it is shared by
// every card on the dashboard and outlives all of them.
const STATICS = ['CF_PLACEMENT:Object', 'GLOW_FALLOFFS:Array', 'GLOW_SHAPES:Array', 'IMAGE_RENDERING_MODES:Array',
  'LIGHT_FIELD_BLENDS:Array', 'LIGHT_FIELD_PLAN_BLENDS:Array', 'LIGHT_FIELD_QUALITIES:Array', 'RGB_COLOR_MODES:Set',
  'SELECTION_RGB:Array', 'WHITE_RGB:Array', '_imageSizeCache:Map',
  // v1.60.0: ROTATIONS (never read) deleted.
  // v1.59.0: the grouped-entities key table (short key -> legacy map), a constant like GLOW_SHAPES.
  'ENTITY_SETTING_KEYS:Array'];
const objStatics = () => Object.getOwnPropertyNames(Card)
  .filter((n) => n !== 'prototype' && Card[n] && typeof Card[n] === 'object')
  .filter((n) => n !== '_wallEditorSelection')            // the wall editor's carried selection, not a cache
  .map((n) => `${n}:${kind(Card[n])}`);
section('B0', () => {
  eq('B0 at load: no object-valued static beyond HEAD\'s (no page-wide cache)', objStatics().filter((s) => !STATICS.includes(s)), []);
});

// Rooms: a synthetic plan, a box split by one wall at x = w.
const box = (w) => [
  { x1: 2, y1: 2, x2: 98, y2: 2 }, { x1: 98, y1: 2, x2: 98, y2: 98 }, { x1: 98, y1: 98, x2: 2, y2: 98 },
  { x1: 2, y1: 98, x2: 2, y2: 2 }, { x1: w, y1: 2, x2: w, y2: 98 },
];
let cuts = 0;
const realGeom = Card.roomGeometry;
function roomCard(wallX) {
  const o = new Card();
  o._config = { room_tap: true, aspect_ratio: { w: 2, h: 1 }, glow_walls: box(wallX), room_dividers: [],
    entities: ['light.l', 'light.r'], positions: { 'light.l': { x: 20, y: 50 }, 'light.r': { x: 80, y: 50 } } };
  o._isSelectableEntity = () => true;
  o._isGroupExempt = () => false;
  return o;
}
section('B1', () => {
  Card.roomGeometry = function (...a) { cuts++; return realGeom.apply(this, a); };
  try {
    cuts = 0;
    const a = roomCard(50);
    const m1 = a._roomModel(true);
    eq('B1 the synthetic plan has two rooms', m1 && m1.rooms.length, 2);
    a._config.glow_walls = box(50); a._config.room_dividers = [];      // a setConfig: new arrays, same content
    const m2 = a._roomModel(true);
    eq('B1 a same-content setConfig keeps the card\'s geometry (one cut, the same object)', [cuts, m2.geom === m1.geom], [1, true]);
    a._config.glow_walls = box(40);                                     // a real change
    const c0 = cuts;
    const m3 = a._roomModel(true);
    eq('B1 changed walls cut once more and REPLACE the one geometry the card keeps',
      [cuts - c0, m3.geom !== m1.geom, a._roomCache.geom === m3.geom], [1, true, true]);
    cuts = 0;
    const b = roomCard(30), c = roomCard(70);
    for (let i = 0; i < 4; i++) { b._roomModel(true); c._roomModel(true); }
    eq('B1 two cards with different walls, refreshed alternately: one cut each, no thrash', cuts, 2);
    cuts = 0;
    const d = roomCard(60), e = roomCard(60);
    const gd = d._roomModel(true).geom, ge = e._roomModel(true).geom;
    eq('B1 two cards on the same walls each cut their own geometry (nothing shared)', [cuts, gd !== ge], [2, true]);
  } finally { Card.roomGeometry = realGeom; }
});

// Light-field polygons.
const polyCard = () => {
  const o = new Card();
  o.solves = 0;
  o._computeVisibilityPolygon = function () { this.solves++; return [0, 0, 1, 0, 0, 1]; };
  return o;
};
const em = (x, y) => ({ x, y, sx: 50, sy: 40, rot: 0.25, shape: 'round', fpSig: 'r', disc: true });
const occOf = (o, walls) => ({ token: o._fieldToken(walls), segs: [], doors: [] });
section('B2', () => {
  const a = polyCard(), b = polyCard();
  const occA = occOf(a, 'walls-1'), occB = occOf(b, 'walls-1');
  a._visibilityPolygonCached(em(100, 100), occA, 's0');
  a._visibilityPolygonCached(em(100, 100), occA, 's1');               // another slot, same content: a hit
  b._visibilityPolygonCached(em(100, 100), occB, 's0');
  eq('B2 within a card the store is content-keyed (a second slot hits); a second card solves its own',
    [a.solves, b.solves], [1, 1]);
  const poly = a._fieldPolys.values().next().value;
  const meta = a._fieldPolyMeta(poly);
  eq('B2 the store, token table, slot records and polygon bounds are the card\'s own',
    [kind(a._fieldPolys), kind(a._fieldTokens), kind(a._visPolyCache), kind(a._fieldPolyInfo), !!meta,
      a._fieldPolys !== b._fieldPolys, a._fieldTokens !== b._fieldTokens],
    ['Map', 'Map', 'Map', 'WeakMap', true, true, true]);
});
section('B3', () => {
  const c = polyCard(); const occ = occOf(c, 'w');
  for (let i = 0; i < 2100; i++) c._visibilityPolygonCached(em(i, 7), occ, `s${i}`);
  const size = c._fieldPolys.size;
  const s0 = c.solves;
  c._visibilityPolygonCached(em(2099, 7), occ, 'again');              // the newest: still a hit
  const hitNewest = c.solves === s0;
  c._visibilityPolygonCached(em(0, 7), occ, 'old');                   // the oldest: evicted, solved again
  eq('B3 the polygon store is bounded (2048) and least-recently-used goes first',
    [size, hitNewest, c.solves - s0], [2048, true, 1]);
  const t = polyCard();
  const first = t._fieldToken('first');
  for (let i = 0; i < 200; i++) t._fieldToken(`c${i}`);
  const again = t._fieldToken('first');
  eq('B3 the token table stays within 64 and a token is never reused (same content re-interned gets a new one)',
    [t._fieldTokens.size <= 64, again !== first], [true, true]);
  const s = polyCard(); const occS = occOf(s, 'w');
  let peak = 0;
  for (let i = 0; i < 9000; i++) { s._visibilityPolygonCached(em(i % 50, 3), occS, `slot${i}`); peak = Math.max(peak, s._visPolyCache.size); }
  eq('B3 the per-slot records stay bounded (HEAD\'s rule: emptied past 4096)', peak <= 4097, true);
});
const filled = () => {
  const o = polyCard(); const occ = occOf(o, 'w');
  for (let i = 0; i < 10; i++) o._visibilityPolygonCached(em(i, 1), occ, `s${i}`);
  o._fieldPolyMeta(o._fieldPolys.values().next().value);
  return o;
};
const left = (o) => [o._visPolyCache ? o._visPolyCache.size : 0, o._fieldPolys ? o._fieldPolys.size : 0,
  o._fieldTokens ? o._fieldTokens.size : 0, o._fieldPolyInfo || null];
section('B4', () => {
  const o = filled(); o._requestLightFieldDraw = () => {}; o._config = { light_field: {} };
  o._invalidateLightField();
  eq('B4 setConfig (_invalidateLightField) drops every level: slot records, store, tokens, bounds', left(o), [0, 0, 0, null]);
});
section('B5', () => {
  const o = filled(); o._fieldPrev = { fills: [] };
  o.setConnected = () => {};
  Object.defineProperty(o, 'isConnected', { get: () => false, configurable: true });
  o.classList = { remove() {}, add() {}, contains: () => false };
  o.shadowRoot = { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
  o._els = {}; o._config = { positions: {}, entities: [] };
  o.disconnectedCallback();
  eq('B5 disconnectedCallback: no polygon, token, bound or last-draw fill is left on the card',
    [...left(o), o._fieldPrev], [0, 0, 0, null, null]);
});
section('B6', () => {
  // Every place that empties the per-slot records (HEAD's six: setConfig, a canvas-box change, the
  // editor's light drag, add, remove, disconnect) must take the store, tokens and bounds with them,
  // so a card never holds polygons its current layout no longer uses.
  const s = TEXT.indexOf('  _dropFieldPolys() {');
  const body = s < 0 ? '' : TEXT.slice(s, TEXT.indexOf('\n  }\n', s));
  // The method each `this._visPolyCache.clear()` (comment lines aside) sits in.
  const owners = [];
  const lines = TEXT.split('\n');
  let member = null;
  for (const ln of lines) {
    const m = /^  (?:static |async |get |set )*([\w$]+)\s*\(/.exec(ln);
    if (m && !/^\s*\/\//.test(ln)) member = m[1];
    if (/this\._visPolyCache\.clear\(\)/.test(ln) && !/^\s*(\/\/|\*)/.test(ln)) owners.push(member);
  }
  eq('B6 _dropFieldPolys exists and empties all four levels (source)',
    [s >= 0, /_visPolyCache[^\n]*clear\(\)/.test(body), /_fieldPolys[^\n]*clear\(\)/.test(body), /_fieldTokens[^\n]*clear\(\)/.test(body), /_fieldPolyInfo = null/.test(body)],
    [true, true, true, true, true]);
  eq('B6 nothing empties the slot records on its own: every this._visPolyCache.clear() is in _dropFieldPolys (source)',
    [...new Set(owners)], ['_dropFieldPolys']);
});
section('B7', () => {
  eq('B7 after everything above: still no object-valued static beyond HEAD\'s (none was added lazily)',
    objStatics().filter((s) => !STATICS.includes(s)), []);
  eq('B7 and the one HEAD static cache holds nothing these cards put there', Card._imageSizeCache.size, 0);
});

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} off-page lifecycle assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
