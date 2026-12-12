// Pins what the card picker hands out: the stub a new card starts from, and where its
// documentation link points.
//
// A card added from the picker projected no light: getStubConfig had no `light_field`, so
// `_lightProjects` said no for every light until someone found the Light Projection switch.
// The stub now carries the documented one-liner, `light_field: {enabled: true}`, which diffuses
// every light nobody configured; nothing else in it changed. It affects newly added cards only.
// The picker's documentation link pointed at upstream, whose README documents none of this
// fork's options; it points at the fork.
//
// Runs the SHIPPED file: getStubConfig and the customCards entry as the file registers them,
// the card's real setConfig and _lightProjects, and the editor's real setConfig and
// _glowProjectsEffective (what its master switch shows). Synthetic ids only.
//
//   node card-picker.test.js [card.js]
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
function cardOf(cfg) {
  const o = new Card();
  o._requestLightFieldDraw = () => {};
  o._renderAll = () => {};
  o._isInsideEditorPreview = () => false;
  o.setConfig(deepFreeze(clone(cfg)));
  return o;
}

// Everything the stub carried before, unchanged, plus light_field.
const EXPECTED = {
  entities: ['light.a', 'light.b'], title: '',
  grid_size: 25, label_mode: 'smart',
  always_show_controls: false, controls_below: true,
  default_entity: null, show_entity_icons: true, icon_style: 'mdi',
  light_size: 56, icon_only_mode: false,
  icon_rotation: 0, icon_mirror: 'none',
  switch_on_color: '#ffa500', switch_off_color: '#3a3a3a', scene_color: '#6366f1',
  binary_sensor_on_color: '#4caf50', binary_sensor_off_color: '#2a2a2a',
  color_presets: [],
  show_live_colors: false,
  canvas_elements: [],
  light_field: { enabled: true },
};

console.log('card picker');

check('P1 the stub carries light_field: {enabled: true} and everything it carried before, unchanged', () => {
  same(Card.getStubConfig({}, ['light.a', 'switch.x', 'light.b']), EXPECTED);
});
check('P2 a card made from it projects every light (none has a glow config of its own)', () => {
  const o = cardOf(Object.assign({ type: 'custom:spatial-light-color-card' }, Card.getStubConfig({}, ['light.a', 'light.b'])));
  same([o._config.light_field.enabled, o._lightProjects('light.a'), o._lightProjects('light.b'), o._anyLightProjects()],
    [true, true, true, true]);
});
check('P3 ...and the editor opened on it shows Light Projection on', () => {
  const e = new Editor();
  e._render = () => {};
  e.setConfig(deepFreeze(Object.assign({ type: 'custom:spatial-light-color-card' }, Card.getStubConfig({}, ['light.a']))));
  same(e._glowProjectsEffective(), true);
});
check('P4 with no lights picked the stub is still a valid card, projecting', () => {
  const stub = Card.getStubConfig({}, undefined);
  same([stub.entities, stub.light_field], [[], { enabled: true }]);
  same(cardOf(Object.assign({ type: 'custom:spatial-light-color-card' }, stub))._config.light_field.enabled, true);
});
check('P5 the picker\'s documentation link points at this fork', () => {
  const entry = (global.customCards || []).find((c) => c && c.type === 'spatial-light-color-card');
  assert.ok(entry, 'no customCards entry registered');
  same(entry.documentationURL, 'https://github.com/maxi1134/hass-spatial-lights-card');
});

console.log(`\n${oks} ok, ${fails} failing`);
if (fails) process.exit(1);
console.log('a card from the picker projects light, and its docs link is the fork\'s');
