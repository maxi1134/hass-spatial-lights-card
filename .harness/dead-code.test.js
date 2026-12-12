// Pins the v1.60.0 dead-code removal where it changed what a card DOES, not just what the file
// holds.
//
// Up to v1.59.0 every full render (`_renderAll`) filled a hidden "Configuration YAML" modal by
// running `_generateYAML`, an export window nothing had been able to open since upstream
// 703b923. It ran AFTER the shadow root was written and BEFORE the canvas observer and the event
// listeners were installed, so a throw inside it left a card that drew its markers and then
// ignored every tap. It did throw for a canvas element whose YAML `id` is not a string
// (`id: 5` -> `el.id.startsWith is not a function`), measured in Chrome: no canvas observer, a
// click on a light selected nothing. v1.60.0 deleted the modal and the generator.
//
//   D1  a full render's markup builders all accept that config (and a null per-light colour, and a
//       rich one): every zero-argument `_render*` / `_generate*` builder `_renderAll` calls is
//       run on the SHIPPED class, found by reading `_renderAll`'s own source;
//   D2  `_renderAll` no longer runs the export, and the class no longer carries it.
//
// Synthetic ids only.
//   node .harness/dead-code.test.js [card.js]
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const SRC = fs.readFileSync(FILE, 'utf8');
const TEXT = SRC.replace(/\r\n/g, '\n');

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
global.document = { createElement: () => new HTMLElementStub(), addEventListener() {}, removeEventListener() {}, hidden: false, body: new HTMLElementStub() };
try { global.navigator = { userAgent: 'node' }; } catch (_) { /* read-only on newer node */ }
global.customCards = [];
global.Image = class { set src(_) { if (this.onerror) this.onerror(); } };
global.ResizeObserver = class { observe() {} disconnect() {} };
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.devicePixelRatio = 1;
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };

const info = console.info; console.info = () => {};
const Card = new Function(`${SRC}\nreturn SpatialLightColorCard;`)();
console.info = info;

let fails = 0, oks = 0;
const check = (name, fn) => {
  try { fn(); oks++; console.log(`  ok  ${name}`); } catch (e) { fails++; console.log(`  FAIL ${name}\n       ${String(e.message).split('\n')[0]}`); }
};

function hassOf(ids) {
  const states = {};
  for (const id of ids) {
    const [dom] = id.split('.');
    states[id] = dom === 'light'
      ? { entity_id: id, state: 'on', attributes: { friendly_name: id, supported_color_modes: ['rgb'], color_mode: 'rgb', rgb_color: [255, 120, 40], brightness: 200 } }
      : { entity_id: id, state: 'on', attributes: { friendly_name: id } };
  }
  return { states, entities: {}, areas: {}, devices: {}, themes: {}, language: 'en', locale: { language: 'en' } };
}
// The real setConfig; the render and the field draw are stubbed (the builders are called below).
function cardOf(cfg) {
  const o = new Card();
  o._requestLightFieldDraw = () => {};
  o._renderAll = () => {};
  o._isInsideEditorPreview = () => false;
  o.setConfig(cfg);
  o._hass = hassOf(o._config.entities.filter((e) => typeof e === 'string'));
  return o;
}

// The zero-argument markup builders `_renderAll` calls, read off its shipped source.
const s = TEXT.indexOf('\n  _renderAll() {');
assert.ok(s >= 0, '_renderAll not found');
const RENDER_ALL = TEXT.slice(s, TEXT.indexOf('\n  }\n', s));
const BUILDERS = [...new Set([...RENDER_ALL.matchAll(/this\.(_(?:render|generate)\w*)\(\)/g)].map((m) => m[1]))];

const CONFIGS = {
  'a canvas element with a numeric id': {
    entities: ['light.a', 'light.b'], positions: { 'light.a': { x: 30, y: 40 }, 'light.b': { x: 70, y: 60 } },
    canvas_elements: [{ type: 'link', id: 5, position: { x: 50, y: 85 }, icon: 'mdi:home', label: 'Home' }],
  },
  'a null per-light colour': { entities: [{ entity: 'light.a', color: null }, { entity: 'light.b', color: '#ff0000' }] },
  'every per-light map, rooms and a door wall': {
    entities: ['light.a', 'light.b', 'switch.c', 'binary_sensor.door'], room_tap: true, light_field: { enabled: true },
    glow_walls: [{ x: 5, y: 5, width: 90, height: 90 }, { x1: 50, y1: 5, x2: 50, y2: 95, entity: 'binary_sensor.door' }],
    positions: { 'light.a': { x: 20, y: 20 }, 'light.b': { x: 80, y: 80 } }, size_overrides: { 'light.a': 40 }, label_overrides: { 'light.b': 'B' },
    icon_only_overrides: { 'light.a': true }, icon_rotation_overrides: { 'light.a': 90 }, icon_mirror_overrides: { 'light.b': 'both' },
    glow_overrides: { 'light.a': { shape: 'bar' } }, color_overrides: { 'switch.c': '#00ff00' }, lumens_overrides: { 'light.a': 1600 },
    group_exempt_overrides: { 'light.b': true }, style_overrides: { 'light.a': 'opacity: 0.5' },
    canvas_elements: [{ type: 'sensor', id: 'temp', entity: 'sensor.t', position: { x: 10, y: 10 } }],
  },
};

console.log('dead code: what a full render runs');
check(`D0 _renderAll calls zero-argument markup builders (found: ${BUILDERS.join(', ')})`, () => {
  assert.ok(BUILDERS.includes('_renderCanvasElementsHTML') && BUILDERS.includes('_renderLightsHTML'), 'parse of _renderAll found too little');
});
for (const [name, cfg] of Object.entries(CONFIGS)) {
  check(`D1 every markup builder a full render runs accepts ${name}`, () => {
    const o = cardOf(JSON.parse(JSON.stringify(cfg)));
    for (const b of BUILDERS) {
      if (typeof o[b] !== 'function') throw new Error(`${b} is called by _renderAll but is not a method`);
      try { o[b](); } catch (e) { throw new Error(`${b}() threw: ${e.message}`); }
    }
  });
}
check('D2 a full render no longer runs the dead YAML export, and the class no longer carries it', () => {
  assert.ok(!/_generateYAML|_renderYamlModal|yamlOutput|yamlModal/.test(RENDER_ALL), '_renderAll still references the YAML modal');
  for (const m of ['_generateYAML', '_renderYamlModal']) assert.ok(typeof Card.prototype[m] === 'undefined', `${m} is still on the class`);
  assert.ok(!/id="yamlModal"|class="modal-overlay/.test(TEXT), 'the modal markup is still in the file');
});

console.log(fails ? `\n${oks} ok, ${fails} failing` : `\nall ${oks} dead-code assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
