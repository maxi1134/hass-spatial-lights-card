// Pins WHICH LIGHTS PROJECT now that the light field is the card's only renderer (v1.58.0).
//
// D1, one helper (_lightProjects): an AUTHORED `enabled` decides -- the card's `glow.enabled`
// or a per-entity override's, merged by _getGlowConfig -- and with none, `light_field.enabled:
// true` (the documented one-liner) turns the light on. Otherwise it stays dark.
// D2, the card-level getter (_fieldActive, "the field is the painter"): a 2D canvas, no failure
// latch, and light_field.enabled true OR some entity on the card for which _lightProjects says
// yes (the same helper the loop asks, so the two cannot disagree). A card that projects nothing
// -- including glow.enabled true with every light overridden off, and an enabled: true override
// for an entity that is not on the card -- keeps no field canvas, keeps its .light-halo markers,
// and pays nothing per update.
// F4, halos per light: an icon-only / minimal-ui marker keeps its .light-halo unless the field is
// live AND paints that light (light_field.enabled true answers for every light at once, as
// v1.57.0's `!_fieldActive` gate did). F3, editor: a glow block with no emission key shows and
// seeds the round pool it paints, exactly, on turned plans too.
//
// Runs the SHIPPED class: the whole candidate file is evaluated with just enough browser
// stubbed (as field-scratch.test.js does), configs go through the REAL setConfig, and the field
// loop is the REAL _renderLightField with only its canvas plumbing and fill painter recorded.
// Nothing here re-implements the rule; the matrix states the expected answers.
//
//   node .harness/projection.test.js [card.js] [baseline.js]
// With a baseline (e.g. the v1.57.0 file) every config that has light_field.enabled true is
// also checked to give the baseline's _fieldActive, projected set and halos, which is the
// "byte-identical for the owner's dashboard" promise at the level this test can see; every
// other row that moved is listed (not asserted).
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const BASE = process.argv[3] || process.env.BASELINE || null;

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
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.devicePixelRatio = 1;

const loadBoth = (file) => new Function(`${fs.readFileSync(file, 'utf8')}\nreturn { card: SpatialLightColorCard, editor: SpatialLightColorCardEditor };`)();
const load = (file) => loadBoth(file).card;
const BOTH = loadBoth(FILE);
const Card = BOTH.card;
const Editor = BOTH.editor;
const Base = BASE ? load(BASE) : null;
const SRC = fs.readFileSync(FILE, 'utf8');

let fails = 0, oks = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { console.log(`FAIL ${name}: got ${g} want ${w}`); fails++; } else { console.log(`  ok  ${name}`); oks++; }
};

// ---- the shipped source must route both readers through the one helper ----
function body(src, head) {
  const s = src.indexOf(head);
  if (s < 0) return null;
  const e = src.indexOf('\n  }\n', s);
  return src.slice(s, e);
}
{
  const getter = body(SRC, '  get _fieldActive() {');
  const loop = body(SRC, '  _renderLightField(targetCanvas, targetRect, view) {');
  eq('S1 _lightProjects and _anyLightProjects exist on the shipped class',
    [typeof Card.prototype._lightProjects, typeof Card.prototype._anyLightProjects], ['function', 'function']);
  eq('S2 _fieldActive reads _anyLightProjects (and no light_field.enabled of its own)',
    [!!getter && getter.includes('this._anyLightProjects()'), !!getter && /light_field\s*\.\s*enabled/.test(getter)], [true, false]);
  eq('S3 the field loop gates on _lightProjects, not on its own copy of the rule',
    [!!loop && loop.includes('this._lightProjects(entityId, gc)'), !!loop && /enabled_set\s*&&\s*!gc\.enabled/.test(loop)], [true, false]);
}

// ---- a card through the REAL setConfig, with only plumbing stubbed ----
const IDS = ['light.a', 'light.b'];
const lamp = (id) => ({ entity_id: id, state: 'on',
  attributes: { brightness: 200, rgb_color: [255, 160, 60], color_mode: 'rgb', supported_color_modes: ['rgb'] } });
function mk(C, cfg) {
  const o = new C();
  o._requestLightFieldDraw = () => {};          // setConfig asks for a draw; the draw is driven below
  o._renderAll = () => {};                      // a later setConfig re-renders; the DOM is not under test
  o.setConfig(Object.assign({ type: 'custom:spatial-light-color-card', entities: IDS.slice(),
    positions: { 'light.a': { x: 30, y: 40 }, 'light.b': { x: 70, y: 60 } } }, JSON.parse(JSON.stringify(cfg))));
  o._hass = { states: Object.fromEntries(IDS.map((id) => [id, lamp(id)])) };
  return o;
}
// The REAL _renderLightField on an explicit target canvas (the editor-canvas entry point,
// which skips the in-card incremental path): which entities reach the fill painter?
function projected(o) {
  const ctx = { setTransform() {}, clearRect() {}, translate() {}, save() {}, restore() {}, globalCompositeOperation: 'source-over' };
  const cv = { width: 0, height: 0, getContext: () => ctx };
  const filled = new Set();
  let wallsOnly = false;
  o._sizeFieldCanvas = () => 1;
  o._prepareOccluders = () => ({ segs: [], doors: [], token: '#t' });
  o._visibilityPolygonCached = () => [0, 0, 10, 0, 10, 10];
  o._fillFieldPolygon = (c, em, poly, rgb, alpha, slot) => { filled.add(slot.split('#')[0]); };
  o._drawFieldWalls = () => { if (!filled.size) wallsOnly = true; };
  o._renderLightField(cv, { width: 400, height: 300 });
  return { lit: [...filled].sort(), wallsOnly };
}
// A build without the helper (v1.57.0) reports 'none' rather than throwing, so the whole
// matrix still prints and shows which cells moved.
const per = (o) => IDS.map((id) => (typeof o._lightProjects === 'function' ? o._lightProjects(id) : 'none'));

// name, config, [_fieldActive, _fieldCanvasNeeded, _lightProjects(a), _lightProjects(b), lit]
const MATRIX = [
  ['M1 nothing configured', {},
    [false, false, false, false, []]],
  ['M2 light_field true, glow absent', { light_field: { enabled: true } },
    [true, true, true, true, IDS]],
  ['M2s light_field: true shorthand', { light_field: true },
    [true, true, true, true, IDS]],
  ['M3 light_field true, glow.enabled false', { light_field: { enabled: true }, glow: { enabled: false } },
    [true, true, false, false, []]],
  ['M4 light_field true, card off, override a enabled true', { light_field: { enabled: true }, glow: { enabled: false },
    glow_overrides: { 'light.a': { enabled: true } } },
    [true, true, true, false, ['light.a']]],
  ['M5 light_field true, override a enabled false', { light_field: { enabled: true },
    glow_overrides: { 'light.a': { enabled: false } } },
    [true, true, false, true, ['light.b']]],
  ['M6 glow.enabled true, light_field absent', { glow: { enabled: true } },
    [true, true, true, true, IDS]],
  ['M7 glow.enabled true, light_field false', { glow: { enabled: true }, light_field: { enabled: false } },
    [true, true, true, true, IDS]],
  ['M8 overrides only, a enabled true', { glow_overrides: { 'light.a': { enabled: true } } },
    [true, true, true, false, ['light.a']]],
  ['M9 overrides only, intensity (no enabled)', { glow_overrides: { 'light.a': { intensity: 0.4 } } },
    [false, false, false, false, []]],
  ['M10 glow.enabled true, override a enabled false', { glow: { enabled: true }, glow_overrides: { 'light.a': { enabled: false } } },
    [true, true, false, true, ['light.b']]],
  ['M11 glow params, no enabled, light_field absent', { glow: { shape: 'round', intensity: 0.3 } },
    [false, false, false, false, []]],
  ['M12 nothing projects but show_walls always + walls', { light_field: { show_walls: 'always' }, glow_walls: [[10, 50, 60, 50]] },
    [false, true, false, false, []]],
  // The card-level answer is exact without light_field.enabled: these project nothing, so they
  // keep no canvas (and their halos, below). RM's first cut said yes to both.
  ['M15 glow.enabled true, every light overridden off', { glow: { enabled: true },
    glow_overrides: { 'light.a': { enabled: false }, 'light.b': { enabled: false } } },
    [false, false, false, false, []]],
  ['M16 enabled: true override for an entity not on the card', { glow_overrides: { 'light.gone': { enabled: true } } },
    [false, false, false, false, []]],
  ['M17 ...the same, with show_walls always + walls: walls-only canvas', { glow: { enabled: true },
    glow_overrides: { 'light.a': { enabled: false }, 'light.b': { enabled: false } },
    light_field: { show_walls: 'always' }, glow_walls: [[10, 50, 60, 50]] },
    [false, true, false, false, []]],
  // ...while light_field.enabled true keeps v1.57.0's answer (canvas, nothing lit).
  ['M18 light_field true, every light overridden off', { light_field: { enabled: true },
    glow_overrides: { 'light.a': { enabled: false }, 'light.b': { enabled: false } } },
    [true, true, false, false, []]],
];

Card._canvas2dSupported = true;
if (Base) Base._canvas2dSupported = true;
for (const [name, cfg, want] of MATRIX) {
  const o = mk(Card, cfg);
  const p = projected(o);
  eq(name, [o._fieldActive, o._fieldCanvasNeeded, ...per(o), p.lit], want);
  if (!o._fieldActive) eq(`${name}: no field -> the loop is not reached (walls-only branch)`, p.lit.length, 0);
  // The baseline: identical for every light_field.enabled-true config.
  if (Base && o._config.light_field.enabled === true) {
    const b = mk(Base, cfg);
    eq(`${name}: = v1.57.0 (_fieldActive, lit)`, [o._fieldActive, p.lit], [b._fieldActive, projected(b).lit]);
  }
}

// ---- D2's other two conditions ----
{
  Card._canvas2dSupported = false;
  const o = mk(Card, { light_field: { enabled: true }, glow: { enabled: true } });
  eq('M13 no 2D canvas: _fieldActive false, no field canvas even with walls shown always',
    [o._fieldActive, o._fieldCanvasNeeded], [false, false]);
  Card._canvas2dSupported = true;
}
{
  const o = mk(Card, { light_field: { enabled: true } });
  o._fieldFailed = true;
  eq('M14 _fieldFailed: _fieldActive false, _lightProjects still answers per light (nothing paints)',
    [o._fieldActive, ...per(o), projected(o).lit], [false, true, true, []]);
  o.setConfig({ type: 'custom:spatial-light-color-card', entities: IDS.slice(), light_field: { enabled: true } });
  eq('M14 setConfig clears the latch', o._fieldActive, true);
}

// ---- the memo: repeat reads do no per-light work, and it follows its inputs ----
if (typeof Card.prototype._lightProjects !== 'function') {
  eq('P0 the card has _lightProjects', typeof Card.prototype._lightProjects, 'function');
} else {
  const o = mk(Card, { glow: { enabled: true } });
  // Count the per-light questions the getter asks across 50 reads of an unchanged config.
  let asks = 0;
  const orig = o._lightProjects.bind(o);
  o._lightProjects = (id, gc) => { asks++; return orig(id, gc); };
  o._projectsMemo = null;
  const reads = [];
  for (let i = 0; i < 50; i++) reads.push(o._fieldActive);
  eq('P1 50 reads on an unchanged config ask at most one walk of the entities', [asks <= IDS.length, reads.every((r) => r === true)], [true, true]);
  o.setConfig({ type: 'custom:spatial-light-color-card', entities: IDS.slice() });
  eq('P2 a new config (setConfig) is a new answer', o._fieldActive, false);
  o.setConfig({ type: 'custom:spatial-light-color-card', entities: IDS.slice(), glow: { enabled: true } });
  eq('P3 ...and back', o._fieldActive, true);
  // The card's own add / remove replace `entities` (a new array), which is part of the key.
  const q = mk(Card, { glow_overrides: { 'light.c': { enabled: true } } });
  const before = q._fieldActive;
  q._config.entities = [...q._config.entities, 'light.c'];
  eq('P4 a new entities array is a new answer (override for a light that arrives)', [before, q._fieldActive], [false, true]);
  // Nothing authored `enabled: true`: no per-light walk at all.
  const r = mk(Card, { glow_overrides: { 'light.a': { intensity: 0.4 } } });
  let rAsks = 0;
  const rOrig = r._lightProjects.bind(r);
  r._lightProjects = (id, gc) => { rAsks++; return rOrig(id, gc); };
  r._projectsMemo = null;
  eq('P5 with no authored enabled: true the getter asks no light', [r._fieldActive, rAsks], [false, 0]);
}

// ---- markup: halos, per light (F4) ----
// A halo is emitted for an icon-only / minimal-ui marker unless the field is live AND paints
// that light: light_field.enabled true answers for every light at once (v1.57.0's `!_fieldActive`
// gate, unchanged), otherwise _lightProjects decides per light. `markers` returns, per entity,
// whether its marker carries a halo / a .light-glow, read off the REAL _renderLightsHTML.
const markers = (C, cfg) => {
  const o = mk(C, cfg);
  o._hass = Object.assign(o._hass, { entities: {}, devices: {}, areas: {}, themes: {} });
  const html = o._renderLightsHTML();
  const per = {};
  const parts = html.split(/(?=<div class="light )/).filter((x) => /data-entity="/.test(x));
  for (const part of parts) {
    const id = /data-entity="([^"]+)"/.exec(part)[1];
    per[id] = { halo: /class="light-halo"/.test(part), glow: /light-glow/.test(part) };
  }
  return { o, per, halos: IDS.filter((id) => per[id] && per[id].halo), glows: IDS.filter((id) => per[id] && per[id].glow) };
};
{
  const halos = (cfg) => { const m = markers(Card, Object.assign({ icon_only_mode: true }, cfg)); return [m.halos, m.glows.length, m.o._fieldCanvasNeeded]; };
  eq('H1 nothing configured: both halos, no canvas', halos({}), [IDS, 0, false]);
  eq('H2 every light overridden off: both halos, no canvas',
    halos({ glow: { enabled: true }, glow_overrides: { 'light.a': { enabled: false }, 'light.b': { enabled: false } } }), [IDS, 0, false]);
  eq('H3 stale enabled: true override: both halos, no canvas', halos({ glow_overrides: { 'light.gone': { enabled: true } } }), [IDS, 0, false]);
  eq('H4 glow.enabled true: the field paints both, no halos', halos({ glow: { enabled: true } }), [[], 0, true]);
  eq('H5 light_field true: the field paints, no halos (v1.57.0)', halos({ light_field: { enabled: true } }), [[], 0, true]);
  // F4: a former-classic card (glow.enabled, no light_field.enabled) with one light overridden
  // off: the field paints light.b, and light.a -- which nothing paints -- keeps its halo.
  eq('H6 former-classic icon-only card, light.a overridden off: halo on light.a only, canvas',
    halos({ glow: { enabled: true }, glow_overrides: { 'light.a': { enabled: false } } }), [['light.a'], 0, true]);
  eq('H7 ...the same in minimal_ui',
    (() => { const m = markers(Card, { minimal_ui: true, glow: { enabled: true }, glow_overrides: { 'light.a': { enabled: false } } }); return [m.halos, m.o._fieldActive]; })(),
    [['light.a'], true]);
  eq('H8 override-only card (light.a forced on): light.b keeps its halo', halos({ glow_overrides: { 'light.a': { enabled: true } } }), [['light.b'], 0, true]);
  // light_field.enabled true: unchanged from v1.57.0 -- no halo on ANY marker while the field is
  // live, the light overridden off included.
  eq('H9 light_field true, light.a overridden off: no halos (v1.57.0)',
    halos({ light_field: { enabled: true }, glow_overrides: { 'light.a': { enabled: false } } }), [[], 0, true]);
  eq('H10 light_field true, every light overridden off: no halos (v1.57.0)',
    halos({ light_field: { enabled: true }, glow_overrides: { 'light.a': { enabled: false }, 'light.b': { enabled: false } } }), [[], 0, true]);
  eq('H11 light_field true, glow.enabled false: no halos (v1.57.0)',
    halos({ light_field: { enabled: true }, glow: { enabled: false } }), [[], 0, true]);
  // No live field: every marker gets one, whatever projects.
  Card._canvas2dSupported = false;
  eq('H12 no 2D canvas, glow.enabled true: both halos', halos({ glow: { enabled: true } }), [IDS, 0, false]);
  Card._canvas2dSupported = true;
  {
    const m = markers(Card, { icon_only_mode: true, glow: { enabled: true } });
    m.o._fieldFailed = true;
    m.o._hass = Object.assign(m.o._hass, { entities: {}, devices: {}, areas: {}, themes: {} });
    const html = m.o._renderLightsHTML();
    eq('H13 _fieldFailed latch: both halos', (html.match(/class="light-halo"/g) || []).length, 2);
  }
  // The shipped gate: per light, with light_field.enabled true short-circuiting before the helper.
  const gate = (() => { const i = SRC.indexOf('const haloHtml'); return i < 0 ? '' : SRC.slice(i, SRC.indexOf(';', i)); })();
  eq('H14 the halo gate asks _fieldActive, the light_field flag and _lightProjects(entity_id)',
    [/this\._fieldActive/.test(gate), /lfOn/.test(gate), /this\._lightProjects\(entity_id\)/.test(gate)], [true, true, true]);
}

// ---- keys D4 keeps accepting, inert ----
{
  const o = mk(Card, { glow: { enabled: true, shape: 'round', width: '30%', blur: 40, edge_softness: 0.8 },
    glow_overrides: { 'light.a': { blur: 3, edge_softness: 0.2 } } });
  eq('K1 blur / edge_softness still normalized (accepted, not stripped)',
    [o._config.glow.blur, o._config.glow.edge_softness, o._config.glow_overrides['light.a'].blur, o._config.glow_overrides['light.a'].edge_softness],
    [40, 0.8, 3, 0.2]);
  const emA = o._getFieldEmitter('light.a', o._getGlowConfig('light.a'), { width: 400, height: 300 }, 1);
  const p = mk(Card, { glow: { enabled: true, shape: 'round', width: '30%' } });
  const emB = p._getFieldEmitter('light.a', p._getGlowConfig('light.a'), { width: 400, height: 300 }, 1);
  eq('K2 ...and inert: the emitter is the same without them', JSON.stringify(emA), JSON.stringify(emB));
}

// ---- editor: a glow block with no emission key shows, and seeds, the pool it paints ----
if (typeof Editor.prototype._glowPoolEmission !== 'function') {
  eq('E0 the editor has _glowPoolEmission', typeof Editor.prototype._glowPoolEmission, 'function');
} else {
  const pool = (cfg) => { const e = Object.create(Editor.prototype); e._config = cfg; return e._glowPoolEmission(); };
  eq('E1 bare glow: the pool, round at twice the default 19% reach', pool({ glow: { enabled: true } }), { shape: 'round', width: '38%', falloff: 'smooth' });
  eq('E2 no glow block at all: the same pool', pool({}), { shape: 'round', width: '38%', falloff: 'smooth' });
  eq('E3 px reach and a light_field falloff', pool({ glow: { enabled: true }, light_field: { radius: 150, falloff: 'linear' } }),
    { shape: 'round', width: 300, falloff: 'linear' });
  eq('E4 any authored emission key (intensity): no pool', pool({ glow: { enabled: true, intensity: 0.4 } }), null);
  eq('E5 blur alone still counts as authored (params_set), so no pool', pool({ glow: { enabled: true, blur: 12 } }), null);
  // The seeded block paints exactly the pool: same emitter, field for field.
  const em = (cfg) => { const o = mk(Card, cfg); return o._getFieldEmitter('light.a', o._getGlowConfig('light.a'), { width: 400, height: 300 }, 0.8); };
  for (const [name, lf] of [['default reach', undefined], ['12.5% reach, linear', { radius: '12.5%', falloff: 'linear' }], ['px reach', { radius: 90 }]]) {
    const p = pool({ glow: { enabled: true }, light_field: lf });
    const seeded = Object.assign({ enabled: true, shape: p.shape, width: p.width }, p.falloff !== 'smooth' ? { falloff: p.falloff } : {});
    eq(`E6 seeded block paints the pool exactly (${name})`, JSON.stringify(em({ glow: seeded, light_field: lf })), JSON.stringify(em({ glow: { enabled: true }, light_field: lf })));
  }
  // ...under a turned plan too. _getGlowConfig turns an authored block's direction with the
  // plan while the pool's is fixed at 0, so the seed also writes the direction that turns back
  // to exactly 0 (360 - plan_rotation): the seeded disc is then solved in the pool's own frame.
  // Without it only `rot` differed here -- and in Chrome, on a 59-wall plan, 4156-26613 field
  // pixels moved by up to 255 levels along shadow edges at 90 / 270.
  eq('E1r turned plan: the pool carries the direction that turns back to 0',
    [90, 180, 270].map((r) => pool({ plan_rotation: r, glow: { enabled: true } }).direction), [270, 180, 90]);
  eq('E1u unturned plan: no direction key', 'direction' in pool({ plan_rotation: 0, glow: { enabled: true } }), false);
  for (const rot of [90, 180, 270]) {
    for (const [name, lf] of [['default reach', undefined], ['12.5% reach, exponential', { radius: '12.5%', falloff: 'exponential' }], ['px reach', { radius: 90 }]]) {
      const p = pool({ plan_rotation: rot, glow: { enabled: true }, light_field: lf });
      const seeded = Object.assign({ enabled: true, shape: p.shape, width: p.width, direction: p.direction },
        p.falloff !== 'smooth' ? { falloff: p.falloff } : {});
      const a = em({ plan_rotation: rot, glow: seeded, light_field: lf });
      const b = em({ plan_rotation: rot, glow: { enabled: true }, light_field: lf });
      eq(`E7 seeded = pool exactly on a plan turned ${rot} (${name}; rot ${a.rot} vs ${b.rot})`, JSON.stringify(a), JSON.stringify(b));
    }
  }
  // The shipped seed writes every key _glowPoolEmission returns, direction included.
  const seedSrc = (() => { const i = SRC.indexOf('const ensureGlowEmission'); return i < 0 ? '' : SRC.slice(i, SRC.indexOf('\n    };', i)); })();
  eq('E7s ensureGlowEmission writes shape, width, falloff and direction',
    ['glow.shape = pool.shape', 'glow.width = pool.width', 'glow.falloff = pool.falloff', 'glow.direction = pool.direction'].map((k) => seedSrc.includes(k)),
    [true, true, true, true]);
  // Every emission writer in the editor goes through the seed: count the writers of
  // this._config.glow.<emission key> / glow[key] and the ensureGlowEmission() calls before them.
  {
    const ed = SRC.slice(SRC.indexOf('const ensureGlowEmission'), SRC.indexOf('// --- Glow Walls ---'));
    const handlers = ed.split(/addEventListener\(|const parseCustomShape = /).slice(1);
    const writers = handlers.filter((h) => /this\._config\.glow(\.(?!enabled\b)\w+|\[key\])\s*=(?!=)/.test(h) || /delete this\._config\.glow/.test(h));
    const unseeded = writers.filter((h) => !/ensureGlowEmission\(\)/.test(h) && !/parseCustomShape\b/.test(h.slice(0, 40)));
    eq('E7w every editor emission writer seeds first', [writers.length > 0, unseeded.length], [true, 0]);
  }
  // And the template: Show walls sits outside both blocks the master switch hides.
  let html = '';
  const ed = new Editor();
  ed.attachShadow = () => null;
  ed.shadowRoot = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
  Object.defineProperty(ed.shadowRoot, 'innerHTML', { set(v) { html = v; }, get() { return html; } });
  ed._hass = { states: {}, entities: {}, devices: {}, areas: {}, themes: {} };
  ed._config = { type: 'custom:spatial-light-color-card', entities: IDS.slice(), light_field: { enabled: true }, glow: { enabled: false } };
  try { ed._render(); } catch (e) { /* listeners need a DOM; the markup is already written */ }
  const groupOf = (id) => {
    const at = html.indexOf(`id="${id}"`);
    if (at < 0) return 'missing';
    // Walk the divs before it, keeping the stack of open ones.
    const stack = [];
    const re = /<div\b[^>]*>|<\/div>/g;
    let m;
    while ((m = re.exec(html)) && m.index < at) {
      if (m[0] === '</div>') stack.pop(); else stack.push((/id="([^"]+)"/.exec(m[0]) || [])[1] || '');
    }
    return stack.filter(Boolean).join('>');
  };
  eq('E8 Show walls is inside the Light Projection section, outside both switched blocks',
    [/section-glow/.test(groupOf('cfgLfShowWalls')), /SettingsGroup/.test(groupOf('cfgLfShowWalls'))], [true, false]);
  eq('E9 ...and the Diffusion rows are still inside lfSettingsGroup', /lfSettingsGroup/.test(groupOf('cfgLfQuality')), true);

  // ---- the SHIPPED editor handlers, driven on a stub DOM ----
  // _attachEditorListeners runs for real; getElementById hands out stub elements that keep
  // their listeners, and the per-entity rows (bound inside a requestAnimationFrame) are stub
  // elements returned for their selectors. Every config-changed is captured.
  const ENTITY_SELECTORS = {
    '.entity-overrides select[data-key="glowShape"]': 'glowShape',
    '.entity-overrides textarea[data-key="glowCustomShape"]': 'glowCustomShape',
    '.entity-overrides input[data-key="glowDirection"]': 'glowDirection',
    '.entity-overrides input[data-key="glowIntensity"]': 'glowIntensity',
  };
  const stubEl = (id) => {
    const ls = {};
    const el = {
      id, value: '', checked: false, dataset: {}, style: {}, textContent: '',
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      addEventListener(t, fn) { (ls[t] = ls[t] || []).push(fn); },
      removeEventListener() {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
      querySelector: () => null, querySelectorAll: () => [], closest: () => null, appendChild: (c) => c,
      focus() {}, blur() {}, select() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
      fire(t) { (ls[t] || []).forEach((fn) => fn({ target: el, preventDefault() {}, stopPropagation() {} })); },
    };
    return el;
  };
  const drive = (cfg) => {
    const e = Object.create(Editor.prototype);
    const els = new Map();
    const ents = {};
    for (const key of Object.values(ENTITY_SELECTORS)) {
      ents[key] = {};
      for (const id of IDS) { const el = stubEl(`${key}:${id}`); el.dataset = { entity: id, key }; ents[key][id] = el; }
    }
    const root = {
      getElementById: (id) => { if (!els.has(id)) els.set(id, stubEl(id)); return els.get(id); },
      querySelector: () => null,
      querySelectorAll: (sel) => (ENTITY_SELECTORS[sel] ? Object.values(ents[ENTITY_SELECTORS[sel]]) : []),
      addEventListener() {},
    };
    Object.defineProperty(e, 'shadowRoot', { value: root });
    e._config = JSON.parse(JSON.stringify(Object.assign({ type: 'custom:spatial-light-color-card', entities: IDS.slice() }, cfg)));
    e._hass = { states: {}, entities: {}, devices: {}, areas: {}, themes: {} };
    e.dispatchEvent = () => true;
    const emitted = [];
    e._fireConfigChanged = function () { emitted.push(JSON.parse(JSON.stringify(this._config))); };
    const raf = global.requestAnimationFrame;
    global.requestAnimationFrame = (cb) => { cb(); return 0; };
    try { e._attachEditorListeners(); } finally { global.requestAnimationFrame = raf; }
    return { e, el: (id) => root.getElementById(id), ent: (key, id) => ents[key][id], emitted, root,
      last: () => (emitted.length ? emitted[emitted.length - 1] : null) };
  };
  const emOf = (cfg, id = 'light.a', ratio = 0.8) => {
    const o = mk(Card, cfg); return JSON.stringify(o._getFieldEmitter(id, o._getGlowConfig(id), { width: 400, height: 300 }, ratio));
  };
  const cardCfg = (c) => ({ plan_rotation: c.plan_rotation, light_field: c.light_field, glow: c.glow, glow_overrides: c.glow_overrides });

  // E10: clearing a row that only SHOWS the pool writes nothing and puts the value back.
  // Seeding then deleting left `shape: round` with no width (the 60 px default disc), or a
  // seeded disc with no direction on a turned plan (solved in the turned frame again).
  for (const [name, cfg, row] of [
    ['Width, default reach', { light_field: { enabled: true } }, 'cfgGlowWidth'],
    ['Width, px reach 150', { light_field: { enabled: true, radius: 150 } }, 'cfgGlowWidth'],
    ['Length, default reach', { light_field: { enabled: true } }, 'cfgGlowLength'],
    ['Direction, plan turned 270', { plan_rotation: 270, light_field: { enabled: true } }, 'cfgGlowDirection'],
    ['Width, glow:{enabled:true} turned 90', { plan_rotation: 90, glow: { enabled: true } }, 'cfgGlowWidth'],
  ]) {
    const d = drive(cfg);
    d.e._showGlowPoolEmission(d.root);
    const shown = d.el(row).value;
    d.el(row).value = '';
    d.el(row).fire('change');
    eq(`E10 clearing ${name} on a pool card: nothing emitted, the row shows ${JSON.stringify(shown)} again, the block is still the pool`,
      [d.emitted.length, d.el(row).value, d.e._glowPoolEmission() !== null, shown !== ''], [0, shown, true, true]);
  }
  {
    // ...but clearing an AUTHORED key still deletes it.
    const d = drive({ light_field: { enabled: true }, glow: { enabled: true, shape: 'cone', width: 90, length: 140 } });
    d.el('cfgGlowWidth').value = ''; d.el('cfgGlowWidth').fire('change');
    eq('E10d clearing Width on an authored block still deletes the key', d.last() && d.last().glow,
      { enabled: true, shape: 'cone', length: 140 });
  }

  // E11: the seed writes length = width (a pool light's length is twice the radius too, and a
  // disc ignores it), so the seed still paints the pool exactly and a first Shape change starts
  // from the pool's footprint, not the 80 px default length.
  eq('E11s ensureGlowEmission writes glow.length = pool.width', seedSrc.includes('glow.length = pool.width'), true);
  for (const rot of [0, 90, 270]) {
    for (const [name, lf] of [['default reach', { enabled: true }], ['px 150, linear', { enabled: true, radius: 150, falloff: 'linear' }]]) {
      const d = drive({ plan_rotation: rot, light_field: lf });
      d.el('cfgGlowIntensity').value = '70'; d.el('cfgGlowIntensity').fire('change');
      const seeded = d.last();
      eq(`E11 seed (with length) paints the pool exactly, rot ${rot}, ${name}`,
        emOf(cardCfg(seeded)), emOf({ plan_rotation: rot, light_field: lf }));
    }
  }
  {
    const lf = { enabled: true, radius: 150 };
    const d = drive({ light_field: lf });
    d.el('cfgGlowShape').value = 'oval'; d.el('cfgGlowShape').fire('change');
    const oval = JSON.parse(emOf(cardCfg(d.last()), 'light.a', 1));
    const pool = JSON.parse(emOf({ light_field: lf }, 'light.a', 1));
    eq('E11o Shape round -> oval on a pool card starts at the pool footprint (sx, sy)', [oval.shape, oval.sx, oval.sy], ['oval', pool.sx, pool.sy]);
    eq('E11d the Length row shows what the seed writes', (() => { const d2 = drive({ light_field: lf }); d2.e._showGlowPoolEmission(d2.root); return d2.el('cfgGlowLength').value; })(), 300);
  }

  // E12: the per-entity emission writers seed the card block, so an override edit on a pool
  // card takes effect (the card applies override emission keys only once the card-level block
  // has one). The other light stays exactly the pool. Clearing an override key does not seed.
  for (const [name, cfg] of [['light_field true', { light_field: { enabled: true } }], ['glow:{enabled:true}', { glow: { enabled: true } }],
    ['light_field true, turned 270', { plan_rotation: 270, light_field: { enabled: true } }]]) {
    for (const [key, val, check] of [
      ['glowIntensity', '0.2', (a, p) => a.alpha !== p.alpha && a.shape === p.shape && a.sx === p.sx],
      ['glowShape', 'cone', (a) => a.shape === 'cone'],
      ['glowDirection', '45', (a, p) => a.rot !== p.rot],
    ]) {
      const d = drive(cfg);
      const before = JSON.parse(emOf(cfg));
      const el = d.ent(key, 'light.a'); el.value = val; el.fire('change');
      const out = d.last();
      const a = JSON.parse(emOf(cardCfg(out)));
      eq(`E12 ${name}: per-entity ${key}=${val} on light.a takes effect; light.b is still the pool`,
        [!!check(a, before), emOf(cardCfg(out), 'light.b'), out.glow_overrides && Object.keys(out.glow_overrides['light.a'])],
        [true, emOf(cfg, 'light.b'), [{ glowIntensity: 'intensity', glowShape: 'shape', glowDirection: 'direction' }[key]]]);
    }
  }
  {
    const cfg = { light_field: { enabled: true }, glow_overrides: { 'light.a': { intensity: 0.2 } } };
    const d = drive(cfg);
    const el = d.ent('glowIntensity', 'light.a'); el.value = ''; el.fire('change');
    eq('E12c clearing an override key on a pool card does not seed the card block', [d.last() && d.last().glow, d.e._glowPoolEmission() !== null], [undefined, true]);
    const authored = { light_field: { enabled: true }, glow: { enabled: true, shape: 'cone', intensity: 0.5 } };
    const d2 = drive(authored);
    const el2 = d2.ent('glowIntensity', 'light.b'); el2.value = '0.3'; el2.fire('change');
    eq('E12a on an authored block the override writer leaves the card block alone', d2.last().glow, authored.glow);
  }
  {
    const blk = SRC.slice(SRC.indexOf('// --- Per-entity glow overrides ---'), SRC.indexOf('// --- Per-entity style overrides ---'));
    const writes = blk.match(/glow_overrides\[entity\]\.(shape|custom_shape|direction|intensity) = [^;]+;/g) || [];
    const seeded = blk.match(/ensureGlowEmission\(\); this\._config\.glow_overrides\[entity\]\.(shape|custom_shape|direction|intensity) = /g) || [];
    eq('E12s every per-entity emission write seeds first', [writes.length, seeded.length], [4, 4]);
  }

  // E13: the per-entity "Global" placeholders say what Global paints.
  {
    const render = (cfg) => {
      const o = Object.create(Editor.prototype);
      o._config = Object.assign({ type: 'custom:spatial-light-color-card', entities: IDS.slice() }, JSON.parse(JSON.stringify(cfg)));
      o._hass = { states: { 'light.a': lamp('light.a') }, entities: {}, devices: {}, areas: {}, themes: {} };
      let h = '';
      try { h = o._renderEntityItem('light.a', 0); } catch (err) { h = 'ERR ' + err.message; }
      const shape = (/data-key="glowShape">\s*<option value=""[^>]*>Global \(([^)]*)\)/.exec(h) || [])[1];
      const dir = (/data-key="glowDirection" value="[^"]*" placeholder="Global \(([^)]*)\)/.exec(h) || [])[1];
      return [shape, dir];
    };
    eq('E13 placeholders on a pool card: Global (round), direction 0', render({ light_field: { enabled: true } }), ['round', '0']);
    eq('E13r ...on a plan turned 270: the pool direction the Direction row shows', render({ plan_rotation: 270, glow: { enabled: true } }), ['round', '90']);
    eq('E13a ...on an authored block: its own shape and direction', render({ glow: { enabled: true, shape: 'beam', direction: 30 } }), ['beam', '30']);
    eq('E13c ...authored block with no shape key: the cone default', render({ glow: { enabled: true, intensity: 0.5 } }), ['cone', '0']);
  }
}

// ---- against v1.57.0, every row: what moved, and that nothing moved under light_field true ----
// The projected set of a card is what the field paints plus (v1.57.0 only) the lights the
// per-element renderer gave a .light-glow; halos are read off the icon-only markup. Rows with
// light_field.enabled true must match exactly (asserted); the rest are listed, not asserted --
// they are the configs the renderer removal is DESIGNED to change (see the report).
if (Base) {
  const rows = MATRIX.map(([name, cfg]) => [name, cfg]).concat([
    ['H6 former-classic, light.a overridden off', { glow: { enabled: true }, glow_overrides: { 'light.a': { enabled: false } } }],
    ['H8 override-only, light.a forced on', { glow_overrides: { 'light.a': { enabled: true } } }],
    ['H9 light_field true, light.a overridden off', { light_field: { enabled: true }, glow_overrides: { 'light.a': { enabled: false } } }],
    ['H11 light_field true, glow.enabled false', { light_field: { enabled: true }, glow: { enabled: false } }],
  ]);
  const view = (C, cfg) => {
    const m = markers(C, Object.assign({ icon_only_mode: true }, cfg));
    const lit = projected(m.o).lit;
    return { canvas: m.o._fieldCanvasNeeded, projected: [...new Set(lit.concat(m.glows))].sort(), field: lit, glowDivs: m.glows, halos: m.halos };
  };
  const moved = [];
  for (const [name, cfg] of rows) {
    const a = view(Card, cfg), b = view(Base, cfg);
    const same = JSON.stringify({ c: a.canvas, p: a.projected, h: a.halos }) === JSON.stringify({ c: b.canvas, p: b.projected, h: b.halos });
    const lfOn = mk(Card, cfg)._config.light_field.enabled === true;
    if (lfOn) eq(`B ${name}: = v1.57.0 (canvas, projected set, halos)`, [a.canvas, a.projected, a.halos], [b.canvas, b.projected, b.halos]);
    else if (!same) moved.push(`B ${name}\n      v1.57.0 canvas=${b.canvas} projected=${JSON.stringify(b.projected)} (field ${JSON.stringify(b.field)}, .light-glow ${JSON.stringify(b.glowDivs)}) halos=${JSON.stringify(b.halos)}\n      this    canvas=${a.canvas} projected=${JSON.stringify(a.projected)} halos=${JSON.stringify(a.halos)}`);
  }
  console.log(`\nRows that differ from v1.57.0 (light_field not enabled; by design, not asserted): ${moved.length}`);
  for (const m of moved) console.log('  ' + m);
}

console.log(`\n${oks} ok, ${fails} failing${BASE ? '' : ' (no baseline given: the v1.57.0 comparison was skipped)'}`);
if (fails) process.exit(1);
console.log('projection rule pinned against shipped code');
