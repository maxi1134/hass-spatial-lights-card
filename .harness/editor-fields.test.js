// Pins four editor rows that wrote something other than what they showed.
//
// C1 Reach (light_field.radius). It was `type="number"`, so the default '19%', a `radius: 0`
//    (which the card reads as 19%) and any '25%' rendered BLANK; typing '25%' stored 25 px; and
//    it stayed live when it did nothing: once the glow block holds an emission key every light
//    takes its size from the block (`params_set`), and Reach has no effect at all. Now a text
//    field that keeps percentages, stores what the card's own normalizer reads, shows the reach
//    in use, and is disabled with a note while the Emission rows size the light -- re-checked
//    after every write, because the Emission rows flip that both ways. Only a plain number
//    (optionally `px`) or a plain percentage is read: '19%abc' stores nothing rather than 19 px,
//    and a decimal comma (the decimal keypad in comma locales) is a decimal point (C1j).
// C2 Clearing a per-light Shape / Custom shape / Direction / Intensity left an empty override,
//    which the grouped save writes as `glow: {}` on the light's entry. The card reads `{}`
//    exactly like no override; it is noise, and it is gone now.
// C3 Temperature Min/Max showed blank for a `temperature_range` (the card uses it) and saved
//    `temperature_min: null` when cleared. Now they show what the card uses, an edit folds the
//    range into the two keys (so a clear can reach Auto), and Auto is an absent key.
// C4 light_field.render_scale (the README's slow-tablet advice) had no editor row. It has one,
//    and choosing the default 1 deletes the key.
//
// Everything runs the SHIPPED file: the editor's real setConfig, _render (markup captured on a
// stub root), _setDOMValues, _attachEditorListeners and _fireConfigChanged, with stub elements
// that keep their listeners; the card's real setConfig reads what the editor emitted. Synthetic
// ids only.
//
//   node editor-fields.test.js [card.js]
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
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
const { card: Card, editor: Editor } = new Function(`${SRC}\nreturn { card: SpatialLightColorCard, editor: SpatialLightColorCardEditor };`)();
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
const IDS = ['light.a', 'light.b'];
const T = 'custom:spatial-light-color-card';

// A card through the REAL setConfig. Nothing renders (no hass); the field draw is stubbed.
function cardOf(cfg) {
  const o = new Card();
  o._requestLightFieldDraw = () => {};
  o._renderAll = () => {};
  o._isInsideEditorPreview = () => false;
  o.setConfig(deepFreeze(clone(cfg)));
  return o;
}

// The editor's markup for `cfg`: _render writes it to a stub root and the listeners find no DOM.
function markupOf(cfg) {
  let html = '';
  const e = new Editor();
  const root = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
  Object.defineProperty(root, 'innerHTML', { set(v) { html = v; }, get() { return html; } });
  Object.defineProperty(e, 'shadowRoot', { value: root, configurable: true });
  e._hass = { states: {}, entities: {}, devices: {}, areas: {}, themes: {} };
  e._config = Object.assign({ type: T, entities: IDS.slice() }, clone(cfg));
  try { e._render(); } catch (err) { /* listeners need a DOM; the markup is already written */ }
  return html;
}
const tagOf = (html, id) => (new RegExp(`<(?:input|select)\\b[^>]*\\bid="${id}"[^>]*>`).exec(html) || [])[0] || '';
const attr = (tag, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag); return m ? m[1] : null; };
const groupOf = (html, id) => {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) return 'missing';
  const stack = [];
  const re = /<div\b[^>]*>|<\/div>/g;
  let m;
  while ((m = re.exec(html)) && m.index < at) {
    if (m[0] === '</div>') stack.pop(); else stack.push((/id="([^"]+)"/.exec(m[0]) || [])[1] || '');
  }
  return stack.filter(Boolean).join('>');
};
const selectOf = (html, id) => {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) return null;
  const body = html.slice(at, html.indexOf('</select>', at));
  return [...body.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)].map((m) => ({ value: m[1], selected: !!m[2], text: m[3] }));
};

// ---- the SHIPPED editor handlers on a stub DOM ----
// Stub elements for the ids these rows touch (anything else is absent, as for a section that
// is not rendered), plus the four per-light glow rows for every id. The real _fireConfigChanged
// runs, so what HA receives is the grouped config, and the rows it re-checks are real stubs.
const IDS_WITH_STUBS = ['cfgLfRadius', 'cfgLfRadiusNote', 'cfgLfRenderScale', 'cfgTempMin', 'cfgTempMax',
  'cfgGlowShape', 'cfgGlowSpread', 'cfgGlowWidth', 'cfgGlowLength', 'cfgGlowDirection', 'cfgGlowFalloff',
  'cfgGlowCustomShapeRow', 'cfgGlowIntensity', 'cfgGlowIntensityValue', 'cfgGlowEnabled'];
const ENTITY_SELECTORS = {
  '.entity-overrides select[data-key="glowShape"]': 'glowShape',
  '.entity-overrides textarea[data-key="glowCustomShape"]': 'glowCustomShape',
  '.entity-overrides input[data-key="glowDirection"]': 'glowDirection',
  '.entity-overrides input[data-key="glowIntensity"]': 'glowIntensity',
};
const stubEl = (id) => {
  const ls = {};
  const el = {
    id, value: '', checked: false, disabled: false, dataset: {}, style: {}, textContent: '',
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener(t, fn) { (ls[t] = ls[t] || []).push(fn); },
    removeEventListener() {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, appendChild: (c) => c,
    fire(t) { (ls[t] || []).forEach((fn) => fn({ target: el, preventDefault() {}, stopPropagation() {} })); },
  };
  return el;
};
function drive(cfg) {
  const e = new Editor();
  const els = new Map();
  const ents = {};
  for (const key of Object.values(ENTITY_SELECTORS)) {
    ents[key] = {};
    for (const id of IDS) { const el = stubEl(`${key}:${id}`); el.dataset = { entity: id, key }; ents[key][id] = el; }
  }
  const root = {
    getElementById: (id) => {
      if (!IDS_WITH_STUBS.includes(id)) return null;
      if (!els.has(id)) els.set(id, stubEl(id));
      return els.get(id);
    },
    querySelector: () => null,
    querySelectorAll: (sel) => (ENTITY_SELECTORS[sel] ? Object.values(ents[ENTITY_SELECTORS[sel]]) : []),
    addEventListener() {},
  };
  const emitted = [];
  e.dispatchEvent = (ev) => { if (ev.type === 'config-changed') emitted.push(ev.detail.config); return true; };
  e._render = () => {};
  e.setConfig(deepFreeze(Object.assign({ type: T, entities: IDS.slice() }, clone(cfg))));
  Object.defineProperty(e, 'shadowRoot', { value: root, configurable: true });
  e._hass = { states: {}, entities: {}, devices: {}, areas: {}, themes: {} };
  const raf = global.requestAnimationFrame;
  global.requestAnimationFrame = (cb) => { cb(); return 0; };
  try { e._setDOMValues(); e._attachEditorListeners(); } finally { global.requestAnimationFrame = raf; }
  const set = (id, v) => { const el = root.getElementById(id); el.value = v; el.fire('change'); };
  const ent = (key, id, v) => { const el = ents[key][id]; el.value = v; el.fire('change'); };
  return { e, el: (id) => root.getElementById(id), set, ent, emitted,
    last: () => (emitted.length ? emitted[emitted.length - 1] : null),
    flat: () => (emitted.length ? Card.unpackEntities(emitted[emitted.length - 1]) : null) };
}

// =====================================================================================
console.log('C1 Reach (light_field.radius)');

for (const [name, lf, shown] of [
  ['the default', { enabled: true }, '19%'],
  ['radius: 0 (read as the default)', { enabled: true, radius: 0 }, '19%'],
  ["radius: '25%'", { enabled: true, radius: '25%' }, '25%'],
  ['radius: 150 (px)', { enabled: true, radius: 150 }, '150'],
]) {
  check(`C1a the field is text and shows ${JSON.stringify(shown)} for ${name}`, () => {
    const tag = tagOf(markupOf({ light_field: lf, glow: { enabled: true } }), 'cfgLfRadius');
    assert.ok(tag, 'no #cfgLfRadius in the markup');
    same([attr(tag, 'type'), attr(tag, 'value')], ['text', shown],
      'a type="number" input renders any percentage blank');
  });
}

check("C1b typing '25%' stores '25%', not 25 px; the row and the pool's Width row follow", () => {
  const d = drive({ light_field: { enabled: true } });
  d.set('cfgLfRadius', '25%');
  same(d.flat().light_field, { enabled: true, radius: '25%' });
  same([d.el('cfgLfRadius').value, d.el('cfgGlowWidth').value], ['25%', '50%']);
  same(cardOf(d.flat())._config.light_field.radius, '25%');
});
check("C1c ' 30 % ' is a percentage too; '150' is px; '1e3' is 1000 px", () => {
  const d = drive({ light_field: { enabled: true } });
  d.set('cfgLfRadius', ' 30 % ');
  same(d.flat().light_field.radius, '30%');
  d.set('cfgLfRadius', '150');
  same(d.flat().light_field.radius, 150);
  d.set('cfgLfRadius', '1e3');
  same(d.flat().light_field.radius, 1000);
});
check('C1d empty deletes the key (and an emptied block goes); the row shows the default again', () => {
  const d = drive({ light_field: { enabled: true, radius: 150 } });
  d.set('cfgLfRadius', '');
  same([d.flat().light_field, d.el('cfgLfRadius').value], [{ enabled: true }, '19%']);
  const d2 = drive({ light_field: { radius: '30%' }, glow: { enabled: true } });
  d2.set('cfgLfRadius', '');
  assert.ok(!('light_field' in d2.flat()), 'an empty light_field block was left behind');
});
check("C1e a value the card would ignore ('0', '-5', 'abc', '0%') stores nothing; the row snaps back to the reach in use", () => {
  for (const v of ['0', '-5', 'abc', '0%']) {
    const d = drive({ light_field: { enabled: true, radius: '25%' } });
    d.set('cfgLfRadius', v);
    same([d.emitted.length, d.el('cfgLfRadius').value], [0, '25%'], `typed ${JSON.stringify(v)}`);
  }
});
check("C1j only a plain number or a plain percentage is a reach: a decimal comma is a decimal point, junk around the digits stores nothing", () => {
  // The decimal keypad (inputmode="decimal") offers ',' in comma locales; parseFloat stopped at it,
  // so '25,5%' was stored as 25 px. And parseFloat read the leading digits of '19%abc' as px.
  for (const [typed, want] of [['25,5%', '25.5%'], ['12,5', 12.5], ['.5%', '0.5%'], ['0,5 %', '0.5%'], ['150px', 150], ['150 PX', 150]]) {
    const d = drive({ light_field: { enabled: true } });
    d.set('cfgLfRadius', typed);
    same([d.flat() && d.flat().light_field.radius, String(d.el('cfgLfRadius').value)], [want, String(want)], `typed ${JSON.stringify(typed)}`);
    same(cardOf(d.flat())._config.light_field.radius, want, `the card reads ${JSON.stringify(typed)} as typed`);
  }
  for (const typed of ['19%abc', '25%%', '25.%', '1,2,3', '12px%', '5 0']) {
    const d = drive({ light_field: { enabled: true, radius: '25%' } });
    d.set('cfgLfRadius', typed);
    same([d.emitted.length, d.el('cfgLfRadius').value], [0, '25%'], `typed ${JSON.stringify(typed)}`);
  }
});
check("C1f above the 400% length cap it stores what the card reads ('500%' -> '400%')", () => {
  const d = drive({ light_field: { enabled: true } });
  d.set('cfgLfRadius', '500%');
  same([d.flat().light_field.radius, d.el('cfgLfRadius').value], ['400%', '400%']);
});
check('C1g live on a pool card; disabled, with its note, once the glow block holds an emission key', () => {
  const pool = drive({ light_field: { enabled: true } });
  same([pool.el('cfgLfRadius').disabled, pool.el('cfgLfRadiusNote').style.display], [false, 'none']);
  const authored = drive({ light_field: { enabled: true }, glow: { enabled: true, shape: 'cone', width: 90 } });
  same([authored.el('cfgLfRadius').disabled, authored.el('cfgLfRadiusNote').style.display], [true, '']);
});
check('C1h ...re-checked after the Emission rows write: the first edit seeds the block (inert), clearing its last key brings the pool back (live)', () => {
  const d = drive({ light_field: { enabled: true } });
  d.set('cfgGlowShape', 'cone');
  same([d.flat().glow.shape, d.el('cfgLfRadius').disabled, d.el('cfgLfRadiusNote').style.display], ['cone', true, '']);
  const d2 = drive({ light_field: { enabled: true }, glow: { enabled: true, spread: 2 } });
  same(d2.el('cfgLfRadius').disabled, true);
  d2.set('cfgGlowSpread', '');
  same([d2.flat().glow, d2.el('cfgLfRadius').disabled, d2.el('cfgLfRadiusNote').style.display], [{ enabled: true }, false, 'none']);
});
check('C1i ...and after a per-light emission write, which seeds the block too', () => {
  const d = drive({ light_field: { enabled: true } });
  d.ent('glowIntensity', 'light.a', '0.4');
  same([d.flat().glow_overrides['light.a'].intensity, d.el('cfgLfRadius').disabled], [0.4, true]);
});

// =====================================================================================
console.log('C2 clearing a per-light glow field leaves no empty override');

for (const [key, prop, val, row] of [
  ['glowShape', 'shape', 'cone', 'Shape'],
  ['glowCustomShape', 'custom_shape', [[0, 1], [120, 1], [240, 1]], 'Custom shape'],
  ['glowDirection', 'direction', 45, 'Direction'],
  ['glowIntensity', 'intensity', 0.5, 'Intensity'],
]) {
  check(`C2a clearing ${row}, the light's only glow setting, leaves no \`glow: {}\` on its entry`, () => {
    const d = drive({ entities: [{ entity: 'light.a', position: { x: 10, y: 10 }, glow: { [prop]: val } }, 'light.b'],
      glow: { enabled: true, shape: 'round' } });
    d.ent(key, 'light.a', '');
    same(d.last().entities[0], { entity: 'light.a', position: { x: 10, y: 10 } });
  });
  check(`C2b clearing ${row} on a light that had no override creates none`, () => {
    const d = drive({ glow: { enabled: true, shape: 'round' } });
    d.ent(key, 'light.b', '');
    same(d.last().entities, IDS);
  });
}
check('C2c clearing one of two keys keeps the other', () => {
  const d = drive({ entities: [{ entity: 'light.a', glow: { shape: 'bar', intensity: 0.3 } }, 'light.b'], glow: { enabled: true, shape: 'round' } });
  d.ent('glowIntensity', 'light.a', '');
  same(d.last().entities[0], { entity: 'light.a', glow: { shape: 'bar' } });
});
check('C2d the legacy map form: the light leaves glow_overrides (and an emptied map leaves the YAML)', () => {
  const d = drive({ glow: { enabled: true, shape: 'round' }, glow_overrides: { 'light.a': { direction: 90 } } });
  d.ent('glowDirection', 'light.a', '');
  assert.ok(!('glow_overrides' in d.last()), 'glow_overrides still present');
  same(d.last().entities, IDS);
});

// =====================================================================================
console.log('C3 Temperature Min/Max');

const TEMP_CASES = [
  {}, { temperature_min: 2500 }, { temperature_max: 6000 }, { temperature_min: 2500, temperature_max: 6000 },
  { temperature_range: [2200, 6000] }, { temperature_range: ['2200', '6000'] }, { temperature_range: { min: 2000, max: 6500 } },
  { temperature_range: [2200, 6000], temperature_min: 3000 }, { temperature_range: { min: 2000 } },
  { temperature_range: [2200] }, { temperature_range: [2200, 6000, 9000] }, { temperature_range: 'junk' },
  { temperature_min: null, temperature_max: null }, { temperature_min: 'abc', temperature_range: [2200, 6000] },
  { temperature_min: '2700', temperature_max: '6100K' }, { temperature_range: [NaN, 6000] },
];
check('C3a the rows read the bounds exactly as the card\'s setConfig does, over a corpus', () => {
  for (const t of TEMP_CASES) {
    const cfg = Object.assign({ type: T, entities: IDS.slice() }, t);
    const o = cardOf(cfg);
    const e = new Editor();
    e._config = clone(cfg);
    if (typeof e._temperatureBounds !== 'function') throw new Error('the editor has no _temperatureBounds');
    same(e._temperatureBounds(), { min: o._config.temperature_min, max: o._config.temperature_max }, JSON.stringify(t));
  }
});
check('C3b a temperature_range shows in the rows (it did not: they read only the two keys)', () => {
  const d = drive({ temperature_range: [2200, 6000] });
  same([d.el('cfgTempMin').value, d.el('cfgTempMax').value], [2200, 6000]);
  const d2 = drive({ temperature_range: { min: 2000, max: 6500 }, temperature_max: 5000 });
  same([d2.el('cfgTempMin').value, d2.el('cfgTempMax').value], [2000, 5000]);
});
check('C3c clearing a row deletes the key (Auto), never saves null', () => {
  const d = drive({ temperature_min: 2500, temperature_max: 6000 });
  d.set('cfgTempMin', '');
  const out = d.last();
  assert.ok(!('temperature_min' in out), `saved temperature_min: ${JSON.stringify(out.temperature_min)}`);
  same(out.temperature_max, 6000);
  same(cardOf(out)._config.temperature_min, null);
});
check('C3d an edit folds a temperature_range into the two keys, so a clear reaches Auto and the other end keeps its value', () => {
  const d = drive({ temperature_range: [2200, 6000] });
  d.set('cfgTempMin', '');
  const out = d.last();
  assert.ok(!('temperature_range' in out) && !('temperature_min' in out), JSON.stringify(out));
  same([out.temperature_max, cardOf(out)._config.temperature_min, cardOf(out)._config.temperature_max], [6000, null, 6000]);
  same([d.el('cfgTempMin').value, d.el('cfgTempMax').value], ['', 6000]);
  const d2 = drive({ temperature_range: { min: 2000, max: 6500 } });
  d2.set('cfgTempMax', '5000');
  same([d2.last().temperature_min, d2.last().temperature_max, 'temperature_range' in d2.last()], [2000, 5000, false]);
});
check('C3e a value outside 1000-10000 K changes nothing and the row snaps back', () => {
  const d = drive({ temperature_min: 2500, temperature_max: 6000 });
  d.set('cfgTempMin', '500');
  same([d.e._config.temperature_min, d.el('cfgTempMin').value], [2500, 2500]);
  const d2 = drive({ temperature_range: [2200, 6000] });
  d2.set('cfgTempMax', '20000');
  same([d2.e._config.temperature_range, d2.el('cfgTempMax').value], [[2200, 6000], 6000]);
});
check('C3f a null an older editor saved is cleaned by the next temperature edit', () => {
  const d = drive({ temperature_min: null, temperature_max: null });
  d.set('cfgTempMax', '6000');
  same([('temperature_min' in d.last()), d.last().temperature_max], [false, 6000]);
});

// =====================================================================================
console.log('C4 Render scale (light_field.render_scale)');

check('C4a a Render scale row in Diffusion: 1, 0.75, 0.5, 0.25, the configured one selected', () => {
  const html = markupOf({ light_field: { enabled: true, render_scale: 0.5 } });
  assert.ok(/lfSettingsGroup/.test(groupOf(html, 'cfgLfRenderScale')), `not inside lfSettingsGroup: ${groupOf(html, 'cfgLfRenderScale')}`);
  same(selectOf(html, 'cfgLfRenderScale').map((o) => [o.value, o.selected]),
    [['1', false], ['0.75', false], ['0.5', true], ['0.25', false]]);
  same(selectOf(markupOf({ light_field: true }), 'cfgLfRenderScale').filter((o) => o.selected).map((o) => o.value), ['1']);
});
check('C4b a value set in YAML that is not an option shows as one (0.6), clamped as the card reads it (0.1 -> 0.25)', () => {
  same(selectOf(markupOf({ light_field: { render_scale: 0.6 } }), 'cfgLfRenderScale').map((o) => [o.value, o.selected]),
    [['1', false], ['0.75', false], ['0.6', true], ['0.5', false], ['0.25', false]]);
  same(selectOf(markupOf({ light_field: { render_scale: 0.1 } }), 'cfgLfRenderScale').filter((o) => o.selected).map((o) => o.value), ['0.25']);
});
check('C4c choosing 0.5 writes it (the card reads 0.5); choosing 1 DELETES the key', () => {
  const d = drive({ light_field: { enabled: true } });
  d.set('cfgLfRenderScale', '0.5');
  same([d.flat().light_field, cardOf(d.flat())._config.light_field.render_scale], [{ enabled: true, render_scale: 0.5 }, 0.5]);
  d.set('cfgLfRenderScale', '1');
  same(d.flat().light_field, { enabled: true });
});
check('C4d `light_field: true` keeps projecting ({enabled: true, render_scale}); an emptied block goes', () => {
  const d = drive({ light_field: true });
  d.set('cfgLfRenderScale', '0.25');
  same(d.flat().light_field, { enabled: true, render_scale: 0.25 });
  const d2 = drive({ light_field: { render_scale: 0.5 }, glow: { enabled: true } });
  d2.set('cfgLfRenderScale', '1');
  assert.ok(!('light_field' in d2.flat()), JSON.stringify(d2.flat().light_field));
});

console.log(`\n${oks} ok, ${fails} failing`);
if (fails) process.exit(1);
console.log('Reach, per-light glow clears, Temperature Min/Max and Render scale write what they show');
