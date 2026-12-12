// Pins what removing ONE row of the editor's Entities list takes with it.
//
// A light can be listed twice (each occurrence is a marker; real cards do it, and the card
// never dedupes). Its settings are ONE set either way: the per-entity maps are keyed by id, and
// the grouped save writes them on the first occurrence (packEntities). The list's remove
// button spliced the one row and then pruned the id from every map unconditionally, so
// removing either row of a doubled light wiped the settings -- position, lumens, label, glow,
// unknown keys like `name:` -- of the row that stayed. The full-size editor's Remove already
// pruned by set difference (only ids gone from the list), which is the rule both now follow.
//
// Everything runs the SHIPPED editor: setConfig unpacks, the real _attachEditorListeners binds
// the remove button on a stub root, the real click handler runs, and the real
// _fireConfigChanged packs what HA would receive. Synthetic ids only.
//
//   node entity-remove.test.js [card.js]
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');

// ---- just enough browser to evaluate the card file ----
class HTMLElementStub {
  attachShadow() { return { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }; }
  addEventListener() {} removeEventListener() {} dispatchEvent() { return true; }
  setAttribute() {} getAttribute() { return null; } remove() {}
  appendChild(c) { return c; }
}
const windowListeners = {};
global.HTMLElement = HTMLElementStub;
// ha-entity-picker / ha-picture-upload "defined", so connectedCallback does not wait on them.
global.customElements = { define() {}, get: (n) => (/^ha-/.test(n) ? class {} : undefined), whenDefined: () => Promise.resolve() };
global.window = global;
global.addEventListener = (t, fn) => { (windowListeners[t] = windowListeners[t] || []).push(fn); };
global.removeEventListener = () => {};
global.dispatchEvent = () => true;
global.document = {
  createElement: () => new HTMLElementStub(),
  addEventListener() {}, removeEventListener() {},
  hidden: false, body: new HTMLElementStub(),
};
global.navigator = { userAgent: 'node' };
global.customCards = [];
global.Image = class { set src(_) { if (this.onerror) this.onerror(); } };
global.ResizeObserver = class { observe() {} disconnect() {} };
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.devicePixelRatio = 1;
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };

const info = console.info; console.info = () => {};      // the load banner
const { card: Card, editor: Editor } = new Function(
  `${fs.readFileSync(FILE, 'utf8')}\nreturn { card: SpatialLightColorCard, editor: SpatialLightColorCardEditor };`)();
console.info = info;

let fails = 0, oks = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok  ${name}`); oks++; }
  catch (e) { fails++; console.log(`  FAIL ${name}\n       ${String(e && e.message || e).split('\n').slice(0, 8).join('\n       ')}`); }
};
const same = (got, want, msg) => assert.deepStrictEqual(got, want, msg);
const clone = (o) => JSON.parse(JSON.stringify(o));
const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
  return o;
};

// A stub element that keeps its listeners and can fire them.
const stubEl = (props) => {
  const ls = {};
  const el = Object.assign({
    value: '', dataset: {}, style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener(t, fn) { (ls[t] = ls[t] || []).push(fn); },
    closest: () => null, querySelector: () => null, querySelectorAll: () => [],
    fire(t) { (ls[t] || []).forEach((fn) => fn({ target: el, preventDefault() {}, stopPropagation() {} })); },
  }, props);
  return el;
};

// The editor on `cfg` (as HA hands it over: deep-frozen), with one remove button per row bound
// by the real _attachEditorListeners. `remove(i)` clicks row i's button; `last()` is the config
// HA last received.
function editorOn(cfg) {
  const e = new Editor();
  const emitted = [];
  e.dispatchEvent = (ev) => { if (ev.type === 'config-changed') emitted.push(ev.detail.config); return true; };
  e._render = () => {};
  e.setConfig(deepFreeze(clone(cfg)));
  const buttons = (e._config.entities || []).map((_, i) => stubEl({ dataset: { index: String(i) } }));
  const root = {
    getElementById: () => null, querySelector: () => null, addEventListener() {},
    querySelectorAll: (sel) => (sel === '.entity-item .entity-btn.remove' ? buttons : []),
  };
  Object.defineProperty(e, 'shadowRoot', { value: root, configurable: true });
  e._attachEditorListeners();
  return { e, remove: (i) => buttons[i].fire('click'), last: () => emitted[emitted.length - 1], emitted };
}

const HALL = { entity: 'light.hall', position: { x: 40, y: 20 }, lumens: 2850, label: 'Hall', glow: { shape: 'bar' }, name: 'kept' };
const BASE = {
  type: 'custom:spatial-light-color-card',
  entities: [HALL, 'light.desk', 'light.hall', { entity: 'light.attic', position: { x: 5, y: 5 }, size: 40 }],
};
const SETTINGS = { position: { x: 40, y: 20 }, label: 'Hall', glow: { shape: 'bar' }, lumens: 2850, name: 'kept' };

console.log('entity removal: one row of a light listed twice');

check('R1 removing the SECOND row of a doubled light keeps its settings, unknown keys included, on the row that stays', () => {
  const d = editorOn(BASE);
  d.e._expandedEntity = 'light.hall';
  d.remove(2);
  same(d.last().entities, [Object.assign({ entity: 'light.hall' }, SETTINGS), 'light.desk',
    { entity: 'light.attic', position: { x: 5, y: 5 }, size: 40 }]);
  same(d.e._expandedEntity, 'light.hall', 'the open row closed although the light is still listed');
});

check('R2 removing the FIRST row moves them to the remaining one (the save writes them on the first occurrence)', () => {
  const d = editorOn(BASE);
  d.remove(0);
  same(d.last().entities, ['light.desk', Object.assign({ entity: 'light.hall' }, SETTINGS),
    { entity: 'light.attic', position: { x: 5, y: 5 }, size: 40 }]);
});

check('R3 the same in the legacy form: no per-entity map loses the doubled light', () => {
  const legacy = {
    type: 'custom:spatial-light-color-card',
    entities: ['light.hall', 'light.desk', 'light.hall'],
    positions: { 'light.hall': { x: 40, y: 20 }, 'light.desk': { x: 60, y: 60 } },
    lumens_overrides: { 'light.hall': 2850 }, label_overrides: { 'light.hall': 'Hall' },
    glow_overrides: { 'light.hall': { shape: 'bar' } }, color_overrides: { 'light.hall': { state_on: '#00ff00' } },
  };
  const d = editorOn(legacy);
  d.remove(2);
  const flat = Card.unpackEntities(d.last());
  same(flat.entities, ['light.hall', 'light.desk']);
  same([flat.positions['light.hall'], flat.lumens_overrides['light.hall'], flat.label_overrides['light.hall'],
    flat.glow_overrides['light.hall'], flat.color_overrides['light.hall']],
  [{ x: 40, y: 20 }, 2850, 'Hall', { shape: 'bar' }, { state_on: '#00ff00' }]);
});

check('R4 removing the LAST row of a light still prunes everything it owned (no orphan maps, no extras)', () => {
  const d = editorOn(BASE);
  d.remove(2);
  d.remove(0);   // indices of the CURRENT list: the editor re-renders after each remove
  const out = d.last();
  same(out.entities, ['light.desk', { entity: 'light.attic', position: { x: 5, y: 5 }, size: 40 }]);
  for (const m of ['positions', 'lumens_overrides', 'label_overrides', 'glow_overrides']) assert.ok(!(m in out), `orphan ${m} left at the top level`);
  same(d.e._entityExtras['light.hall'], undefined, 'its unknown keys survived');
});

check('R5 a light listed once is pruned exactly as before', () => {
  const d = editorOn(BASE);
  d.remove(3);
  same(d.last().entities, [Object.assign({ entity: 'light.hall' }, SETTINGS), 'light.desk', 'light.hall']);
  assert.ok(!('positions' in d.last()) && !('size_overrides' in d.last()), 'light.attic left an orphan map');
});

// The full-size editor reports the list it now shows on spatial-card-positions-changed; the
// editor prunes what dropped out of it. Already right before the fix (set difference): pinned
// here so the two removal routes keep agreeing.
check('R6 the full-size editor route: a list that still names the light keeps its settings; one without it prunes', () => {
  windowListeners['spatial-card-positions-changed'] = [];
  const d = editorOn(BASE);
  d.e.connectedCallback();
  const handler = (windowListeners['spatial-card-positions-changed'] || [])[0];
  assert.ok(handler, 'no positions-changed listener registered');
  handler({ detail: { editorId: d.e._editorId, entities: ['light.hall', 'light.desk', 'light.attic'] } });
  same(d.last().entities[0], Object.assign({ entity: 'light.hall' }, SETTINGS));
  handler({ detail: { editorId: d.e._editorId, entities: ['light.desk', 'light.attic'] } });
  same(d.last().entities, ['light.desk', { entity: 'light.attic', position: { x: 5, y: 5 }, size: 40 }]);
  d.e.disconnectedCallback();
});

check('R7 undo after a full-size-editor removal brings the doubled light back with its settings', () => {
  windowListeners['spatial-card-positions-changed'] = [];
  const d = editorOn(BASE);
  d.e.connectedCallback();
  const handler = windowListeners['spatial-card-positions-changed'][0];
  handler({ detail: { editorId: d.e._editorId, entities: ['light.desk', 'light.attic'] } });
  d.e._undoPositions();
  same(d.last().entities, clone(BASE.entities).map((x) => (x && x.entity === 'light.hall' ? Object.assign({ entity: 'light.hall' }, SETTINGS) : x)));
  d.e.disconnectedCallback();
});

console.log(`\n${oks} ok, ${fails} failing`);
if (fails) process.exit(1);
console.log('entity removal keeps a doubled light\'s settings until its last row goes');
