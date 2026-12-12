// A light GROUP selected together with its own members must reach each light once.
//
// Selecting a group and some of its members (a lasso over a room that holds both, Ctrl+A on a plan
// that shows a group next to its lamps) commanded the members twice: a Zigbee2MQTT group plus its
// members sent the group's groupcast AND the group entity again with the leftovers; an HA light
// group plus a member sent the member directly AND through the group. Upstream 7742da4 fixed it by
// dropping members from the SELECTION, which in this fork breaks two things, so the fix is at
// dispatch instead (`_planGroupedDispatch`):
//
// G1  Z2M group + both members: one groupcast, nothing else.
// G2  HA light group (`attributes.entity_id`) + a member + another light: the member is reached
//     through the group only.
// G3  A SCENE also carries `attributes.entity_id`, but a scene takes no colour: its lights keep
//     their own colour command (what upstream's port broke).
// G4  Power: the on/off decision reads the FULL selection. A partly-on group with an off member
//     selected turns ON (upstream's port flipped it to off), and the member is not sent twice.
// G5  A group only covers its members for a call it will actually receive: a colour call skips a
//     group whose modes have no colour, so its member gets the colour itself.
// G6  An HA group covering the same lights as an unselected Z2M group: the selected group alone,
//     no groupcast on top.
// G7  Brightness, colour temperature and effect go through the same plan.
// G8  Nested groups cover transitively; two groups that list each other both still get the call.
// G9  Nothing changes for a selection without groups.
// G10 A picked groupcast group that is itself in the selection is not sent again with the
//     leftovers (reachable when HA's member list for a Z2M group disagrees with the registry).
//
// Runs the SHIPPED card class (the whole file, evaluated with just enough of the browser stubbed):
// _applyColorWheelSelection, _toggleSelection, _handleBrightnessChange, _handleTemperatureChange,
// _applyEffectPreset, _planGroupedDispatch and its helpers are the real ones, on synthetic ids.
// callService is recorded.
//   node group-dispatch.test.js [card.js]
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

const RGB_CT = ['xy', 'color_temp'];
const light = (on = true, extra = {}) => ({ state: on ? 'on' : 'off',
  attributes: { supported_color_modes: RGB_CT, color_mode: 'xy', brightness: 180, effect_list: ['colorloop'], ...extra } });
// A card whose hass holds `states`; Z2M groups from `z2m` ({groupId: [members]}).
function card(states, selected, z2m = null) {
  const calls = [];
  const o = new Card();
  const ids = Object.keys(states);
  o.setConfig({ type: 'custom:spatial-light-color-card', entities: ids,
    positions: Object.fromEntries(ids.map((id, i) => [id, { x: 10 + i * 10, y: 50 }])) });
  o._hass = { states, callService(d, s, data) { calls.push({ d, s, ids: [].concat(data.entity_id), data }); return Promise.resolve(); } };
  o._zigbeeGroups = z2m ? new Map(Object.entries(z2m).map(([g, m]) => [g, new Set(m)])) : null;
  o._selectedLights = new Set(selected);
  o._announce = () => {};
  o._announceApplied = () => {};
  o._els = {};
  return { o, calls };
}
// How many service calls name each entity directly.
const perEntity = (calls) => { const n = {}; for (const c of calls) for (const id of c.ids) n[id] = (n[id] || 0) + 1; return n; };
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

section('G1', () => {
  const { o, calls } = card({ 'light.grp': light(), 'light.a': light(), 'light.b': light() }, ['light.grp', 'light.a', 'light.b'],
    { 'light.grp': ['light.a', 'light.b'] });
  o._applyColorWheelSelection([255, 0, 0]);
  eq('G1 Z2M group + both members, colour: the group commanded once, its members not at all', sorted(perEntity(calls)), { 'light.grp': 1 });
});

section('G2', () => {
  const S = { 'light.grp': light(true, { entity_id: ['light.a', 'light.b'] }), 'light.a': light(), 'light.b': light(), 'light.c': light() };
  const { o, calls } = card(S, ['light.grp', 'light.a', 'light.c']);
  o._applyColorWheelSelection([255, 0, 0]);
  eq('G2 HA light group + a member + another light, colour: the member only through its group',
    sorted(perEntity(calls)), { 'light.c': 1, 'light.grp': 1 });
});

section('G3', () => {
  const S = { 'scene.eve': { state: 'scening', attributes: { entity_id: ['light.a', 'light.b'] } }, 'light.a': light(), 'light.b': light() };
  const { o, calls } = card(S, ['scene.eve', 'light.a', 'light.b']);
  o._applyColorWheelSelection([0, 0, 255]);
  const colour = calls.filter((c) => c.data.rgb_color);
  eq('G3 a scene + its own lights, colour: the lights still get the colour, each once',
    sorted(perEntity(colour)), { 'light.a': 1, 'light.b': 1 });
});

section('G4', () => {
  // The group is 'on' because one member is; the OTHER member is off and selected with it.
  const S = { 'light.grp': light(true, { entity_id: ['light.a', 'light.b'] }), 'light.a': light(true), 'light.b': light(false) };
  const { o, calls } = card(S, ['light.grp', 'light.b']);
  o._toggleSelection(['light.grp', 'light.b']);
  eq('G4 power on a partly-on group + its off member: turns ON (the full selection decides)',
    [...new Set(calls.map((c) => `${c.d}.${c.s}`))], ['light.turn_on']);
  eq('G4 and the member is reached through the group only', sorted(perEntity(calls)), { 'light.grp': 1 });
  const z = card({ 'light.grp': light(), 'light.a': light(false), 'light.b': light(false) }, [], { 'light.grp': ['light.a', 'light.b'] });
  z.o._toggleSelection(['light.grp', 'light.a', 'light.b']);
  eq('G4 power on a Z2M group + both members: one call, to the group', sorted(perEntity(z.calls)), { 'light.grp': 1 });
});

section('G5', () => {
  const S = { 'light.grp': light(true, { entity_id: ['light.a', 'light.b'], supported_color_modes: ['color_temp'], color_mode: 'color_temp' }),
    'light.a': light(), 'light.b': light(true, { supported_color_modes: ['color_temp'], color_mode: 'color_temp' }) };
  const { o, calls } = card(S, ['light.grp', 'light.a']);
  o._applyColorWheelSelection([0, 255, 0]);
  eq('G5 a group that takes no colour + an rgb member, colour: the member gets it directly, the group nothing',
    sorted(perEntity(calls)), { 'light.a': 1 });
});

section('G6', () => {
  const S = { 'light.h': light(true, { entity_id: ['light.a', 'light.b'] }), 'light.z': light(), 'light.a': light(), 'light.b': light() };
  const { o, calls } = card(S, ['light.h', 'light.a', 'light.b'], { 'light.z': ['light.a', 'light.b'] });
  o._applyColorWheelSelection([255, 0, 255]);
  eq('G6 HA group + its members, an unselected Z2M group over the same lights: the HA group alone, no groupcast',
    sorted(perEntity(calls)), { 'light.h': 1 });
});

section('G7', () => {
  const S = () => ({ 'light.grp': light(true, { entity_id: ['light.a', 'light.b'] }), 'light.a': light(), 'light.b': light(), 'light.c': light() });
  const sel = ['light.grp', 'light.a', 'light.c'];
  const b = card(S(), sel);
  b.o._pendingBrightness = 100;
  b.o._handleBrightnessChange();
  eq('G7 brightness: the member only through its group', sorted(perEntity(b.calls)), { 'light.c': 1, 'light.grp': 1 });
  const t = card(S(), sel);
  t.o._pendingTemperature = 3000;
  t.o._handleTemperatureChange();
  eq('G7 colour temperature: the member only through its group', sorted(perEntity(t.calls)), { 'light.c': 1, 'light.grp': 1 });
  const e = card(S(), sel);
  e.o._config = Object.assign({}, e.o._config, { effect_presets: [{ effect: 'colorloop', icon: 'mdi:x', lights: [] }] });
  e.o._applyEffectPreset('colorloop');
  eq('G7 effect: the member only through its group', sorted(perEntity(e.calls)), { 'light.c': 1, 'light.grp': 1 });
});

section('G8', () => {
  const nested = { 'light.g1': light(true, { entity_id: ['light.g2'] }), 'light.g2': light(true, { entity_id: ['light.a', 'light.b'] }),
    'light.a': light(), 'light.b': light() };
  const n = card(nested, ['light.g1', 'light.a']);
  n.o._applyColorWheelSelection([1, 2, 3]);
  eq('G8 a group of a group + a member two levels down: the outer group alone', sorted(perEntity(n.calls)), { 'light.g1': 1 });
  const cyc = { 'light.g1': light(true, { entity_id: ['light.g2', 'light.a'] }), 'light.g2': light(true, { entity_id: ['light.g1', 'light.b'] }),
    'light.a': light(), 'light.b': light() };
  const c = card(cyc, ['light.g1', 'light.g2']);
  c.o._applyColorWheelSelection([1, 2, 3]);
  eq('G8 two groups listing each other: neither covers the other away, both get the call',
    sorted(perEntity(c.calls)), { 'light.g1': 1, 'light.g2': 1 });
});

section('G10', () => {
  // The member dedupe reads HA's member list first (`attributes.entity_id`, even an empty one), so
  // a Z2M group whose HA state lists NO members keeps its members in the selection; the groupcast
  // planner (the registry's members) then covers them, and the group itself must not be sent again
  // with the leftovers.
  const S = { 'light.zg': light(true, { entity_id: [] }), 'light.x': light(), 'light.y': light() };
  const { o, calls } = card(S, ['light.zg', 'light.x', 'light.y'], { 'light.zg': ['light.x', 'light.y'] });
  o._applyColorWheelSelection([4, 5, 6]);
  eq('G10 Z2M group listing no members in HA + its registry members, colour: one groupcast, nothing else',
    sorted(perEntity(calls)), { 'light.zg': 1 });
});

section('G9', () => {
  const S = { 'light.a': light(), 'light.b': light(), 'switch.x': { state: 'on', attributes: {} } };
  const { o, calls } = card(S, ['light.a', 'light.b', 'switch.x']);
  o._applyColorWheelSelection([9, 9, 9]);
  o._toggleSelection(['light.a', 'light.b', 'switch.x']);
  eq('G9 no groups: one batched colour call, then one turn_off per domain, exactly as before',
    calls.map((c) => [`${c.d}.${c.s}`, c.ids]),
    [['light.turn_on', ['light.a', 'light.b']], ['light.turn_off', ['light.a', 'light.b']], ['switch.turn_off', ['switch.x']]]);
});

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} group dispatch assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
