// Pins the GROUPED `entities:` form (v1.59.0): a light's settings written under its own
// entry instead of in eleven top-level maps keyed by its id.
//
//   entities:
//     - light.kitchen                       # a bare id is still valid
//     - entity: light.hall
//       position: {x: 77.8, y: 19.5}
//       icon_rotation: 180
//       glow: {shape: bar, enabled: true, intensity: 0.3}
//       color: {state_on: '#0000FF', state_off: '#000099'}
//       lumens: 2850
//
// The card READS both forms, forever; the editor always SAVES the grouped one, so a card
// written the old way is converted the first time it is saved in the visual editor. Two
// pure statics carry the whole feature:
//   - SpatialLightColorCard.unpackEntities(config, extras?, unnamed?) folds the grouped form
//     back into the legacy maps. It is the first line of the card's setConfig and of the
//     editor's (BOTH of the editor's paths, including the _configFromEditor echo), so
//     everything downstream still sees a legacy config. An entry with no usable `entity`
//     draws nothing; `unnamed` collects it so the editor can write it back.
//   - SpatialLightColorCard.packEntities(flat, extras?, unnamed?) is the inverse, run by the
//     editor's single emit funnel, _fireConfigChanged.
//
// Everything here runs the SHIPPED file: the statics are called directly, the card
// normalizes through its REAL setConfig (only the render and the field draw stubbed, as
// projection.test.js does), and the editor is driven through its real setConfig and
// _fireConfigChanged with only its DOM render stubbed. Synthetic ids only.
//
//   node .harness/entities-grouped.test.js [card.js] [baseline.js]
//
// With a baseline (e.g. the v1.58.0 file) every LEGACY config in the corpus and the fuzz is
// also normalized through the baseline's setConfig and must give a deep-equal _config: the
// "old configs behave exactly as before" promise at the level this test can see.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const BASE = process.argv[3] || process.env.BASELINE || null;
const SRC = fs.readFileSync(FILE, 'utf8');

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
// Never fires: the editor's _configFromEditor flag stays up after an emit, which is exactly
// the window in which HA's round trip calls setConfig again.
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.devicePixelRatio = 1;
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };

const loadBoth = (file) => {
  const info = console.info; console.info = () => {};      // the load banner
  try {
    return new Function(`${fs.readFileSync(file, 'utf8')}\nreturn { card: SpatialLightColorCard, editor: SpatialLightColorCardEditor };`)();
  } finally { console.info = info; }
};
const { card: Card, editor: Editor } = loadBoth(FILE);
const Base = BASE ? loadBoth(BASE).card : null;

let fails = 0, oks = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok  ${name}`); oks++; }
  catch (e) { fails++; console.log(`  FAIL ${name}\n       ${String(e && e.message || e).split('\n').slice(0, 6).join('\n       ')}`); }
};
const same = (got, want, msg) => assert.deepStrictEqual(got, want, msg);
const clone = (o) => JSON.parse(JSON.stringify(o));
const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
  return o;
};

// The statics, failing loudly (not with a TypeError deep in a helper) on a build without them.
const unpack = (cfg, ex, un) => {
  if (typeof Card.unpackEntities !== 'function') throw new Error('SpatialLightColorCard.unpackEntities is missing');
  return Card.unpackEntities(cfg, ex, un);
};
const pack = (cfg, ex, un) => {
  if (typeof Card.packEntities !== 'function') throw new Error('SpatialLightColorCard.packEntities is missing');
  return Card.packEntities(cfg, ex, un);
};
// An entry that names no light: a typo'd `entity:` carrying settings, and an HA divider row.
const UNNAMED = [{ entitiy: 'light.b', position: { x: 5, y: 5 }, lumens: 1200, glow: { shape: 'bar' } }, { type: 'divider' }];

const SHORT = ['position', 'size', 'label', 'icon_only', 'icon_rotation', 'icon_mirror', 'glow', 'color', 'lumens', 'group_exempt', 'style'];
const LEGACY = ['positions', 'size_overrides', 'label_overrides', 'icon_only_overrides', 'icon_rotation_overrides',
  'icon_mirror_overrides', 'glow_overrides', 'color_overrides', 'lumens_overrides', 'group_exempt_overrides', 'style_overrides'];
const LEGACY_OF = Object.fromEntries(SHORT.map((s, i) => [s, LEGACY[i]]));
// One value of each kind a user really writes, per key.
const SAMPLE = {
  position: { x: 77.8, y: 19.53 }, size: 40, label: 'Hall', icon_only: true, icon_rotation: 180,
  icon_mirror: 'horizontal', glow: { shape: 'bar', enabled: true, intensity: 0.3 },
  color: { state_on: '#0000FF', state_off: '#000099' }, lumens: 2850, group_exempt: true,
  style: 'opacity: 0.8',
};

// A card through the REAL setConfig. Nothing renders (no hass); the field draw is stubbed.
function cardOf(C, cfg) {
  const o = new C();
  o._requestLightFieldDraw = () => {};
  o._renderAll = () => {};
  o._isInsideEditorPreview = () => false;
  o.setConfig(cfg);
  return o;
}
// `canvas_height_explicit` was a normalized-config key nothing read; v1.60.0 stopped writing it,
// so it is left out of the comparison (a baseline older than v1.60.0 still carries it).
const DEAD_CONFIG_KEYS = ['canvas_height_explicit'];
// v1.61.0 added two normalized keys every card carries (`default_selection: null`,
// `default_selection_idle: 0` when unset, CLAUDE.md §4b); a baseline older than v1.61.0 has neither.
const NEW_CONFIG_KEYS = ['default_selection', 'default_selection_idle'];
const liveConfig = (c) => { const o = Object.assign({}, c); for (const k of DEAD_CONFIG_KEYS.concat(NEW_CONFIG_KEYS)) delete o[k]; return o; };
const cardView = (o) => ({ config: liveConfig(o._config), walls: o._wallGeomVersion, panelKey: o._floatingPosKey() });

// An editor with its DOM render stubbed and every emitted config captured.
function editorOf() {
  const e = new Editor();
  e._renders = 0;
  e._render = () => { e._renders++; };
  e._setDOMValues = () => {};
  e._updateUndoRedoButtons = () => {};
  const emitted = [];
  e.dispatchEvent = (ev) => { if (ev && ev.type === 'config-changed') emitted.push(ev.detail.config); return true; };
  return { e, emitted };
}

// A legacy card that uses every map, an orphan, a non-entity key, coercible strings,
// a duplicate, plus the rest of a realistic config the conversion must not touch.
const LEGACY_RICH = {
  type: 'custom:spatial-light-color-card',
  title: 'Ground floor',
  entities: ['light.a', 'light.hall', 'switch.fan', 'light.b', 'light.a'],
  positions: { 'light.a': { x: 10, y: '20' }, 'light.hall': { x: 77.8, y: 19.53 }, 'switch.fan': { x: 50, y: 50 }, 'light.gone': { x: 1, y: 1 } },
  size_overrides: { 'light.hall': '40', 'light.b': 30 },
  label_overrides: { 'light.hall': 'Hall' },
  icon_only_overrides: { 'switch.fan': true },
  icon_rotation_overrides: { 'light.hall': 180, 'light.b': '90' },
  icon_mirror_overrides: { 'light.b': 'vertical' },
  glow_overrides: { 'light.hall': { shape: 'bar', enabled: true, intensity: 0.3 }, 'light.a': { length: '26%' } },
  color_overrides: { 'light.hall': { state_on: '#0000FF', state_off: '#000099' }, 'switch.fan': '#ff0000' },
  lumens_overrides: { 'light.hall': 2850, 'light.gone': 900 },
  group_exempt_overrides: { 'light.b': true },
  style_overrides: { 'light.a': 'opacity: 0.5', canvas_el_0: 'color: red' },
  glow: { enabled: true, shape: 'round' },
  light_field: { enabled: true },
  glow_walls: [{ x1: 10, y1: 50, x2: 60, y2: 50 }, [0, 0, 0, 100]],
  canvas_elements: [{ type: 'link', id: 'canvas_el_0', position: { x: 5, y: 5 }, icon: 'mdi:home' }],
  default_entity: 'light.hall',
  aspect_ratio: '2:1',
};

console.log('grouped entities: the statics');

check('S1 unpackEntities, packEntities and ENTITY_SETTING_KEYS exist on the shipped card class', () => {
  same([typeof Card.unpackEntities, typeof Card.packEntities, Array.isArray(Card.ENTITY_SETTING_KEYS)], ['function', 'function', true]);
});
check('S2 the short keys, their legacy maps and their write order are exactly the documented eleven', () => {
  same((Card.ENTITY_SETTING_KEYS || []).map(([s, m]) => `${s}->${m}`), SHORT.map((s) => `${s}->${LEGACY_OF[s]}`));
});
check('S3 the same eleven maps as the editor\'s ENTITY_KEYED_OVERRIDES (prune, Cancel and undo agree with pack)', () => {
  same((Card.ENTITY_SETTING_KEYS || []).map(([, m]) => m).sort(), [...Editor.ENTITY_KEYED_OVERRIDES].sort());
});
check('S4 every per-entity map the card\'s setConfig reads is one of them (a twelfth would fail here)', () => {
  const s = SRC.indexOf('\n  setConfig(config) {');
  const body = SRC.slice(s, SRC.indexOf('\n  }\n', s));
  const read = [...new Set([...body.matchAll(/\bconfig\.(\w+)/g)].map((m) => m[1]))]
    .filter((k) => k === 'positions' || /_overrides$/.test(k)).sort();
  same(read, [...LEGACY].sort());
});
check('S5 the file dispatches config-changed exactly once, from _fireConfigChanged, and what it dispatches is packed', () => {
  const sites = [...SRC.matchAll(/new CustomEvent\('config-changed'/g)].length;
  const s = SRC.indexOf('\n  _fireConfigChanged() {');
  const body = SRC.slice(s, SRC.indexOf('\n  }\n', s));
  same([sites, body.includes("new CustomEvent('config-changed'"), /packEntities\(/.test(body.slice(0, body.indexOf('dispatchEvent')))], [1, true, true]);
});

check('U1 a legacy config (bare ids only) comes out deep-equal, as a NEW object with a NEW entities array', () => {
  const x = deepFreeze(clone(LEGACY_RICH));
  const u = unpack(x);
  same(u, clone(LEGACY_RICH));
  assert.ok(u !== x && u.entities !== x.entities, 'shares the input object or its entities array');
});
check('U2 every one of the eleven short keys lands in its legacy map, verbatim', () => {
  const u = unpack({ entities: [Object.assign({ entity: 'light.hall' }, clone(SAMPLE))] });
  same(u.entities, ['light.hall']);
  for (const s of SHORT) same(u[LEGACY_OF[s]], { 'light.hall': SAMPLE[s] }, `${s} -> ${LEGACY_OF[s]}`);
  same(Object.keys(u).sort(), ['entities', ...LEGACY].sort());
});
check('U3 bare, object and mixed entries keep their order', () => {
  const u = unpack({ entities: ['light.a', { entity: 'light.b', lumens: 1 }, 'light.c', { entity: 'light.d' }] });
  same(u.entities, ['light.a', 'light.b', 'light.c', 'light.d']);
  same(u.lumens_overrides, { 'light.b': 1 });
  same(Object.keys(u).sort(), ['entities', 'lumens_overrides']);
});
check('U4 a setting under the entry beats the same id in a top-level map; other ids in that map survive', () => {
  const u = unpack({
    entities: [{ entity: 'light.a', position: { x: 2, y: 2 }, label: 'Entry' }, 'light.b'],
    positions: { 'light.a': { x: 1, y: 1 }, 'light.b': { x: 3, y: 3 }, 'light.gone': { x: 4, y: 4 } },
    label_overrides: { 'light.a': 'Top' },
  });
  same(u.positions, { 'light.a': { x: 2, y: 2 }, 'light.b': { x: 3, y: 3 }, 'light.gone': { x: 4, y: 4 } });
  same(u.label_overrides, { 'light.a': 'Entry' });
});
check('U5 an object entry with no usable string `entity` is dropped, settings and all', () => {
  const u = unpack({ entities: [{}, { entity: '' }, { entity: '   ' }, { entity: 5, lumens: 3 }, { entity: null }, { name: 'x', lumens: 3 }, { type: 'divider' }, 'light.a'] });
  same(u.entities, ['light.a']);
  assert.ok(!('lumens_overrides' in u), 'merged a setting from a dropped entry');
});
check('U6 anything that is not a plain object stays exactly as v1.58.0 kept it (null, numbers, \'\', arrays)', () => {
  const ents = [null, 7, '', ' light.b ', ['light.x'], 'light.a'];
  same(unpack({ entities: ents }).entities, ents);
  same(cardOf(Card, { entities: ents })._config.entities, ents);
});
check('U7 a frozen input is never written, by unpack or by pack', () => {
  const g = deepFreeze({ entities: ['light.a', Object.assign({ entity: 'light.hall', name: 'kept' }, clone(SAMPLE))],
    positions: { 'light.a': { x: 1, y: 1 } }, lumens_overrides: {}, glow_overrides: { 'light.gone': { enabled: false } } });
  const before = JSON.stringify(g);
  const ex = {};
  const flat = unpack(g, ex);
  pack(deepFreeze(flat), deepFreeze(ex));
  same(JSON.stringify(g), before);
});
check('U8 duplicates: every occurrence is kept (each is a marker); a later entry wins a key both set', () => {
  const u = unpack({ entities: ['light.a', { entity: 'light.a', lumens: 5 }, { entity: 'light.a', lumens: 6, size: 40 }, 'light.b'] });
  same(u.entities, ['light.a', 'light.a', 'light.a', 'light.b']);
  same([u.lumens_overrides, u.size_overrides], [{ 'light.a': 6 }, { 'light.a': 40 }]);
});
check('U9 null is a value (moved verbatim, and it wins); undefined is absent', () => {
  const u = unpack({ entities: [{ entity: 'light.a', label: null, size: undefined }], label_overrides: { 'light.a': 'Top' }, size_overrides: { 'light.a': 30 } });
  same([u.label_overrides, u.size_overrides], [{ 'light.a': null }, { 'light.a': 30 }]);
});
check('U10 an empty legacy map with nothing merged is left out; a map that is not an object is left as it is', () => {
  const u = unpack({ entities: ['light.a'], positions: {}, size_overrides: null, label_overrides: [], style_overrides: 'junk' });
  same(u, { entities: ['light.a'], size_overrides: null, label_overrides: [], style_overrides: 'junk' });
  const v = unpack({ entities: [{ entity: 'light.a', label: 'L' }], label_overrides: [] });
  same(v.label_overrides, { 'light.a': 'L' });
});
check('U11 unknown keys on an entry: ignored by the card, collected into `extras` when asked for', () => {
  const cfg = { entities: [{ entity: 'light.a', name: 'Hall', icon: 'mdi:lamp', lumens: 3 }, { entity: 'light.a', secondary_info: 'x' }] };
  const ex = {};
  const u = unpack(cfg, ex);
  same(ex, { 'light.a': { name: 'Hall', icon: 'mdi:lamp', secondary_info: 'x' } });
  same(unpack(cfg), u);
  assert.ok(!/Hall|secondary_info/.test(JSON.stringify(u)), 'an unknown key leaked into the flat config');
});
check('U12 an entry with no usable `entity` is collected into `unnamed` whole, in order; what unpack returns is unchanged', () => {
  const cfg = deepFreeze({ entities: ['light.a', UNNAMED[0], { entity: '  ', size: 3 }, { entity: 'light.c', lumens: 2 }, UNNAMED[1], null] });
  const un = [];
  const u = unpack(cfg, null, un);
  same(un, [UNNAMED[0], { entity: '  ', size: 3 }, UNNAMED[1]]);
  same(u, unpack(cfg));
  same(u.entities, ['light.a', 'light.c', null]);
  assert.ok(!('size_overrides' in u) && !('positions' in u), 'a setting from an unnamed entry was merged');
});

check('P1 an id with no settings is a bare string; with settings an object whose keys follow the documented order', () => {
  // Maps listed in REVERSE order, values for light.hall in every one: the entry must not
  // inherit the config's map order.
  const flat = { entities: ['light.a', 'light.hall'] };
  for (const s of [...SHORT].reverse()) flat[LEGACY_OF[s]] = { 'light.hall': clone(SAMPLE[s]) };
  const g = pack(flat);
  same(g.entities[0], 'light.a');
  same(Object.keys(g.entities[1]), ['entity', ...SHORT]);
  same(g.entities[1], Object.assign({ entity: 'light.hall' }, clone(SAMPLE)));
  for (const m of LEGACY) assert.ok(!(m in g), `${m} survived with nothing left in it`);
});
check('P2 an orphan (id not in entities) stays in its top-level map; a non-entity key too; nothing is dropped', () => {
  const g = pack({ entities: ['light.a'], lumens_overrides: { 'light.a': 1, 'light.gone': 2 },
    style_overrides: { canvas_el_0: 'color: red', 'light.a': 'opacity: 0.5' }, positions: { 'light.gone': { x: 1, y: 1 } } });
  same(g, { entities: [{ entity: 'light.a', lumens: 1, style: 'opacity: 0.5' }],
    lumens_overrides: { 'light.gone': 2 }, style_overrides: { canvas_el_0: 'color: red' }, positions: { 'light.gone': { x: 1, y: 1 } } });
});
check('P3 duplicates: settings ride the FIRST occurrence, later ones stay bare -- the list itself never changes', () => {
  const g = pack({ entities: ['light.a', 'light.b', 'light.a'], size_overrides: { 'light.a': 40 }, positions: { 'light.a': { x: 1, y: 2 } } });
  same(g.entities, [{ entity: 'light.a', position: { x: 1, y: 2 }, size: 40 }, 'light.b', 'light.a']);
});
check('P4 a map that is not an object, and junk or blank ids in entities, are left exactly as they are', () => {
  const g = pack({ entities: ['', '  ', null, 7, 'light.a'], label_overrides: [], size_overrides: null, positions: { '': { x: 1, y: 1 }, 'light.a': { x: 2, y: 2 } } });
  same(g, { entities: ['', '  ', null, 7, { entity: 'light.a', position: { x: 2, y: 2 } }], label_overrides: [], size_overrides: null, positions: { '': { x: 1, y: 1 } } });
});
check('P5 extras go AFTER the known keys and can neither rename the entry nor shadow a known key', () => {
  const g = pack({ entities: ['light.a', 'light.b'], lumens_overrides: { 'light.a': 5 } },
    { 'light.a': { name: 'Hall', entity: 'light.evil', lumens: 999 }, 'light.b': { icon: 'mdi:lamp' }, 'light.gone': { name: 'x' } });
  same(g.entities, [{ entity: 'light.a', lumens: 5, name: 'Hall' }, { entity: 'light.b', icon: 'mdi:lamp' }]);
  same(Object.keys(g.entities[0]), ['entity', 'lumens', 'name']);
});
check('P6 the packed config does not alias the extras it was given', () => {
  const ex = { 'light.a': { tags: ['x'] } };
  const g = pack({ entities: ['light.a'] }, ex);
  g.entities[0].tags.push('y');
  same(ex, { 'light.a': { tags: ['x'] } });
});
check('P7 `unnamed` goes back verbatim at the END of entities, deep-cloned; none (or []) changes nothing', () => {
  const flat = { entities: ['light.a', 'light.b'], lumens_overrides: { 'light.a': 5 } };
  const un = clone(UNNAMED);
  const g = pack(flat, null, un);
  same(g.entities, [{ entity: 'light.a', lumens: 5 }, 'light.b', UNNAMED[0], UNNAMED[1]]);
  g.entities[2].position.x = 99;
  same(un, UNNAMED, 'the packed config aliases the unnamed entries it was given');
  same(pack(flat, null, []), pack(flat));
});

// ---- round trips: a fixed corpus plus a seeded fuzz ----
let seed = 0x2545f491;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const IDS = ['light.a', 'light.b', 'light.c', 'light.hall', 'switch.fan', 'scene.night'];
const ORPHANS = ['light.gone', 'canvas_el_0', '', 'zone_1'];
const VALUES = [0, 1, 40, -3, 2850, 'Hall', '40', '26%', true, false, null, { x: 10, y: 20 }, { enabled: true, intensity: 0.3 },
  { state_on: '#0000FF' }, 'opacity: 0.5', [1, 2]];
const UNKNOWN = ['name', 'icon', 'secondary_info', 'tap_action'];
function fuzzConfig(legacyOnly) {
  const cfg = { type: 'custom:spatial-light-color-card', title: pick(['', 'T']) };
  const n = Math.floor(rnd() * 7);
  cfg.entities = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (legacyOnly || r < 0.4) cfg.entities.push(rnd() < 0.93 ? pick(IDS) : pick([null, 7, '', ' light.a ']));
    else if (r < 0.9) {
      const e = { entity: pick(IDS) };
      for (const s of SHORT) if (rnd() < 0.25) e[s] = pick(VALUES);
      for (const u of UNKNOWN) if (rnd() < 0.1) e[u] = pick(VALUES);
      cfg.entities.push(e);
    } else cfg.entities.push(pick([{}, { entity: '' }, { name: 'x', lumens: 2 }, { entity: 3 }]));
  }
  for (const m of LEGACY) {
    const r = rnd();
    if (r < 0.35) continue;
    if (r < 0.45) { cfg[m] = pick([{}, null, [], 'junk']); continue; }
    cfg[m] = {};
    for (const id of IDS.concat(ORPHANS)) if (rnd() < 0.3) cfg[m][id] = pick(VALUES);
  }
  return cfg;
}
const CORPUS = [
  ['legacy rich', LEGACY_RICH],
  ['grouped (the reported shape)', { entities: [Object.assign({ entity: 'light.hall' }, clone(SAMPLE))] }],
  ['mixed + orphans + per-entity override', { entities: ['light.a', { entity: 'light.b', lumens: 4, name: 'B' }], lumens_overrides: { 'light.b': 1, 'light.gone': 2 }, positions: {} }],
  ['duplicates both ways', { entities: [{ entity: 'light.a', size: 1 }, 'light.a', { entity: 'light.a', label: 'x' }], size_overrides: { 'light.a': 9 } }],
  ['junk and blanks', { entities: [null, '', { entity: '' }, 4, ['light.a'], 'light.a'], positions: { '': { x: 1, y: 1 } }, label_overrides: null }],
  ['empty', { entities: [] }],
];
const FUZZ = Array.from({ length: 400 }, () => fuzzConfig(false));
const FUZZ_LEGACY = Array.from({ length: 150 }, () => fuzzConfig(true));

check('R1 unpack(pack(unpack(X))) deep-equals unpack(X), corpus + 550 fuzzed configs', () => {
  for (const [name, x] of CORPUS.concat(FUZZ.concat(FUZZ_LEGACY).map((c, i) => [`fuzz #${i}`, c]))) {
    const u = unpack(clone(x));
    same(unpack(pack(u)), u, `${name}: ${JSON.stringify(x).slice(0, 300)}`);
  }
});
check('R2 pack(unpack(G)) deep-equals G for every G the editor produces -- entry key order and extras included', () => {
  for (const [name, x] of CORPUS.concat(FUZZ.map((c, i) => [`fuzz #${i}`, c]))) {
    const ex = {};
    const g = pack(unpack(clone(x), ex), ex);
    const ex2 = {};
    const again = pack(unpack(clone(g), ex2), ex2);
    same(again, g, `${name}: ${JSON.stringify(x).slice(0, 300)}`);
    same(JSON.stringify(again.entities), JSON.stringify(g.entities), `${name}: entry key order moved`);
  }
});
check('R3 the editor\'s output is grouped: no legacy map holds an id that is in entities', () => {
  for (const x of CORPUS.map(([, c]) => c).concat(FUZZ)) {
    const g = pack(unpack(clone(x)));
    const ids = new Set(g.entities.filter((id) => typeof id === 'object' && id).map((e) => e.entity)
      .concat(g.entities.filter((id) => typeof id === 'string' && id.trim())));
    for (const m of LEGACY) {
      if (g[m] && typeof g[m] === 'object' && !Array.isArray(g[m])) {
        assert.ok(Object.keys(g[m]).length > 0, `${m} emitted empty`);
        for (const id of Object.keys(g[m])) assert.ok(!ids.has(id), `${m}.${id} stayed top-level`);
      }
    }
  }
});

check('R4 with `unnamed` passed through, nothing is lost: every entry without a usable entity survives pack(unpack(X)), and a second pass is identical', () => {
  for (const [name, x] of CORPUS.concat(FUZZ.map((c, i) => [`fuzz #${i}`, c]))) {
    const ex = {}; const un = [];
    const g = pack(unpack(clone(x), ex, un), ex, un);
    const want = (x.entities || []).filter((e) => e && typeof e === 'object' && !Array.isArray(e)
      && !(typeof e.entity === 'string' && e.entity.trim() !== ''));
    same(g.entities.slice(g.entities.length - want.length), want, `${name}: ${JSON.stringify(x).slice(0, 300)}`);
    const ex2 = {}; const un2 = [];
    same(pack(unpack(clone(g), ex2, un2), ex2, un2), g, `${name}: not stable`);
    same(unpack(g), unpack(clone(x)), `${name}: the card sees something else`);
  }
});

console.log('grouped entities: the card (real setConfig)');

check('C1 a legacy config and its packed form give a deep-equal card _config, wall hash and panel storage key', () => {
  const legacy = cardView(cardOf(Card, deepFreeze(clone(LEGACY_RICH))));
  const packed = pack(unpack(clone(LEGACY_RICH)));
  assert.ok(packed.entities.some((e) => e && typeof e === 'object'), 'the packed form is not grouped');
  same(cardView(cardOf(Card, deepFreeze(packed))), legacy);
});
check('C2 ...and so do 550 fuzzed configs (legacy, grouped and mixed) against the legacy form of the same config', () => {
  for (const x of FUZZ.concat(FUZZ_LEGACY)) {
    const flat = unpack(clone(x));
    const a = cardView(cardOf(Card, deepFreeze(clone(flat))));
    const b = cardView(cardOf(Card, deepFreeze(pack(clone(flat)))));
    const c = cardView(cardOf(Card, deepFreeze(clone(x))));
    same(b, a, JSON.stringify(x).slice(0, 300));
    same(c, a, JSON.stringify(x).slice(0, 300));
  }
});
check('C3 the reported grouped card renders the same as the reported legacy card', () => {
  const legacy = { entities: ['light.hall'], positions: { 'light.hall': { x: 77.80082987551867, y: 19.53125 } },
    icon_rotation_overrides: { 'light.hall': 180 }, glow_overrides: { 'light.hall': { shape: 'bar', enabled: true, intensity: 0.3 } },
    color_overrides: { 'light.hall': { state_on: '#0000FF', state_off: '#000099' } }, lumens_overrides: { 'light.hall': 2850 } };
  const grouped = { entities: [{ entity: 'light.hall', position: { x: 77.80082987551867, y: 19.53125 }, icon_rotation: 180,
    glow: { shape: 'bar', enabled: true, intensity: 0.3 }, color: { state_on: '#0000FF', state_off: '#000099' }, lumens: 2850 }] };
  same(cardView(cardOf(Card, deepFreeze(grouped))), cardView(cardOf(Card, deepFreeze(legacy))));
  same(pack(legacy), grouped);
});
check('C4 a deep-frozen grouped config goes through setConfig without a throw and comes out as plain ids', () => {
  const g = deepFreeze({ entities: ['light.a', { entity: 'light.b', position: { x: 1, y: 2 } }, { name: 'no entity' }] });
  const o = cardOf(Card, g);
  same(o._config.entities, ['light.a', 'light.b']);
  same(o._config.positions['light.b'], { x: 1, y: 2 });
});
check('C5 getStubConfig carries no empty per-entity maps, and normalizes exactly as it did with them', () => {
  const stub = Card.getStubConfig({}, ['light.a', 'switch.x', 'light.b']);
  for (const m of LEGACY) assert.ok(!(m in stub), `stub still emits ${m}`);
  const withEmpties = Object.assign({}, stub, Object.fromEntries(LEGACY.map((m) => [m, {}])));
  same(cardView(cardOf(Card, stub)), cardView(cardOf(Card, withEmpties)));
});
check('C7 a null per-light colour (YAML `color:` with nothing after it) is read as no colour, in either form', () => {
  // Up to v1.59.0 _generateYAML (the YAML export nothing could open) ran on every full
  // render, so a throw there was a card that never drew; v1.60.0 deleted it. The YAML half
  // below still runs against a build that has the generator. Every colour reader skips null.
  for (const cfg of [{ entities: [{ entity: 'light.a', color: null }, { entity: 'light.b', color: '#ff0000' }] },
    { entities: ['light.a', 'light.b'], color_overrides: { 'light.a': null, 'light.b': '#ff0000' } }]) {
    const o = cardOf(Card, deepFreeze(clone(cfg)));
    if (typeof o._generateYAML === 'function') {
      let yaml;
      try { yaml = o._generateYAML(); } catch (e) { throw new Error(`${JSON.stringify(cfg)}: _generateYAML threw ${e.message}`); }
      const block = (yaml.split('\ncolor_overrides:\n')[1] || '').split(/\n(?! )/)[0];
      same(block, '  light.b: "#ff0000"', `${JSON.stringify(cfg)}: unexpected colour block`);
    }
    // "No colour" is whatever this build paints a light with none (orange up to v1.59.0, white
    // since v1.60.0; colorless-lights.test.js pins which), read off a card with no colour at all.
    const none = cardOf(Card, deepFreeze({ entities: ['light.a'] }))._resolveEntityColor('light.a', true, {});
    same([o._resolveEntityColor('light.a', true, {}), o._explicitOffColor('light.a')], [none, null]);
  }
});
if (Base) {
  check('C6 every LEGACY config (corpus + 150 fuzzed) normalizes to the baseline\'s _config, wall hash and panel key', () => {
    const legacy = [LEGACY_RICH, Card.getStubConfig({}, ['light.a'])].concat(FUZZ_LEGACY);
    for (const x of legacy) same(cardView(cardOf(Card, deepFreeze(clone(x)))), cardView(cardOf(Base, deepFreeze(clone(x)))), JSON.stringify(x).slice(0, 300));
  });
}

console.log('grouped entities: the editor');

const GROUPED = {
  type: 'custom:spatial-light-color-card',
  entities: ['light.a', { entity: 'light.hall', position: { x: 70, y: 20 }, label: 'Hall', lumens: 2850, name: 'kept', icon: 'mdi:lamp' }, 'light.b'],
  lumens_overrides: { 'light.gone': 900 },
  glow: { enabled: true },
};
const FLAT = {
  type: 'custom:spatial-light-color-card',
  entities: ['light.a', 'light.hall', 'light.b'],
  positions: { 'light.hall': { x: 70, y: 20 } },
  label_overrides: { 'light.hall': 'Hall' },
  lumens_overrides: { 'light.gone': 900, 'light.hall': 2850 },
  glow: { enabled: true },
};

check('E1 setConfig, normal path: the internal model is FLAT, unknown entry keys are kept aside, one render', () => {
  const { e } = editorOf();
  e.setConfig(deepFreeze(clone(GROUPED)));
  same(e._config, FLAT);
  same(e._entityExtras, { 'light.hall': { name: 'kept', icon: 'mdi:lamp' } });
  same(e._renders, 1);
});
check('E2 setConfig, _configFromEditor path (HA\'s echo of our own emit): FLAT too, and still no render', () => {
  const { e } = editorOf();
  e._configFromEditor = true;
  e.setConfig(deepFreeze(clone(GROUPED)));
  same([e._config, e._entityExtras, e._renders, e._configFromEditor], [FLAT, { 'light.hall': { name: 'kept', icon: 'mdi:lamp' } }, 0, false]);
});
check('E3 _fireConfigChanged converts a LEGACY card on its first save: grouped, orphans top-level, no legacy key for a listed id', () => {
  const { e, emitted } = editorOf();
  e.setConfig(deepFreeze(clone(LEGACY_RICH)));
  e._fireConfigChanged();
  same(emitted.length, 1);
  const g = emitted[0];
  same(g, pack(unpack(clone(LEGACY_RICH))));
  same(g.entities[1], { entity: 'light.hall', position: { x: 77.8, y: 19.53 }, size: '40', label: 'Hall', icon_rotation: 180,
    glow: { shape: 'bar', enabled: true, intensity: 0.3 }, color: { state_on: '#0000FF', state_off: '#000099' }, lumens: 2850 });
  same([g.positions, g.lumens_overrides, g.style_overrides], [{ 'light.gone': { x: 1, y: 1 } }, { 'light.gone': 900 }, { canvas_el_0: 'color: red' }]);
  for (const m of ['size_overrides', 'label_overrides', 'icon_only_overrides', 'icon_rotation_overrides', 'icon_mirror_overrides',
    'glow_overrides', 'color_overrides', 'group_exempt_overrides']) assert.ok(!(m in g), `${m} still top-level`);
  // the duplicate light.a: its settings on the first occurrence, the second one bare
  same([g.entities.length, g.entities[0], g.entities[4]],
    [5, { entity: 'light.a', position: { x: 10, y: '20' }, glow: { length: '26%' }, style: 'opacity: 0.5' }, 'light.a']);
});
check('E4 the echo of that emit restores the very same flat model, and the next emit is identical', () => {
  const { e, emitted } = editorOf();
  e.setConfig(clone(LEGACY_RICH));
  const before = clone(e._config);
  e._fireConfigChanged();
  e.setConfig(deepFreeze(emitted[0]));                 // flag still up: HA's round trip
  same(e._config, before);
  e._fireConfigChanged();
  same(emitted[1], emitted[0]);
});
check('E5 the existing writers keep working on the echoed model: a write lands on the entry, a clear leaves no `{}` behind', () => {
  const { e, emitted } = editorOf();
  e.setConfig(clone(GROUPED));
  e._fireConfigChanged();
  e.setConfig(emitted[0]);
  // what the per-entity field handlers do
  if (!e._config.positions) e._config.positions = {};
  e._config.positions['light.a'] = { x: 5, y: 6 };
  delete e._config.label_overrides['light.hall'];
  e._fireConfigChanged();
  const g = emitted[1];
  same(g.entities, [{ entity: 'light.a', position: { x: 5, y: 6 } },
    { entity: 'light.hall', position: { x: 70, y: 20 }, lumens: 2850, name: 'kept', icon: 'mdi:lamp' }, 'light.b']);
  assert.ok(!('label_overrides' in g) && !('positions' in g), 'an emptied map was emitted');
});
check('E6 unknown entry keys survive the editor round trip, after the known keys, on every emit', () => {
  const { e, emitted } = editorOf();
  e.setConfig(clone(GROUPED));
  e._fireConfigChanged();
  e.setConfig(emitted[0]);
  e._fireConfigChanged();
  for (const g of emitted) same(Object.keys(g.entities[1]), ['entity', 'position', 'label', 'lumens', 'name', 'icon']);
  same(emitted[1], emitted[0]);
  same(emitted[0], Object.assign(clone(GROUPED), { entities: [GROUPED.entities[0], { entity: 'light.hall', position: { x: 70, y: 20 },
    label: 'Hall', lumens: 2850, name: 'kept', icon: 'mdi:lamp' }, 'light.b'] }));
});
check('E7 removing a light takes its unknown keys with it; undo/Cancel (the entity snapshot) brings them back', () => {
  const { e, emitted } = editorOf();
  e.setConfig(clone(GROUPED));
  const snap = e._entityStateSnapshot();
  e._config.entities = e._config.entities.filter((id) => id !== 'light.hall');
  e._pruneEntityKeys('light.hall');
  e._fireConfigChanged();
  assert.ok(!/kept|light\.hall/.test(JSON.stringify(emitted[0])), 'the removed light left something behind');
  e.setConfig(emitted[0]);
  e._applyEntityStateSnapshot(snap);
  e._fireConfigChanged();
  same(emitted[1].entities[1], { entity: 'light.hall', position: { x: 70, y: 20 }, label: 'Hall', lumens: 2850, name: 'kept', icon: 'mdi:lamp' });
});
check('E8 the emitted config normalizes in the card exactly like the config the editor was given', () => {
  for (const x of [LEGACY_RICH, GROUPED].concat(FUZZ.slice(0, 120))) {
    const { e, emitted } = editorOf();
    e.setConfig(deepFreeze(clone(x)));
    e._fireConfigChanged();
    same(cardView(cardOf(Card, deepFreeze(emitted[0]))), cardView(cardOf(Card, deepFreeze(clone(x)))), JSON.stringify(x).slice(0, 300));
  }
});
check('E9 the editor never deletes an entry with no usable `entity` (v1.58.0 kept it verbatim): it rides every save at the end of the list', () => {
  const { e, emitted } = editorOf();
  e.setConfig(deepFreeze({ entities: ['light.a', UNNAMED[0], 'light.hall', UNNAMED[1]], label_overrides: { 'light.hall': 'Hall' } }));
  same(e._config.entities, ['light.a', 'light.hall']);              // the model and its writers never see them
  e._config.positions = { 'light.a': { x: 1, y: 2 } };
  e._fireConfigChanged();
  same(emitted[0].entities, [{ entity: 'light.a', position: { x: 1, y: 2 } }, { entity: 'light.hall', label: 'Hall' }, UNNAMED[0], UNNAMED[1]]);
  e.setConfig(deepFreeze(emitted[0]));                              // HA's echo (flag still up)
  e._fireConfigChanged();
  same(emitted[1], emitted[0]);
  const fresh = editorOf();                                         // a fresh editor on the saved card
  fresh.e.setConfig(deepFreeze(clone(emitted[0])));
  fresh.e._config.entities = fresh.e._config.entities.filter((id) => id !== 'light.hall');
  fresh.e._pruneEntityKeys('light.hall');
  fresh.e._fireConfigChanged();
  same(fresh.emitted[0].entities, [{ entity: 'light.a', position: { x: 1, y: 2 } }, UNNAMED[0], UNNAMED[1]]);
  // ...and the card still draws exactly what it drew without them
  same(cardView(cardOf(Card, deepFreeze(emitted[0]))),
    cardView(cardOf(Card, deepFreeze({ entities: ['light.a', 'light.hall'], positions: { 'light.a': { x: 1, y: 2 } }, label_overrides: { 'light.hall': 'Hall' } }))));
});

console.log(`\n${oks} ok, ${fails} failing${BASE ? '' : ' (no baseline given: the legacy-vs-baseline comparison C6 was skipped)'}`);
if (fails) process.exit(1);
console.log('grouped entities pinned against shipped code');
