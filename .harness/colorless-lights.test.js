// A light that is on and has no colour of its own is painted WHITE.
//
// A brightness-only or on/off bulb reports no `rgb_color`, and the card used to paint it orange
// `#ffa500` everywhere: its marker, its halo, its pool in the light field and its dot in the wall
// editor. It emits white, and the picker already previews it as white (WHITE_RGB on the brightness
// track). Other domains keep what they had:
//   - switch / input_boolean: `switch_on_color` (a config option, default #ffa500);
//   - binary_sensor: `binary_sensor_on_color`; scene: `scene_color`;
//   - any other domain that can be 'on' with no colour (fan, automation, an old-style group...):
//     the old orange, which there means "active" rather than a colour of light.
// A colour override still wins, an off light is still transparent, and a light that HAS a colour
// keeps it.
//
// C1  _resolveEntityColor, domain by domain.
// C2  The marker markup (_renderLightsHTML): background in standard mode, --light-color in the
//     icon modes.
// C3  The light field: the colour each lit entity's pool is filled with (_renderLightField).
// C4  The full-size wall editor: each light's dot (_drawWallEditor), on and off.
// C5  The stylesheet's fallback for a marker whose colour variable is unset is white too.
// C6  The field's FALLBACK, for a light whose colour it cannot parse (`rgb_color: []`), is white.
//
// Runs the SHIPPED card class (the whole file, evaluated with just enough browser stubbed):
// setConfig, _resolveEntityColor, _renderLightsHTML, _renderLightField, _drawWallEditor and
// _styles are the real ones; the field's fill painter is recorded instead of run, and the wall
// editor draws on a recording context. Synthetic ids only.
//   node colorless-lights.test.js [card.js]
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] || path.join(__dirname, '..', 'hass-spatial-lights-card.js');
const SRC = fs.readFileSync(FILE, 'utf8');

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
global.navigator = { userAgent: 'node' };
global.customCards = [];
global.requestAnimationFrame = () => 1;
global.cancelAnimationFrame = () => {};
global.Image = class { set src(_) { if (this.onerror) this.onerror(); } };
global.ResizeObserver = class { observe() {} disconnect() {} };
const Card = new Function(`${SRC}\nreturn SpatialLightColorCard;`)();

let fails = 0, oks = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { console.log(`FAIL ${name}: got ${g} want ${w}`); fails++; } else { console.log(`  ok  ${name}`); oks++; }
};
const section = (name, fn) => { try { fn(); } catch (e) { console.log(`FAIL ${name}: threw ${e && e.stack}`); fails++; } };

const WHITE = 'rgb(255, 255, 255)', ORANGE = '#ffa500';
// One entity per case. Colourless lights: brightness-only, on/off (no attributes at all), and a
// light in 'white' mode (no rgb_color).
const STATES = {
  'light.dim': { state: 'on', attributes: { brightness: 180, color_mode: 'brightness', supported_color_modes: ['brightness'] } },
  'light.onoff': { state: 'on', attributes: { color_mode: 'onoff', supported_color_modes: ['onoff'] } },
  'light.whitemode': { state: 'on', attributes: { brightness: 255, color_mode: 'white', supported_color_modes: ['white', 'hs'] } },
  'light.blue': { state: 'on', attributes: { brightness: 255, color_mode: 'rgb', supported_color_modes: ['rgb'], rgb_color: [0, 0, 255] } },
  'light.painted': { state: 'on', attributes: { brightness: 255, color_mode: 'brightness', supported_color_modes: ['brightness'] } },
  'light.off': { state: 'off', attributes: { supported_color_modes: ['brightness'] } },
  'switch.plug': { state: 'on', attributes: {} },
  'input_boolean.flag': { state: 'on', attributes: {} },
  'binary_sensor.door': { state: 'on', attributes: {} },
  'scene.eve': { state: 'scening', attributes: {} },
  'fan.ceiling': { state: 'on', attributes: {} },
  'group.downstairs': { state: 'on', attributes: {} },
};
const IDS = Object.keys(STATES);
function card(extra) {
  const o = new Card();
  o.setConfig(Object.assign({ type: 'custom:spatial-light-color-card', entities: IDS,
    positions: Object.fromEntries(IDS.map((id, i) => [id, { x: 6 + (i % 6) * 16, y: 25 + Math.floor(i / 6) * 50 }])),
    color_overrides: { 'light.painted': '#00ff00' } }, extra));
  o._hass = { states: STATES };
  return o;
}

section('C1', () => {
  const o = card();
  const on = (id) => o._resolveEntityColor(id, STATES[id].state === 'on', STATES[id].attributes);
  eq('C1 an on light with no rgb_color is white: brightness-only, on/off, white mode',
    [on('light.dim'), on('light.onoff'), on('light.whitemode')], [WHITE, WHITE, WHITE]);
  eq('C1 an on light with no attributes at all is white', o._resolveEntityColor('light.dim', true, {}), WHITE);
  eq('C1 a light with a colour keeps it; a colour override still wins; an off light stays transparent',
    [on('light.blue'), on('light.painted'), o._resolveEntityColor('light.off', false, STATES['light.off'].attributes)],
    ['rgb(0, 0, 255)', '#00ff00', 'transparent']);
  eq('C1 switch, input_boolean, binary_sensor and scene keep their configured colours (defaults)',
    [on('switch.plug'), on('input_boolean.flag'), on('binary_sensor.door'), o._resolveEntityColor('scene.eve', false, {})],
    [ORANGE, ORANGE, '#4caf50', '#6366f1']);
  const c = card({ switch_on_color: '#123456' });
  eq('C1 a configured switch_on_color is still what a switch gets', c._resolveEntityColor('switch.plug', true, {}), '#123456');
  eq('C1 other domains on with no colour (fan, old-style group) keep the old orange',
    [on('fan.ceiling'), on('group.downstairs')], [ORANGE, ORANGE]);
});

section('C2', () => {
  const marker = (html, id) => {
    const i = html.indexOf(`data-entity="${id}"`);
    const start = html.lastIndexOf('<div class="light', i);
    const m = /style="([^"]*)"/.exec(html.slice(start, i));
    return m ? m[1] : '';
  };
  const std = card()._renderLightsHTML();
  eq('C2 standard mode: a colourless light\'s marker body is white, a fan\'s is still orange',
    [/background:rgb\(255, 255, 255\);/.test(marker(std, 'light.dim')), /background:rgb\(255, 255, 255\);/.test(marker(std, 'light.onoff')),
      /background:#ffa500;/.test(marker(std, 'fan.ceiling'))], [true, true, true]);
  const icon = card({ icon_only_mode: true })._renderLightsHTML();
  eq('C2 icon-only mode: the marker\'s --light-color is white',
    /--light-color:rgb\(255, 255, 255\);/.test(marker(icon, 'light.dim')), true);
  const minimal = card({ minimal_ui: true })._renderLightsHTML();
  eq('C2 minimal-ui mode: the marker\'s --light-color is white',
    /--light-color:rgb\(255, 255, 255\);/.test(marker(minimal, 'light.onoff')), true);
});

section('C3', () => {
  Card._canvas2dSupported = true;
  global.devicePixelRatio = 1;
  const o = card({ light_field: { enabled: true, quality: 'low' } });
  const noop = () => {};
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
  const cv = { width: 0, height: 0, getContext: () => ctx, addEventListener() {}, removeEventListener() {} };
  o._els = { canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 250 }) }, lightField: cv };
  const got = {};
  // A fill's slot is `<entity>#<sample>` (`~n` for a repeated listing); one sample per light here.
  o._fillFieldPolygon = (c, em, poly, rgb, alpha, slot) => { got[String(slot).split('#')[0]] = [rgb.r, rgb.g, rgb.b]; };
  o._drawFieldWalls = () => {};
  o._renderLightField();
  eq('C3 the field fills a colourless light\'s pool white (brightness-only, on/off, white mode)',
    [got['light.dim'], got['light.onoff'], got['light.whitemode']], [[255, 255, 255], [255, 255, 255], [255, 255, 255]]);
  eq('C3 and keeps the others: rgb light, override, switch, fan (orange), scene',
    [got['light.blue'], got['light.painted'], got['switch.plug'], got['fan.ceiling'], got['scene.eve']],
    [[0, 0, 255], [0, 255, 0], [255, 165, 0], [255, 165, 0], [99, 102, 241]]);
  delete global.devicePixelRatio;
});

section('C4', () => {
  const o = card();
  // A recording 2D context: every fill() records the fillStyle it painted with.
  const fills = [];
  const noop = () => {};
  const state = { fillStyle: '' };
  const ctx = new Proxy(state, {
    get: (t, k) => {
      if (k === 'fill') return () => fills.push(t.fillStyle);
      if (k === 'measureText') return () => ({ width: 10 });
      return k in t ? t[k] : noop;
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const box = { left: 0, top: 0, width: 600, height: 375 };
  o._wallEditMode = true;
  o._wallEditorMode = 'walls';
  o._els = { wallStage: { getBoundingClientRect: () => box }, wallViewport: { getBoundingClientRect: () => box },
    wallCanvas: { width: 0, height: 0, getContext: () => ctx } };
  o._drawWallEditor();
  // In walls mode each entity with a position gets exactly one dot, in list order.
  const dot = Object.fromEntries(IDS.map((id, i) => [id, fills[i]]));
  eq('C4 the wall editor draws one dot per entity', fills.length, IDS.length);
  eq('C4 a colourless light\'s dot is white (on: 0.95)', [dot['light.dim'], dot['light.onoff']],
    ['rgba(255,255,255,0.95)', 'rgba(255,255,255,0.95)']);
  eq('C4 an off light, which has no colour, is a faint white dot (0.35), not a faint orange one', dot['light.off'], 'rgba(255,255,255,0.35)');
  eq('C4 the others keep theirs: rgb light, override, switch, fan (orange)',
    [dot['light.blue'], dot['light.painted'], dot['switch.plug'], dot['fan.ceiling']],
    ['rgba(0,0,255,0.95)', 'rgba(0,255,0,0.95)', 'rgba(255,165,0,0.95)', 'rgba(255,165,0,0.95)']);
});

section('C5', () => {
  const css = card()._styles().replace(/\/\*[\s\S]*?\*\//g, '');
  const fallbacks = [...css.matchAll(/var\(--light-color,\s*([^)]*\)?)\)/g)].map((m) => m[1].trim());
  eq('C5 no marker style falls back to orange for an unset colour', fallbacks.filter((f) => /ffa500/i.test(f)).length, 0);
  eq('C5 the on-marker ring and glow fall back to white', css.includes('var(--light-color, rgb(255, 255, 255))'), true);
});

section('C6', () => {
  // A light whose colour the field cannot parse: `rgb_color: []` (an integration reporting an empty
  // colour) resolves to 'rgb(undefined, ...)', which _fieldRGB rejects, so the emitter takes its
  // FALLBACK colour -- a branch none of the lights above reach. It is a light's colourless colour,
  // white, like the wall editor's dot; it was hardcoded orange.
  Card._canvas2dSupported = true;
  global.devicePixelRatio = 1;
  const ids = ['light.emptyrgb', 'fan.ceiling'];
  const S = { 'light.emptyrgb': { state: 'on', attributes: { brightness: 200, color_mode: 'rgb', supported_color_modes: ['rgb'], rgb_color: [] } },
    'fan.ceiling': STATES['fan.ceiling'] };
  const o = new Card();
  o.setConfig({ type: 'custom:spatial-light-color-card', entities: ids,
    positions: { 'light.emptyrgb': { x: 30, y: 50 }, 'fan.ceiling': { x: 70, y: 50 } }, light_field: { enabled: true, quality: 'low' } });
  o._hass = { states: S };
  const noop = () => {};
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
  o._els = { canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 250 }) },
    lightField: { width: 0, height: 0, getContext: () => ctx, addEventListener() {}, removeEventListener() {} } };
  const got = {};
  o._fillFieldPolygon = (c, em, poly, rgb, alpha, slot) => { got[String(slot).split('#')[0]] = [rgb.r, rgb.g, rgb.b]; };
  o._drawFieldWalls = () => {};
  o._renderLightField();
  eq('C6 the field paints a light with an unparseable rgb_color white (the emitter fallback), a fan still orange',
    [got['light.emptyrgb'], got['fan.ceiling']], [[255, 255, 255], [255, 165, 0]]);
  delete global.devicePixelRatio;
});

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} colourless-light assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
