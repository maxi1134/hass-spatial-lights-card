// Pins `default_selection` (CLAUDE.md §4b): what a card selects by itself when the map opens.
//
// A wall tablet should open the light map with ITS room selected. The value is an area (id or
// name), light ids, or a Home Assistant template rendered server-side through `render_template`,
// with variables the card computes -- among them the Kiosk Satellite tablet's own HA area. The
// default is applied when the map opens (first attach, and a re-attach after the view was left),
// after `default_selection_idle` seconds with nobody touching the card, and when the template's
// result changes while nobody has changed the selection since the default was last applied.
//
//   D1  normalizers: the value (string, number, list, template), the idle clamp, the tokens
//   D2  resolver: area id, name (any case) and alias, id beats name; with room_tap an area
//       selects the room(s) named after it (primary, else secondary; two rooms union); without
//       room_tap, or with no such room, the plan's lights in that area (entity area, else
//       device area), exempt and non-selectable left out; light ids (exempt kept, unknown
//       ignored); mixed lists; not ready without registries or a room model
//   D3  the same selection a room TAP makes: selection, covered rooms, `_lastRoomTap.key`, the
//       announcement; a one-light room outlines; the next tap clears instead of repeating
//   D4  the state machine on a fake clock: first open after the paint, waiting for registries,
//       a same-task move keeps the user's selection, a re-attach after navigating away
//       (or a detach of 10 s or more) re-applies inside the attach task, an open dropped after a user change, idle return (expiry, pushed out by
//       activity, deferred by a gesture, restores a cleared selection), 0 = never, none in the
//       editor preview, Kiosk Satellite screensaver wake = open
//   D5  template result changes: followed when untouched, not when touched, the latest result
//       used by the next idle return and re-attach
//   D6  the render_template subscription: params and variables, the generation guard, unsub on
//       disconnect / setConfig, renewed when the variables change and not when they do not, a
//       plain value sends nothing, errors warned once
//   D7  Kiosk Satellite identity: name / name_by_user / case / IP fallback, the manufacturer
//       filter against a same-named decoy, ambiguity, no area, one probe for two cards, timeout
//       then a late answer, one retry on null, absent app, waiting for hass.devices
//   D8  cost: 200 irrelevant hass updates resolve nothing and schedule nothing; hass.states is a
//       Proxy whose ownKeys trap throws, so any enumeration fails the run
//   D9  editor rows: placement, display of a list, delete at default, idle clamp, config-changed
//   D0  a card WITHOUT the option: no feature code runs past setConfig's guard, no
//       render_template message, no host listener; with a baseline file (argv[3]) its whole
//       lifecycle trace (listeners, timers, frames, messages, render log) equals the baseline's
//
// Runs the SHIPPED file (whole, evaluated with just enough browser stubbed). connectedCallback,
// disconnectedCallback, set hass, setConfig, the room model and room-tap commit are the real
// ones; DOM-heavy leaves (updateLights, _renderAll, the field and the panel placement) are
// recorded instead. Synthetic ids only.
//   node default-selection.test.js [card.js] [baseline.js]
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const BASE = process.argv[3] || null;
const SRC = fs.readFileSync(FILE, 'utf8');
const TEXT = SRC.replace(/\r\n/g, '\n');

// ---- a fake clock: timers and frames (a frame is a 16 ms timer) ----
const realImmediate = setImmediate;
let NOW = 1e6, seq = 0;
let timers = [];
const counts = { timeout: 0, raf: 0 };
global.setTimeout = (fn, ms) => { counts.timeout++; const id = ++seq; timers.push({ id, at: NOW + Math.max(0, +ms || 0), fn }); return id; };
global.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
global.requestAnimationFrame = (fn) => { counts.raf++; const id = ++seq; timers.push({ id, at: NOW + 16, fn: () => fn(NOW) }); return id; };
global.cancelAnimationFrame = (id) => { timers = timers.filter((t) => t.id !== id); };
Date.now = () => NOW;
Object.defineProperty(globalThis, 'performance', { value: { now: () => NOW }, configurable: true, writable: true });
const flush = () => new Promise((r) => realImmediate(r));
async function run(ms) {
  const end = NOW + ms;
  await flush();
  for (;;) {
    timers.sort((a, b) => a.at - b.at || a.id - b.id);
    if (!timers.length || timers[0].at > end) break;
    const t = timers.shift();
    NOW = Math.max(NOW, t.at);
    t.fn();
    await flush();
  }
  NOW = end;
  await flush();
}

// ---- just enough browser ----
const winL = [], docL = [];
const evTarget = (store) => ({
  add: (type, fn, o) => store.push({ type, fn, o }),
  remove: (type, fn) => { const i = store.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) store.splice(i, 1); },
});
class HTMLElementStub {
  attachShadow() { return { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }; }
  addEventListener() {} removeEventListener() {} dispatchEvent() { return true; }
  setAttribute() {} getAttribute() { return null; } remove() {}
  appendChild(c) { return c; }
}
global.HTMLElement = HTMLElementStub;
global.customElements = { define() {}, get() { return undefined; }, whenDefined: () => Promise.resolve() };
global.window = global;
const W = evTarget(winL), D = evTarget(docL);
global.addEventListener = W.add;
global.removeEventListener = W.remove;
global.dispatchEvent = (ev) => { winL.filter((l) => l.type === ev.type).forEach((l) => l.fn(ev)); return true; };
global.document = {
  createElement: () => new HTMLElementStub(), addEventListener: D.add, removeEventListener: D.remove,
  hidden: false, body: new HTMLElementStub(),
};
try { global.navigator = { userAgent: 'node' }; } catch (_) { /* read-only on newer node */ }
global.customCards = [];
global.Image = class { set src(_) { if (this.onerror) this.onerror(); } };
global.ResizeObserver = class { observe() {} disconnect() {} };
global.devicePixelRatio = 1;
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.location = { search: '' };

const warns = [], infos = [];
const info0 = console.info, warn0 = console.warn;
console.info = () => {};
const load = (file) => new Function(`${fs.readFileSync(file, 'utf8')}\nreturn { card: SpatialLightColorCard, editor: SpatialLightColorCardEditor };`)();
const { card: Card, editor: Editor } = load(FILE);
const Baseline = BASE ? load(BASE).card : null;
console.info = (...a) => infos.push(a.join(' '));
console.warn = (...a) => warns.push(a.join(' '));

let fails = 0, oks = 0;
const results = [];
const check = async (name, fn) => {
  timers = [];
  try { await fn(); oks++; results.push(`  ok  ${name}`); }
  catch (e) { fails++; results.push(`  FAIL ${name}\n       ${String(e && e.message || e).split('\n').slice(0, 6).join('\n       ')}`); }
};
const same = (got, want, msg) => assert.deepStrictEqual(got, want, msg);
const sorted = (s) => [...s].sort();
const clone = (o) => JSON.parse(JSON.stringify(o));
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };

// ---- the synthetic plan: 2:1, four rooms cut by full-height walls ----
//   A (x 5-30)  kitchen x3 + nook x1          caption "Kitchen"
//   B (30-55)   den lamp + a door sensor      caption "Den Room" (a one-light room)
//   C (55-75)   loft x2 + study x1 + exempt UV caption "Loft + Study Corner"
//   D (75-95)   pantry light, area kitchen    caption "Kitchen"
const WALLS = [
  { x1: 5, y1: 5, x2: 95, y2: 5 }, { x1: 95, y1: 5, x2: 95, y2: 95 },
  { x1: 95, y1: 95, x2: 5, y2: 95 }, { x1: 5, y1: 95, x2: 5, y2: 5 },
  { x1: 30, y1: 5, x2: 30, y2: 95 }, { x1: 55, y1: 5, x2: 55, y2: 95 }, { x1: 75, y1: 5, x2: 75, y2: 95 },
];
const POS = {
  'light.kitchen_main': { x: 12, y: 25 }, 'light.kitchen_strip': { x: 24, y: 25 },
  'light.kitchen_spot': { x: 12, y: 75 }, 'light.nook_lamp': { x: 24, y: 75 },
  'light.den_lamp': { x: 42, y: 50 }, 'binary_sensor.den_door': { x: 42, y: 80 },
  'light.loft_lamp': { x: 60, y: 30 }, 'light.loft_ceiling': { x: 70, y: 30 },
  'light.study_desk': { x: 65, y: 55 }, 'light.uv_lamp': { x: 65, y: 80 },
  'light.pantry_light': { x: 85, y: 50 },
};
const IDS = Object.keys(POS);
const AREA_OF = {
  'light.kitchen_main': 'kitchen', 'light.kitchen_strip': null, 'light.kitchen_spot': 'kitchen',
  'light.nook_lamp': 'nook', 'light.den_lamp': 'den', 'binary_sensor.den_door': 'den',
  'light.loft_lamp': 'loft', 'light.loft_ceiling': 'loft', 'light.study_desk': 'study',
  'light.uv_lamp': 'loft', 'light.pantry_light': 'kitchen',
};
const AREAS = {
  kitchen: { area_id: 'kitchen', name: 'Kitchen', aliases: [] },
  den: { area_id: 'den', name: 'Den Room', aliases: ['snug'] },
  loft: { area_id: 'loft', name: 'Loft', aliases: [] },
  study: { area_id: 'study', name: 'Study Corner', aliases: [] },
  nook: { area_id: 'nook', name: 'Breakfast Nook', aliases: [] },
  store: { area_id: 'store', name: 'Storage', aliases: [] },
  store_2: { area_id: 'store_2', name: 'store', aliases: [] },
};
const DEVICES = {
  dev_strip: { id: 'dev_strip', manufacturer: 'Acme', model: 'Strip', name: 'Strip controller', area_id: 'kitchen' },
  dev_a: { id: 'dev_a', manufacturer: 'kiosk_satellite', model: 'bluetooth_proxy', name: 'Panel Alpha', name_by_user: null, area_id: 'den', configuration_url: 'http://10.0.0.21:2324' },
  dev_decoy: { id: 'dev_decoy', manufacturer: 'Kiosk Satellite', model: 'Kiosk Satellite', name: 'Panel Alpha', name_by_user: null, area_id: 'loft' },
  dev_b: { id: 'dev_b', manufacturer: 'kiosk_satellite', model: 'bluetooth_proxy', name: 'Panel Beta', name_by_user: 'Hall Panel', area_id: 'loft' },
  dev_c: { id: 'dev_c', manufacturer: 'kiosk_satellite', model: 'bluetooth_proxy', name: 'Panel Gamma', name_by_user: null, area_id: null },
  dev_d: { id: 'dev_d', manufacturer: 'kiosk_satellite', model: 'bluetooth_proxy', name: 'Panel Twin', name_by_user: null, area_id: 'den', configuration_url: 'http://10.0.0.31:2324' },
  dev_e: { id: 'dev_e', manufacturer: 'kiosk_satellite', model: 'bluetooth_proxy', name: 'Panel Twin', name_by_user: null, area_id: 'kitchen', configuration_url: 'http://10.0.0.32:2324' },
};
const ENTITIES = {};
for (const id of IDS) ENTITIES[id] = { entity_id: id, area_id: AREA_OF[id], device_id: id === 'light.kitchen_strip' ? 'dev_strip' : null };

let enumerated = 0;
function statesOf(tag) {
  const raw = {};
  for (const id of IDS) raw[id] = { entity_id: id, state: 'on', attributes: { friendly_name: id + tag } };
  return new Proxy(raw, { ownKeys() { enumerated++; throw new Error('hass.states was ENUMERATED'); } });
}
// A stub websocket connection: records every subscribeMessage; `manual` holds the subscribe ack.
function connOf({ manual = false, fail = false } = {}) {
  const c = { subs: [] };
  c.subscribeMessage = (cb, msg) => {
    const s = { cb, msg, unsubbed: 0 };
    c.subs.push(s);
    if (fail) return Promise.reject(new Error('unknown command'));
    const unsub = () => { s.unsubbed++; return Promise.resolve(); };
    if (!manual) return Promise.resolve(unsub);
    return new Promise((res) => { s.ack = () => res(unsub); });
  };
  c.live = () => c.subs.filter((s) => !s.unsubbed);
  c.push = (result, i = c.subs.length - 1) => c.subs[i].cb({ result, listeners: {} });
  return c;
}
const USER = { id: 'u1', name: 'Test User' };
function hassOf(over = {}) {
  return Object.assign({
    states: statesOf(''), entities: ENTITIES, devices: DEVICES, areas: AREAS, user: USER,
    connection: connOf(), themes: {}, language: 'en',
  }, over);
}
const PLAN = {
  type: 'custom:spatial-light-color-card', entities: IDS.slice(), positions: POS, aspect_ratio: '2:1',
  glow_walls: WALLS, room_tap: true, group_exempt_overrides: { 'light.uv_lamp': true },
};
const cfgOf = (over = {}) => Object.assign(clone(PLAN), over);

// A card the real lifecycle can run on. DOM-heavy leaves are recorded.
const canvasStub = () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }), classList: { toggle() {}, add() {}, remove() {}, contains: () => false } });
function mk(cfg, { preview = false, K = Card } = {}) {
  const o = new K();
  let connected = false;
  Object.defineProperty(o, 'isConnected', { get: () => connected, configurable: true });
  o.setConnected = (v) => { connected = v; };
  o.classList = { toggle() {}, add() {}, remove() {}, contains: () => false };
  o.hostL = [];
  o.addEventListener = (type, fn, opts) => o.hostL.push({ type, fn, opts });
  o.removeEventListener = (type, fn) => { const i = o.hostL.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) o.hostL.splice(i, 1); };
  o.fire = (type) => o.hostL.filter((l) => l.type === type).forEach((l) => l.fn({ type }));
  Object.defineProperty(o, 'shadowRoot', { value: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null }, configurable: true });
  o._isInsideEditorPreview = () => preview;
  o._installCanvasObserver = () => {};
  o._syncGridVisibility = () => {};
  o._requestLightFieldDraw = () => {};
  o._requestWallEditorDraw = () => {};
  o._placeFloatingControls = () => {};
  o._initZigbeeGroupTracking = () => {};
  o._refreshEntityIcons = () => {};
  o._iconsSettled = true;
  o.log = [];
  o.updateLights = function () { this.log.push(['updateLights', sorted(this._selectedLights).join(',')]); };
  o._noteCanvasRepaint = function () { this.log.push(['repaint', sorted(this._selectedLights).join(',')]); };
  o._announce = function (m) { this.log.push(['announce', m]); };
  // The shipped _renderAll builds the DOM; this one gives the card the two elements the feature
  // reads, then does what the shipped one's LAST statement does (checked against the source below).
  o._renderAll = function () {
    this._els.canvas = canvasStub();
    this.log.push(['render']);
    if (this._ds) this._dsKick();
  };
  o.setConfig(deepFreeze(clone(cfg)));
  return o;
}
const attach = (o) => { o.setConnected(true); o.connectedCallback(); };
const detach = (o) => { o.setConnected(false); o.disconnectedCallback(); };
const selOf = (o) => sorted(o._selectedLights);
const userPicks = (o, ids) => { o._commitSelection(new Set(ids)); };
// The usual HA order: config, hass while detached, then the attach.
function mount(cfg, opts = {}, hass = hassOf()) {
  const o = mk(cfg, opts);
  o.hass = hass;
  attach(o);
  return o;
}
// A navigation: HA's navigate() (and the back button) change the address BEFORE the view comes off
// the page, so the card is detached on the address navigated to and re-attached on its own.
const VIEW = (p) => { global.location = { pathname: p, search: '' }; };
const leave = (o) => { VIEW('/dash/other'); detach(o); };
const comeBack = (o) => { VIEW('/dash/map'); attach(o); };
const roomByArea = (o, areaId) => {
  const model = o._roomModel(true);
  return model.rooms.find((r) => r.selectable.some((id) => AREA_OF[id] === areaId && id !== 'light.nook_lamp'));
};
const KITCHEN5 = ['light.kitchen_main', 'light.kitchen_spot', 'light.kitchen_strip', 'light.nook_lamp', 'light.pantry_light'];
const LOFT3 = ['light.loft_ceiling', 'light.loft_lamp', 'light.study_desk'];

(async () => {
// =====================================================================================
results.push('D1 normalizers');
await check('D1a default_selection: strings trim, blanks are off, numbers become strings, lists keep strings and numbers', () => {
  const N = (v) => Card.normalizeDefaultSelection(v);
  same([N(' kitchen '), N(''), N('   '), N(5), N(NaN), N(undefined), N(null), N(true), N({})],
    ['kitchen', null, null, '5', null, null, null, null, null]);
  same([N(['a', ' b ', '', 3, null, {}, '  ']), N([]), N(['', ' '])], [['a', 'b', '3'], null, null]);
});
await check('D1b a template is {{ }}, {% %} or {# #}; anything else is a plain value', () => {
  const T = (v) => Card.isTemplateString(v);
  same([T('{{ kiosk_area }}'), T('{% if x %}den{% endif %}'), T('{# n #}den'), T('kitchen'), T('a{b}c'), T(['{{ x }}'])],
    [true, true, true, false, false, false]);
});
await check('D1c default_selection_idle: 0 unless positive, then clamped to [MIN 5, 86400]', () => {
  const I = (v) => Card.normalizeSelectionIdle(v);
  same([I(undefined), I(0), I(-5), I('abc'), I(true), I(2), I('60'), I(60), I(99999)], [0, 0, 0, 0, 0, 5, 60, 60, 86400]);
  same([Card.DEFAULT_SELECTION_IDLE_MIN, Card.DEFAULT_SELECTION_IDLE_MAX], [5, 86400]);
});
await check('D1d tokens: a string splits on commas, a list is used as is, a number is one token, anything else is none', () => {
  const K = (v) => Card.defaultSelectionTokens(v);
  same([K('kitchen, light.a ,, den'), K(['kitchen', ' light.a ']), K(12), K(null), K(''), K({ a: 1 }), K([' x ', 3, null, {}])],
    [['kitchen', 'light.a', 'den'], ['kitchen', 'light.a'], ['12'], [], [], [], ['x', '3']]);
});
await check('D1e setConfig normalizes both keys; a template is recognized, a plain value is not', () => {
  const o = mk(cfgOf({ default_selection: ' {{ kiosk_area }} ', default_selection_idle: '45' }));
  same([o._config.default_selection, o._config.default_selection_idle, o._dsTemplate], ['{{ kiosk_area }}', 45, '{{ kiosk_area }}']);
  const p = mk(cfgOf({ default_selection: ['den', 'light.uv_lamp'] }));
  same([p._config.default_selection, p._config.default_selection_idle, p._dsTemplate], [['den', 'light.uv_lamp'], 0, null]);
});

// =====================================================================================
results.push('D2 resolver');
const R = (o, v) => { const r = o._resolveDefaultSelection(v); return r.ready ? { ids: sorted(r.ids), rooms: r.rooms.length, label: r.label } : { ready: false }; };
await check('D2a an area by id, by name in any case, by alias; the room(s) named after it', () => {
  const o = mk(cfgOf()); o._hass = hassOf();
  same(R(o, 'kitchen'), { ids: KITCHEN5, rooms: 2, label: 'Kitchen selected, 5 lights' });
  same(R(o, 'Kitchen').ids, KITCHEN5);
  same(R(o, 'KITCHEN').ids, KITCHEN5);
  same(R(o, 'Den Room'), { ids: ['light.den_lamp'], rooms: 1, label: 'Den Room selected, 1 light, 1 skipped' });
  same(R(o, 'den room').ids, ['light.den_lamp']);
  same(R(o, 'snug').ids, ['light.den_lamp']);
});
await check('D2b an area second in a caption (a third or more) takes that room; a smaller share takes no room and falls back to its own lights', () => {
  const o = mk(cfgOf()); o._hass = hassOf();
  same(R(o, 'study'), { ids: LOFT3, rooms: 1, label: 'Loft + Study Corner selected, 3 lights, 1 skipped' });
  same(R(o, 'loft').ids, LOFT3);
  same(R(o, 'nook'), { ids: ['light.nook_lamp'], rooms: 0, label: 'Breakfast Nook selected, 1 light' });
});
await check('D2c the id beats a name: "store" is the area whose id is store, not the one named store', () => {
  const o = mk(cfgOf()); o._hass = hassOf();
  same([o._areaIdFor('store'), o._areaIdFor('Storage'), o._areaIdFor('store_2'), o._areaIdFor('garage')], ['store', 'store', 'store_2', null]);
  same(R(o, 'store'), { ids: [], rooms: 0, label: 'Storage selected, 0 lights' });
  same(R(o, 'garage').ids, []);
});
await check('D2d without room_tap: the plan\'s lights in the area (entity area, else device area), less exempt and non-selectable', () => {
  const o = mk(cfgOf({ room_tap: false })); o._hass = hassOf();
  same(R(o, 'kitchen'), { ids: ['light.kitchen_main', 'light.kitchen_spot', 'light.kitchen_strip', 'light.pantry_light'], rooms: 0, label: 'Kitchen selected, 4 lights' });
  same(R(o, 'loft').ids, ['light.loft_ceiling', 'light.loft_lamp']);
  same(R(o, 'den').ids, ['light.den_lamp']);
});
await check('D2e light ids: exempt kept (naming wins), unknown and non-selectable ignored; mixed lists union', () => {
  const o = mk(cfgOf()); o._hass = hassOf();
  same(R(o, 'light.uv_lamp, light.den_lamp, light.missing'), { ids: ['light.den_lamp', 'light.uv_lamp'], rooms: 0, label: '2 lights selected' });
  same(R(o, 'binary_sensor.den_door').ids, []);
  same(R(o, ['den', 'light.uv_lamp']), { ids: ['light.den_lamp', 'light.uv_lamp'], rooms: 1, label: '2 lights selected' });
  same(R(o, ['loft', 'den']).ids, ['light.den_lamp', ...LOFT3].sort());
  same(R(o, 12).ids, []);
});
await check('D2f not ready: an area without the registries, or with room_tap and no plan shape; light ids need neither', () => {
  const o = mk(cfgOf()); o._hass = hassOf({ areas: null });
  same(R(o, 'den'), { ready: false });
  same(R(o, 'light.den_lamp').ids, ['light.den_lamp']);
  const p = mk(cfgOf({ aspect_ratio: undefined })); p._hass = hassOf();
  same(R(p, 'den'), { ready: false });
});

// =====================================================================================
results.push('D3 the same selection a room tap makes');
const tapRoom = (o, room, phase = 'tap') => {
  o._roomAtClient = () => room;
  o._ensureRoomPaths = () => {};
  o._armRoomPress({ pointerId: 1, pointerType: 'mouse', clientX: 0, clientY: 0, shiftKey: false });
  const rp = o._roomPress;
  o._roomPress = null;
  o._clearRoomTimers();
  if (phase === 'armed') rp.phase = 'armed';
  o._commitRoomPress(rp);
};
const view = (o) => {
  const model = o._roomModel();
  return { sel: selOf(o), covered: o._coveredRooms(model).rooms.map((r) => r.id).sort(), key: o._lastRoomTap && o._lastRoomTap.key };
};
for (const area of ['den', 'loft']) {
  await check(`D3a "${area}": selection, outline (covered rooms), _lastRoomTap.key and the announcement equal a tap on its room`, () => {
    const t = mk(cfgOf()); t._hass = hassOf();
    tapRoom(t, roomByArea(t, area));
    const d = mk(cfgOf()); d._hass = hassOf();
    d._applyDefaultSelection(d._resolveDefaultSelection(area));
    same(view(d), view(t));
    same(d.log.filter((e) => e[0] === 'announce'), t.log.filter((e) => e[0] === 'announce'));
    same(d._lastRoomTap.t, 0, 't = 0: the next real tap is never a repeat');
  });
}
await check('D3b an area with two rooms = a tap on one plus a hold-add of the other', () => {
  const t = mk(cfgOf()); t._hass = hassOf();
  const model = t._roomModel(true);
  const [ra, rd] = model.rooms.filter((r) => r.selectable.includes('light.kitchen_main') || r.selectable.includes('light.pantry_light'));
  tapRoom(t, ra); tapRoom(t, rd, 'armed');
  const d = mk(cfgOf()); d._hass = hassOf();
  d._applyDefaultSelection(d._resolveDefaultSelection('kitchen'));
  same([view(d).sel, view(d).covered], [view(t).sel, view(t).covered]);
  same(view(d).covered.length, 2);
});
await check('D3c the one-light room outlines (covered) after the default, and a following tap CLEARS it instead of repeating', () => {
  const d = mk(cfgOf()); d._hass = hassOf();
  d._applyDefaultSelection(d._resolveDefaultSelection('den'));
  same(view(d).covered.length, 1);
  tapRoom(d, roomByArea(d, 'den'));
  same(selOf(d), []);
  // control: a REAL tap followed by another within 350 ms is a repeat and keeps it
  const t = mk(cfgOf()); t._hass = hassOf();
  tapRoom(t, roomByArea(t, 'den')); tapRoom(t, roomByArea(t, 'den'));
  same(selOf(t), ['light.den_lamp']);
});
await check('D3d an empty result is no opinion: the selection is left alone', () => {
  const d = mk(cfgOf()); d._hass = hassOf(); d._ds = d._ds || {};
  userPicks(d, ['light.loft_lamp']);
  d._applyDefaultSelection(d._resolveDefaultSelection('garage'));
  same(selOf(d), ['light.loft_lamp']);
});

// =====================================================================================
results.push('D4 when it applies');
await check('D4a first open: nothing inside the attach task (no room model yet), applied after the paint', async () => {
  const o = mount(cfgOf({ default_selection: 'den' }));
  same(selOf(o), []);
  await run(300);
  same(selOf(o), ['light.den_lamp']);
  same(o.log.filter((e) => e[0] === 'announce').pop(), ['announce', 'Den Room selected, 1 light, 1 skipped']);
});
await check('D4b without room_tap the first open applies inside the attach task, before the repaint', () => {
  const o = mount(cfgOf({ room_tap: false, default_selection: 'kitchen' }));
  same(selOf(o), ['light.kitchen_main', 'light.kitchen_spot', 'light.kitchen_strip', 'light.pantry_light']);
  const i = o.log.findIndex((e) => e[0] === 'repaint' && e[1]);
  assert.ok(i >= 0, 'the repaint already saw the default');
});
await check('D4c waits for the registries, then applies', async () => {
  const o = mount(cfgOf({ default_selection: 'den' }), {}, hassOf({ areas: null, entities: null, devices: null }));
  await run(1000);
  same(selOf(o), []);
  o.hass = hassOf();
  await run(300);
  same(selOf(o), ['light.den_lamp']);
});
await check('D4d a same-task move (detach + attach) keeps what the user selected', async () => {
  const o = mount(cfgOf({ default_selection: 'den' }));
  await run(300);
  userPicks(o, ['light.loft_lamp']);
  detach(o); attach(o);
  await run(500);
  same(selOf(o), ['light.loft_lamp']);
});
await check('D4e navigating away and back re-applies SYNCHRONOUSLY, before the repaint', async () => {
  try {
    const o = mount(cfgOf({ default_selection: 'den' }));
    await run(300);
    userPicks(o, ['light.loft_lamp']);
    leave(o);
    await run(2000);
    o.log.length = 0;
    comeBack(o);
    same(selOf(o), ['light.den_lamp']);
    same(o.log.find((e) => e[0] === 'repaint'), ['repaint', 'light.den_lamp']);
  } finally { global.location = { search: '' }; }
});
await check('D4f an open is dropped when the user chose before the default could be resolved', async () => {
  const o = mount(cfgOf({ default_selection: 'den' }), {}, hassOf({ areas: null }));
  await run(300);
  userPicks(o, ['light.loft_lamp']);
  o.hass = hassOf();
  await run(300);
  same(selOf(o), ['light.loft_lamp']);
});
await check('D4g idle: back to the default once nobody touched the card for the idle time; activity pushes it out', async () => {
  const o = mount(cfgOf({ default_selection: 'den', default_selection_idle: 30 }));
  await run(300);
  o.fire('pointerdown'); userPicks(o, ['light.loft_lamp']); o.fire('pointerup');
  await run(20000);
  o.fire('pointerdown'); o.fire('pointerup');           // t = 20 s: pushes the return to 50 s
  await run(29000);
  same(selOf(o), ['light.loft_lamp'], 'still the user\'s at 49 s');
  await run(1500);
  same(selOf(o), ['light.den_lamp'], 'the default at 50.5 s');
});
await check('D4h idle: deferred while a gesture is live, then applied a period later', async () => {
  const o = mount(cfgOf({ default_selection: 'den', default_selection_idle: 10 }));
  await run(300);
  o.fire('pointerdown'); userPicks(o, ['light.loft_lamp']); o.fire('pointerup');
  o._selectionStart = { x: 1, y: 1 };                   // a press on the floor, still down
  await run(10500);
  same(selOf(o), ['light.loft_lamp']);
  o._selectionStart = null;                             // released without an event reaching us
  await run(10500);
  same(selOf(o), ['light.den_lamp']);
});
await check('D4i idle: a cleared selection gets the default back', async () => {
  const o = mount(cfgOf({ default_selection: 'den', default_selection_idle: 10 }));
  await run(300);
  o.fire('pointerdown'); userPicks(o, []); o.fire('pointerup');
  await run(11000);
  same(selOf(o), ['light.den_lamp']);
});
await check('D4j idle 0 (unset) never returns, and arms no timer', async () => {
  const o = mount(cfgOf({ default_selection: 'den' }));
  await run(300);
  o.fire('pointerdown'); userPicks(o, ['light.loft_lamp']); o.fire('pointerup');
  await run(500);
  same([o._ds.idleTimer, timers.length], [null, 0]);
  await run(3600e3);
  same(selOf(o), ['light.loft_lamp']);
});
await check('D4k the editor preview applies on open but never returns on idle', async () => {
  const o = mount(cfgOf({ default_selection: 'den', default_selection_idle: 10 }), { preview: true });
  await run(300);
  same(selOf(o), ['light.den_lamp']);
  o.fire('pointerdown'); userPicks(o, ['light.loft_lamp']); o.fire('pointerup');
  await run(60000);
  same([selOf(o), o._ds.idleTimer], [['light.loft_lamp'], null]);
});
await check('D4l setConfig with the same value keeps the user\'s selection; a changed value is applied', async () => {
  const o = mount(cfgOf({ default_selection: 'den' }));
  await run(300);
  userPicks(o, ['light.loft_lamp']);
  o.setConfig(deepFreeze(cfgOf({ default_selection: 'den' })));
  await run(300);
  same(selOf(o), ['light.loft_lamp']);
  o.setConfig(deepFreeze(cfgOf({ default_selection: 'study' })));
  await run(300);
  same(selOf(o), LOFT3);
});
await check('D4m in Kiosk Satellite, the screensaver ending is an open; a blink under a second is not', async () => {
  global.kioskSatellite = { platform: 'kiosksatellite', getDeviceInfo: () => Promise.resolve(null) };
  try {
    const o = mount(cfgOf({ default_selection: 'den' }));
    await run(300);
    userPicks(o, ['light.loft_lamp']);
    dispatchEvent({ type: 'kiosksatellite:screensaverstart' });
    await run(500);
    dispatchEvent({ type: 'kiosksatellite:screensaverstop' });
    await run(300);
    same(selOf(o), ['light.loft_lamp'], 'a 0.5 s blink');
    dispatchEvent({ type: 'kiosksatellite:screensaverstart' });
    await run(300e3);
    dispatchEvent({ type: 'kiosksatellite:screensaverstop' });
    await run(300);
    same(selOf(o), ['light.den_lamp']);
    detach(o);
    same(winL.filter((l) => l.type.startsWith('kiosksatellite:')).length, 0, 'the kiosk listeners go with the detach');
  } finally { delete global.kioskSatellite; }
});

// =====================================================================================
results.push('D5 template result changes');
const TPL = '{{ states("input_text.tablet_room") }}';
await check('D5a followed while untouched; not once the user changed the selection; the next idle return uses the latest', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL, default_selection_idle: 30 }), {}, h);
  await run(50);
  same(selOf(o), [], 'nothing before the first result');
  h.connection.push('den');
  await run(300);
  same(selOf(o), ['light.den_lamp']);
  h.connection.push('loft');
  await run(300);
  same(selOf(o), LOFT3, 'followed: untouched');
  o.fire('pointerdown'); userPicks(o, ['light.kitchen_main']); o.fire('pointerup');
  h.connection.push('den');
  await run(300);
  same(selOf(o), ['light.kitchen_main'], 'not followed: touched');
  await run(31000);
  same(selOf(o), ['light.den_lamp'], 'idle return with the latest result');
});
await check('D5b the same result again changes nothing; an empty result is no opinion', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL }), {}, h);
  h.connection.push('den'); await run(300);
  const n = o.log.filter((e) => e[0] === 'updateLights').length;
  h.connection.push('den'); await run(300);
  same(o.log.filter((e) => e[0] === 'updateLights').length, n);
  h.connection.push(''); await run(300);
  same(selOf(o), ['light.den_lamp']);
  h.connection.push(null); await run(300);
  same(selOf(o), ['light.den_lamp']);
});
await check('D5c a list result, and a result changed while detached is used by the re-attach (cached at once, then followed)', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL }), {}, h);
  h.connection.push(['light.uv_lamp', 'den']); await run(300);
  same(selOf(o), ['light.den_lamp', 'light.uv_lamp']);
  userPicks(o, ['light.kitchen_main']);
  try {
    leave(o); await run(5000);
    comeBack(o);
  } finally { global.location = { search: '' }; }
  same(selOf(o), ['light.den_lamp', 'light.uv_lamp'], 'the cached result, synchronously');
  h.connection.push('loft'); await run(300);
  same(selOf(o), LOFT3, 'the fresh one, followed');
});

// =====================================================================================
results.push('D6 the render_template subscription');
await check('D6a one subscription on attach, with the template and every variable', async () => {
  global.location = { search: '?room=den&x=1' };
  try {
    const h = hassOf();
    const o = mount(cfgOf({ default_selection: '{{ query.room }}' }), {}, h);
    await run(10);
    same(h.connection.subs.length, 1);
    same(h.connection.subs[0].msg, {
      type: 'render_template', template: '{{ query.room }}', report_errors: true,
      variables: { user: 'Test User', user_id: 'u1', kiosk: false, kiosk_name: '', kiosk_device_id: '', kiosk_area: '', kiosk_area_name: '', query: { room: 'den', x: '1' } },
    });
  } finally { global.location = { search: '' }; }
});
await check('D6b none while detached, and none for a plain value', async () => {
  const h = hassOf();
  const o = mk(cfgOf({ default_selection: TPL }));
  o.hass = h; await run(100);
  same(h.connection.subs.length, 0);
  const h2 = hassOf();
  mount(cfgOf({ default_selection: 'den' }), {}, h2); await run(300);
  same(h2.connection.subs.length, 0);
});
await check('D6c unsubscribed on disconnect; a message on the old callback after it is ignored; a re-attach subscribes again', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL }), {}, h);
  h.connection.push('den'); await run(300);
  detach(o); await run(10);
  same(h.connection.subs[0].unsubbed, 1);
  h.connection.push('loft', 0); await run(300);
  same(o._ds.result, 'den', 'the stale callback is ignored');
  await run(3000); attach(o); await run(10);
  same([h.connection.subs.length, h.connection.live().length], [2, 1]);
});
await check('D6d generation guard: a subscribe that resolves after it was superseded is dropped at once', async () => {
  const h = hassOf({ connection: connOf({ manual: true }) });
  const o = mount(cfgOf({ default_selection: TPL }), {}, h);
  await run(10);
  o.setConfig(deepFreeze(cfgOf({ default_selection: '{{ "loft" }}' })));
  await run(10);
  same(h.connection.subs.length, 2);
  h.connection.subs[0].ack(); await run(10);
  same(h.connection.subs[0].unsubbed, 1, 'the superseded one is dropped when its ack lands');
  h.connection.subs[1].ack(); await run(10);
  same(h.connection.subs[1].unsubbed, 0);
  h.connection.push('den', 0); await run(300);
  same(selOf(o), [], 'the superseded callback applies nothing');
  h.connection.push('loft', 1); await run(300);
  same(selOf(o), LOFT3);
});
await check('D6e renewed when a variable changes; not for a new hass whose variables are the same', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: '{{ user }}' }), {}, h);
  await run(10);
  o.hass = Object.assign({}, h, { states: statesOf('b') });                       // a state update
  o.hass = Object.assign({}, h, { states: statesOf('c'), user: { id: 'u1', name: 'Test User' } }); // same values, new object
  await run(10);
  same(h.connection.subs.length, 1);
  o.hass = Object.assign({}, h, { states: statesOf('d'), user: { id: 'u2', name: 'Other User' } });
  await run(10);
  same([h.connection.subs.length, h.connection.subs[0].unsubbed, h.connection.subs[1].msg.variables.user], [2, 1, 'Other User']);
});
await check('D6f setConfig removing the option unsubscribes, removes the listeners and drops the state', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL, default_selection_idle: 30 }), {}, h);
  await run(10);
  same(o.hostL.map((l) => l.type).sort(), ['keydown', 'pointercancel', 'pointerdown', 'pointerup', 'wheel']);
  o.setConfig(deepFreeze(cfgOf()));
  same([h.connection.subs[0].unsubbed, o.hostL.length, o._ds], [1, 0, null]);
  await run(60000);
  same(timers.length, 0);
});
await check('D6g an ERROR is warned once and is no opinion; a WARNING is warned and changes nothing; a failed subscribe is no opinion', async () => {
  warns.length = 0;
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL }), {}, h);
  h.connection.push('den'); await run(300);
  h.connection.subs[0].cb({ error: 'UndefinedError: x', level: 'WARNING' });
  same(o._ds.result, 'den');
  h.connection.subs[0].cb({ error: 'TemplateSyntaxError: y', level: 'ERROR' });
  h.connection.subs[0].cb({ error: 'TemplateSyntaxError: y', level: 'ERROR' });
  await run(300);
  same([o._ds.result, selOf(o), warns.filter((w) => w.includes('default_selection')).length], [null, ['light.den_lamp'], 2]);
  const h2 = hassOf({ connection: connOf({ fail: true }) });
  const p = mount(cfgOf({ default_selection: TPL }), {}, h2);
  await run(300);
  same([p._ds.result, p._ds.want], [null, null]);
});

// =====================================================================================
results.push('D7 Kiosk Satellite identity');
const KT = '{{ kiosk_area }}';
async function kioskVars(info, { devices = DEVICES } = {}) {
  Card._kioskProbe = null;
  global.kioskSatellite = { platform: 'kiosksatellite', version: '1', os: 'android', getDeviceInfo: () => Promise.resolve(info) };
  try {
    const h = hassOf({ devices });
    mount(cfgOf({ default_selection: KT }), {}, h);
    await run(10);
    return h.connection.subs.length ? h.connection.subs[h.connection.subs.length - 1].msg.variables : null;
  } finally { delete global.kioskSatellite; Card._kioskProbe = null; }
}
const pick = (v) => v && [v.kiosk, v.kiosk_name, v.kiosk_device_id, v.kiosk_area, v.kiosk_area_name];
await check('D7a the Device name finds the kiosk_satellite device, not a same-named device of another integration', async () => {
  same(pick(await kioskVars({ name: 'Panel Alpha ', ip: '10.0.0.99' })), [true, 'Panel Alpha', 'dev_a', 'den', 'Den Room']);
});
await check('D7b name_by_user, then case-insensitive, then the IP of configuration_url', async () => {
  same(pick(await kioskVars({ name: 'Hall Panel' })), [true, 'Hall Panel', 'dev_b', 'loft', 'Loft']);
  same(pick(await kioskVars({ name: 'panel alpha' }))[2], 'dev_a');
  same(pick(await kioskVars({ name: 'Renamed Tablet', ip: '10.0.0.21' }))[2], 'dev_a');
});
await check('D7c two devices with one name: empty, unless the IP tells them apart; a device with no area gives an empty area', async () => {
  infos.length = 0;
  same(pick(await kioskVars({ name: 'Panel Twin' })), [true, 'Panel Twin', '', '', '']);
  assert.ok(infos.some((m) => m.includes('several Kiosk Satellite devices')), 'said so once on the console');
  same(pick(await kioskVars({ name: 'Panel Twin', ip: '10.0.0.32' })).slice(2), ['dev_e', 'kitchen', 'Kitchen']);
  same(pick(await kioskVars({ name: 'Panel Gamma' })).slice(2), ['dev_c', '', '']);
});
await check('D7d two cards share one probe: getDeviceInfo is called once', async () => {
  Card._kioskProbe = null;
  let calls = 0;
  global.kioskSatellite = { platform: 'kiosksatellite', getDeviceInfo: () => { calls++; return Promise.resolve({ name: 'Panel Alpha' }); } };
  try {
    const h1 = hassOf(), h2 = hassOf();
    mount(cfgOf({ default_selection: KT }), {}, h1);
    mount(cfgOf({ default_selection: '{{ kiosk_area_name }}' }), {}, h2);
    await run(50);
    same([calls, h1.connection.subs[0].msg.variables.kiosk_area, h2.connection.subs[0].msg.variables.kiosk_area_name], [1, 'den', 'Den Room']);
  } finally { delete global.kioskSatellite; Card._kioskProbe = null; }
});
await check('D7e a slow app: after the 2 s timeout it renders without the identity, and the late answer renews it', async () => {
  Card._kioskProbe = null;
  let answer;
  global.kioskSatellite = { platform: 'kiosksatellite', getDeviceInfo: () => new Promise((r) => { answer = r; }) };
  try {
    const h = hassOf();
    const o = mount(cfgOf({ default_selection: KT }), {}, h);
    await run(1900);
    same(h.connection.subs.length, 0, 'waits for the probe');
    await run(200);
    same([h.connection.subs.length, h.connection.subs[0].msg.variables.kiosk, h.connection.subs[0].msg.variables.kiosk_area], [1, true, '']);
    h.connection.push(''); await run(300);
    answer({ name: 'Panel Alpha' }); await run(10);
    same([h.connection.subs.length, h.connection.subs[0].unsubbed, h.connection.subs[1].msg.variables.kiosk_area], [2, 1, 'den']);
    h.connection.push('den'); await run(300);
    same(selOf(o), ['light.den_lamp'], 'followed: nobody touched it');
  } finally { delete global.kioskSatellite; Card._kioskProbe = null; }
});
await check('D7f a null answer is asked once more', async () => {
  Card._kioskProbe = null;
  let calls = 0;
  global.kioskSatellite = { platform: 'kiosksatellite', getDeviceInfo: () => { calls++; return Promise.resolve(calls === 1 ? null : { name: 'Panel Beta' }); } };
  try {
    const h = hassOf();
    mount(cfgOf({ default_selection: KT }), {}, h);
    await run(50);
    same([calls, h.connection.subs[0].msg.variables.kiosk_device_id], [2, 'dev_b']);
  } finally { delete global.kioskSatellite; Card._kioskProbe = null; }
});
await check('D7g outside the app every kiosk variable is empty and nothing waits; a template without kiosk variables never asks', async () => {
  Card._kioskProbe = null;
  const h = hassOf();
  mount(cfgOf({ default_selection: KT }), {}, h);
  await run(10);
  same(pick(h.connection.subs[0].msg.variables), [false, '', '', '', '']);
  let calls = 0;
  global.kioskSatellite = { platform: 'kiosksatellite', getDeviceInfo: () => { calls++; return Promise.resolve({ name: 'Panel Alpha' }); } };
  try {
    const h2 = hassOf();
    mount(cfgOf({ default_selection: '{{ query.kiosk or user }}' }), {}, h2);
    await run(10);
    same([calls, h2.connection.subs.length], [0, 1]);
  } finally { delete global.kioskSatellite; Card._kioskProbe = null; }
});
await check('D7h with the identity known but hass.devices not loaded yet, it waits for the registry', async () => {
  Card._kioskProbe = null;
  global.kioskSatellite = { platform: 'kiosksatellite', getDeviceInfo: () => Promise.resolve({ name: 'Panel Alpha' }) };
  try {
    const h = hassOf({ devices: null });
    const o = mount(cfgOf({ default_selection: KT }), {}, h);
    await run(50);
    same(h.connection.subs.length, 0);
    o.hass = Object.assign({}, h, { devices: DEVICES });
    await run(10);
    same(h.connection.subs[0].msg.variables.kiosk_area, 'den');
  } finally { delete global.kioskSatellite; Card._kioskProbe = null; }
});

// =====================================================================================
results.push('D8 cost per hass update');
await check('D8a 200 irrelevant updates: no resolution, no subscription, no timer, no frame; hass.states never enumerated', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL, default_selection_idle: 30 }), {}, h);
  h.connection.push('den'); await run(300);
  let resolved = 0;
  const res0 = o._resolveDefaultSelection;
  o._resolveDefaultSelection = function (...a) { resolved++; return res0.apply(this, a); };
  const t0 = counts.timeout, f0 = counts.raf, s0 = h.connection.subs.length, e0 = enumerated;
  for (let i = 0; i < 200; i++) o.hass = Object.assign({}, h, { states: statesOf('x' + i) });
  same([resolved, counts.timeout - t0, counts.raf - f0, h.connection.subs.length - s0, enumerated - e0], [0, 0, 0, 0, 0]);
});
await check('D8b the source never enumerates hass.states', () => {
  assert.ok(!/Object\.(keys|values|entries)\(\s*(this\._hass|hass|h)\.states\b/.test(TEXT), 'Object.keys/values/entries over hass.states');
  assert.ok(!/for\s*\(\s*(const|let|var)\s+\w+\s+in\s+(this\._hass|hass|h)\.states\b/.test(TEXT), 'for-in over hass.states');
});

// =====================================================================================
results.push('D9 editor rows');
const markupOf = (cfg) => {
  let html = '';
  const e = new Editor();
  const root = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
  Object.defineProperty(root, 'innerHTML', { set(v) { html = v; }, get() { return html; } });
  Object.defineProperty(e, 'shadowRoot', { value: root, configurable: true });
  e._hass = { states: {}, entities: {}, devices: {}, areas: {}, themes: {} };
  e._config = Object.assign({ type: PLAN.type, entities: ['light.a'] }, clone(cfg));
  try { e._render(); } catch (_) { /* listeners need a DOM */ }
  return html;
};
const ROW_IDS = ['cfgDefaultSelection', 'cfgDefaultSelectionIdle'];
const stubEl = (id) => {
  const ls = {};
  const el = {
    id, value: '', checked: false, disabled: false, dataset: {}, style: {}, textContent: '',
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener(t, fn) { (ls[t] = ls[t] || []).push(fn); }, removeEventListener() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, querySelector: () => null, querySelectorAll: () => [],
    closest: () => null, appendChild: (c) => c,
    fire(t) { (ls[t] || []).forEach((fn) => fn({ target: el, preventDefault() {}, stopPropagation() {} })); },
  };
  return el;
};
function drive(cfg) {
  const e = new Editor();
  const els = new Map();
  const root = {
    getElementById: (id) => { if (!ROW_IDS.includes(id)) return null; if (!els.has(id)) els.set(id, stubEl(id)); return els.get(id); },
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
  };
  const emitted = [];
  e.dispatchEvent = (ev) => { if (ev.type === 'config-changed') emitted.push(ev.detail.config); return true; };
  e._render = () => {};
  e.setConfig(deepFreeze(Object.assign({ type: PLAN.type, entities: ['light.a'] }, clone(cfg))));
  Object.defineProperty(e, 'shadowRoot', { value: root, configurable: true });
  e._hass = { states: {}, entities: {}, devices: {}, areas: {}, themes: {} };
  const raf = global.requestAnimationFrame;
  global.requestAnimationFrame = (cb) => { cb(); return 0; };
  try { e._setDOMValues(); e._attachEditorListeners(); } finally { global.requestAnimationFrame = raf; }
  const set = (id, v, ev = 'change') => { const el = root.getElementById(id); el.value = v; el.fire(ev); };
  return { el: (id) => root.getElementById(id), set, emitted, last: () => emitted[emitted.length - 1] };
}
await check('D9a both rows sit in Interaction right after "Tap a Room to Select It", the idle row is a number field', () => {
  const html = markupOf({});
  const at = (s) => html.indexOf(s);
  assert.ok(at('id="cfgRoomTap"') > at('id="section-interaction"') && at('id="cfgRoomTap"') > 0);
  assert.ok(at('id="cfgDefaultSelection"') > at('id="cfgRoomTap"'), 'after the room tap switch');
  assert.ok(at('id="cfgDefaultSelectionIdle"') > at('id="cfgDefaultSelection"'));
  assert.ok(at('id="cfgDefaultSelectionIdle"') < at('id="cfgSelectionMode"'), 'before the selection shape');
  assert.ok(/<input type="number" id="cfgDefaultSelectionIdle"[^>]*placeholder="Never"/.test(html));
  assert.ok(/<input type="text" id="cfgDefaultSelection" placeholder="\{\{ kiosk_area \}\}"/.test(html));
});
await check('D9b the fields show the config: a list as a comma list, the idle seconds', () => {
  const d = drive({ default_selection: ['den', 'light.uv_lamp'], default_selection_idle: 120 });
  same([d.el('cfgDefaultSelection').value, d.el('cfgDefaultSelectionIdle').value], ['den, light.uv_lamp', 120]);
  const e = drive({});
  same([e.el('cfgDefaultSelection').value, e.el('cfgDefaultSelectionIdle').value], ['', '']);
});
await check('D9c typing writes the key (a template verbatim) and fires config-changed; empty DELETES it', async () => {
  const d = drive({});
  d.set('cfgDefaultSelection', ' {{ kiosk_area }} ');
  same(d.last().default_selection, '{{ kiosk_area }}');
  d.set('cfgDefaultSelection', '');
  assert.ok(!('default_selection' in d.last()), 'deleted at the default');
  d.set('cfgDefaultSelection', 'den', 'input');
  await run(400);
  same(d.last().default_selection, 'den', 'the debounced input commits too');
});
await check('D9d the idle field clamps to [5, 86400] and DELETES the key at 0 or empty', () => {
  const d = drive({ default_selection: 'den' });
  d.set('cfgDefaultSelectionIdle', '2');
  same(d.last().default_selection_idle, 5);
  d.set('cfgDefaultSelectionIdle', '999999');
  same(d.last().default_selection_idle, 86400);
  d.set('cfgDefaultSelectionIdle', '90');
  same(d.last().default_selection_idle, 90);
  d.set('cfgDefaultSelectionIdle', '0');
  assert.ok(!('default_selection_idle' in d.last()));
  d.set('cfgDefaultSelectionIdle', '30'); d.set('cfgDefaultSelectionIdle', '');
  assert.ok(!('default_selection_idle' in d.last()));
});

// =====================================================================================
results.push('DR review findings (each fails on the build before the fix)');
// _handleKeyDown is the card's DOCUMENT keydown listener; `inside` puts the card on the event path.
const keyOn = (o, k, { inside = false, ...mods } = {}) => {
  let prevented = false;
  const target = inside ? { tagName: 'DIV' } : { tagName: 'BODY' };
  o._handleKeyDown(Object.assign({ key: k, composedPath: () => (inside ? [target, o] : [target]), preventDefault: () => { prevented = true; } }, mods));
  return prevented;
};
await check('DR1a an untouched default does not engage the card: Ctrl+A and Escape outside it are the page\'s; inside it they are the card\'s', async () => {
  const o = mount(cfgOf({ default_selection: 'den' }));
  await run(300);
  same(selOf(o), ['light.den_lamp']);
  same([keyOn(o, 'a', { ctrlKey: true }), selOf(o)], [false, ['light.den_lamp']], 'Ctrl+A outside: not taken');
  keyOn(o, 'Escape');
  same(selOf(o), ['light.den_lamp'], 'Escape outside: the default stays');
  same(keyOn(o, 'z', { ctrlKey: true }), false, 'Ctrl+Z outside: not taken');
  same(keyOn(o, 'a', { ctrlKey: true, inside: true }), true, 'Ctrl+A inside the card: taken');
  same(selOf(o).length, 9);
  // once the user holds the selection, the old rule: a selection engages the card
  const p = mount(cfgOf({ default_selection: 'den' }));
  await run(300);
  userPicks(p, ['light.loft_lamp']);
  same(keyOn(p, 'a', { ctrlKey: true }), true, 'a selection the user made engages the card, as before');
  keyOn(p, 'Escape');
  same(selOf(p), []);
});
await check('DR1b a key that changes the selection is activity: Escape and Ctrl+A outside the card restart the idle clock', async () => {
  const o = mount(cfgOf({ default_selection: 'den', default_selection_idle: 10 }));
  await run(300);
  o.fire('pointerdown'); userPicks(o, ['light.loft_lamp']); o.fire('pointerup');   // t0
  await run(5000);
  keyOn(o, 'Escape');                                                              // t0 + 5 s: clears
  same(selOf(o), []);
  await run(7000);
  same(selOf(o), [], 'not back at t0 + 12 s: the Escape restarted the clock');
  await run(3500);
  same(selOf(o), ['light.den_lamp'], 'back 10 s after the Escape');
  o.fire('pointerdown'); userPicks(o, ['light.loft_lamp']); o.fire('pointerup');
  await run(9500);
  keyOn(o, 'a', { ctrlKey: true });                                               // 9.5 s later
  await run(1000);
  same(selOf(o).length, 9, 'Ctrl+A at 9.5 s is not overwritten at 10 s');
});
// A plan whose dividing wall has a doorway gap: auto doorways close it (two rooms) on a 2:1 plan and
// leave it open (one room) on a square one.
const GAP_WALLS = [
  { x1: 5, y1: 5, x2: 95, y2: 5 }, { x1: 95, y1: 5, x2: 95, y2: 95 },
  { x1: 95, y1: 95, x2: 5, y2: 95 }, { x1: 5, y1: 95, x2: 5, y2: 5 },
  { x1: 50, y1: 5, x2: 50, y2: 40 }, { x1: 50, y1: 60, x2: 50, y2: 95 },
];
const GAP_POS = { 'light.den_lamp': { x: 25, y: 30 }, 'light.den_spot': { x: 25, y: 70 }, 'light.kitchen_main': { x: 75, y: 30 }, 'light.kitchen_spot': { x: 75, y: 70 } };
const GAP_ENT = {};
for (const [id, a] of Object.entries({ 'light.den_lamp': 'den', 'light.den_spot': 'den', 'light.kitchen_main': 'kitchen', 'light.kitchen_spot': 'kitchen' })) GAP_ENT[id] = { entity_id: id, area_id: a, device_id: null };
const gapCfg = (over = {}) => { const c = cfgOf(Object.assign({ glow_walls: GAP_WALLS, entities: Object.keys(GAP_POS), positions: GAP_POS, group_exempt_overrides: {}, default_selection: 'den' }, over)); delete c.aspect_ratio; return c; };
const tapDen = (o) => sorted(o._roomModel(true).rooms.find((r) => r.selectable.includes('light.den_lamp')).selectable);
await check('DR2a with the plan image\'s ratio still being measured, the default waits; it equals a tap on the final rooms', async () => {
  const url = '/local/dr2a.png'; let land;
  Card._imageSizeCache.set(url, new Promise((r) => { land = r; }));
  const o = mount(gapCfg({ background_image: { url } }), {}, hassOf({ entities: GAP_ENT }));
  o._repositionLabels = () => {};
  await run(1000);
  same(selOf(o), [], 'nothing selected on the provisional 2:1 box');
  Card._imageSizeCache.set(url, { w: 1000, h: 1000 }); land({ w: 1000, h: 1000 });
  o._onCanvasGeometryChanged();                                    // what the image probe's apply does
  await run(300);
  same(selOf(o), tapDen(o));
  same(selOf(o).length, 4, 'one room on the square plan');
  same(o._coveredRooms(o._roomModel()).rooms.length, 1, 'outlined');
});
await check('DR2b a plan image that fails to load: the default goes ahead on the box, with no other event to wake it', async () => {
  const url = '/local/dr2b.png'; let land;
  Card._imageSizeCache.set(url, new Promise((r) => { land = r; }));
  const o = mount(gapCfg({ background_image: { url } }), {}, hassOf({ entities: GAP_ENT }));
  await run(500);
  Card._imageSizeCache.set(url, null); land(null);
  await run(300);
  same(selOf(o), ['light.den_lamp', 'light.den_spot']);
});
await check('DR2c rooms cut again on a new canvas shape (no image, no aspect_ratio): an untouched default follows the new cut, a touched one stays', async () => {
  const o = mount(gapCfg(), {}, hassOf({ entities: GAP_ENT }));
  o._repositionLabels = () => {};
  await run(300);
  same(selOf(o), ['light.den_lamp', 'light.den_spot']);
  o._els.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 800 });
  o._onCanvasGeometryChanged(); o._roomModel(true);               // what _syncRooms does on a real canvas
  await run(300);
  same([selOf(o), selOf(o).length, o._coveredRooms(o._roomModel()).rooms.length], [tapDen(o), 4, 1]);
  userPicks(o, ['light.kitchen_main']);
  o._els.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 400 });
  o._onCanvasGeometryChanged(); o._roomModel(true);
  await run(300);
  same(selOf(o), ['light.kitchen_main']);
});
await check('DR3a an idle return asked for but not applied yet is cancelled by a press; the tap made by that press stands', async () => {
  const o = mount(cfgOf({ default_selection: 'den', default_selection_idle: 10 }));
  await run(300);
  o.fire('pointerdown'); userPicks(o, ['light.loft_lamp']); o.fire('pointerup');
  await run(10001);                                                // the idle request waits a frame
  same(o._ds.want, 'idle');
  o.fire('pointerdown'); o._pendingTap = { entity: 'light.kitchen_main', pointerId: 1 };
  await run(40);
  o._pendingTap = null; userPicks(o, ['light.kitchen_main']); o.fire('pointerup');
  await run(300);
  same(selOf(o), ['light.kitchen_main']);
  await run(10000);
  same(selOf(o), ['light.den_lamp'], 'the return comes a full idle period after that press');
});
await check('DR3b a follow that arrived under the cancelled idle return is pending again', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: TPL, default_selection_idle: 10 }), {}, h);
  h.connection.push('den'); await run(300);
  same(selOf(o), ['light.den_lamp']);
  o.fire('pointerdown'); o.fire('pointerup');                      // a touch that changes nothing
  await run(10001);
  same(o._ds.want, 'idle');
  h.connection.push('loft');                                       // untouched: a follow, under the idle request
  o.fire('pointerdown');
  same([o._ds.want, o._ds.under], ['follow', null]);
  o.fire('pointerup');
  await run(300);
  same(selOf(o), LOFT3);
});
await check('DR4 a late event of a subscription from an EARLIER state (option removed, then set again) is ignored', async () => {
  const h = hassOf();
  const o = mount(cfgOf({ default_selection: '{{ "den" }}' }), {}, h);
  await run(50);
  const oldSub = h.connection.subs[0];
  oldSub.cb({ result: 'den', listeners: {} }); await run(300);
  o.setConfig(deepFreeze(cfgOf({})));
  o.setConfig(deepFreeze(cfgOf({ default_selection: '{{ "loft" }}' })));
  await run(50);
  const newSub = h.connection.subs[h.connection.subs.length - 1];
  newSub.cb({ result: 'loft', listeners: {} }); await run(300);
  same(selOf(o), LOFT3);
  oldSub.cb({ result: 'kitchen', listeners: {} }); await run(300);
  same([o._ds.result, o._ds.want, selOf(o)], ['loft', null, LOFT3]);
});
await check('DR5 a re-attach without a navigation keeps the user\'s selection for up to 10 s (a slow masonry re-layout); a navigation of any length, or 10 s away, is an open', async () => {
  try {
    VIEW('/dash/map');
    const o = mount(cfgOf({ default_selection: 'den' }));
    await run(300);
    userPicks(o, ['light.loft_lamp']);
    for (const ms of [1100, 5000, 9000]) {
      detach(o); await run(ms); attach(o); await run(300);
      same(selOf(o), ['light.loft_lamp'], `kept across a ${ms} ms detach on the same address`);
    }
    leave(o); await run(300); comeBack(o);
    same(selOf(o), ['light.den_lamp'], 'a quick navigation away and back');
    userPicks(o, ['light.loft_lamp']);
    detach(o); await run(10000); attach(o);
    same(selOf(o), ['light.den_lamp'], '10 s away');
  } finally { global.location = { search: '' }; }
});
await check('DR6 a Kiosk wake is an open only after a sleep this card saw: a bare screenon, or the second of a pair, is not', async () => {
  global.kioskSatellite = { platform: 'kiosksatellite', getDeviceInfo: () => Promise.resolve(null) };
  try {
    const o = mount(cfgOf({ default_selection: 'den' }));
    await run(300);
    userPicks(o, ['light.loft_lamp']);
    dispatchEvent({ type: 'kiosksatellite:screenon' });
    await run(300);
    same(selOf(o), ['light.loft_lamp'], 'a bare screenon');
    dispatchEvent({ type: 'kiosksatellite:screensaverstart' });
    await run(500);
    dispatchEvent({ type: 'kiosksatellite:screenoff' });
    await run(800);                                                  // 1.3 s since the FIRST sleep event
    dispatchEvent({ type: 'kiosksatellite:screenon' });
    await run(300);
    same(selOf(o), ['light.den_lamp'], 'the sleep counts from its first event');
    userPicks(o, ['light.loft_lamp']);
    dispatchEvent({ type: 'kiosksatellite:screensaverstop' });     // the pair's second event
    await run(300);
    same(selOf(o), ['light.loft_lamp']);
    detach(o);
  } finally { delete global.kioskSatellite; }
});
await check('DR7 area tokens: exact id, exact name, then the name ignoring case before the id ignoring case, then aliases', () => {
  const o = mk(cfgOf());
  o._hass = hassOf({ areas: {
    den: { area_id: 'den', name: 'Study', aliases: [] }, study: { area_id: 'study', name: 'Den', aliases: [] },
    store: { area_id: 'store', name: 'Storage', aliases: [] }, store_2: { area_id: 'store_2', name: 'store', aliases: ['box room'] },
  } });
  same(['Study', 'Den', 'den', 'study', 'store', 'Store', 'STORAGE', 'Box Room', 'garage'].map((t) => o._areaIdFor(t)),
    ['den', 'study', 'den', 'study', 'store', 'store_2', 'store', 'store_2', null]);
});
await check('DR8 the idle field shows what was saved: the clamped seconds, or empty ("Never") at 0', () => {
  const d = drive({ default_selection: 'den' });
  d.set('cfgDefaultSelectionIdle', '3');
  same([d.last().default_selection_idle, d.el('cfgDefaultSelectionIdle').value], [5, 5]);
  d.set('cfgDefaultSelectionIdle', '0');
  same(d.el('cfgDefaultSelectionIdle').value, '');
  d.set('cfgDefaultSelectionIdle', '999999');
  same(d.el('cfgDefaultSelectionIdle').value, 86400);
});

// =====================================================================================
results.push('D0 a card without the option');
async function lifecycleTrace(K) {
  const host = [];
  const t0 = counts.timeout, f0 = counts.raf, w0 = winL.length, d0 = docL.length;
  const h = hassOf();
  const o = mk(cfgOf(), { K });
  const add = o.addEventListener;
  o.addEventListener = (type, fn, opts) => { host.push(type); add(type, fn, opts); };
  o.hass = h;
  attach(o);
  await run(300);
  for (let i = 0; i < 5; i++) o.hass = Object.assign({}, h, { states: statesOf('n' + i), user: { id: 'u' + i, name: 'n' + i } });
  userPicks(o, ['light.loft_lamp']);
  detach(o); await run(2000); attach(o); await run(300);
  detach(o); attach(o); await run(300);
  const trace = {
    host, timeouts: counts.timeout - t0, frames: counts.raf - f0, win: winL.length - w0, doc: docL.length - d0,
    subs: h.connection.subs.map((s) => s.msg.type), sel: selOf(o), log: o.log.map((e) => e.join(':')),
  };
  detach(o);
  return trace;
}
await check('D0a no feature code runs past setConfig\'s guard: no render_template message, no host listener, no state', async () => {
  const called = new Set();
  const names = Object.getOwnPropertyNames(Card.prototype).filter((n) => n.startsWith('_ds') && typeof Card.prototype[n] === 'function');
  assert.ok(names.length >= 10, 'the feature\'s methods exist');
  const saved = {};
  for (const n of names) { saved[n] = Card.prototype[n]; Card.prototype[n] = function (...a) { called.add(n); return saved[n].apply(this, a); }; }
  try {
    const t = await lifecycleTrace(Card);
    same([[...called], t.host, t.subs], [['_dsConfigure'], [], []]);
  } finally { for (const n of names) Card.prototype[n] = saved[n]; }
});
await check('D0b with a baseline (argv[3]): the whole lifecycle trace equals the baseline\'s, line for line', async () => {
  if (!Baseline) { results.push('       (no baseline given: skipped)'); return; }
  same(await lifecycleTrace(Card), await lifecycleTrace(Baseline));
});
await check('D0c the hooks are the guarded one-liners the stubs above stand in for', () => {
  const body = (name) => { const s = TEXT.indexOf(`\n  ${name}() {`); return TEXT.slice(s, TEXT.indexOf('\n  }\n', s)); };
  assert.ok(/if \(this\._ds\) this\._dsKick\(\);\s*$/.test(body('_renderAll')), '_renderAll ends with the guarded kick');
  assert.ok(/if \(this\._ds\) this\._dsKick\(\);\s*$/.test(body('_repaintCanvasLayers')), '_repaintCanvasLayers ends with the guarded kick');
  assert.ok(/this\._hass = hass;\n\s*(\/\/[^\n]*\n\s*)*if \(this\._ds\) this\._dsOnHass\(\);/.test(TEXT), 'set hass: one guarded call');
});

// =====================================================================================
console.info = info0; console.warn = warn0;
console.log(results.join('\n'));
if (enumerated) { console.log(`FAIL hass.states was enumerated ${enumerated} time(s)`); fails++; }
if (fails) { console.log(`\n${fails} of ${fails + oks} default-selection assertions FAILED`); process.exit(1); }
console.log(`\nall ${oks} default-selection assertions pass against shipped code`);
process.exit(0);
})().catch((e) => { console.info = info0; console.warn = warn0; console.log(results.join('\n')); console.log('FAIL (harness error)', e && e.stack); process.exit(1); });
