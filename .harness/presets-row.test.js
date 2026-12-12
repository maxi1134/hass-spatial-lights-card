// The presets row under the colour bars: what it costs the panel when it is
// narrow (phones) and when it is empty.
//
// R1  Phones. Inside `@media (max-width: 768px)` the row used to carry
//     `max-width: calc(100% - 140px)`, the room left beside the 128px colour
//     wheel the bars replaced. With no wheel beside it the row got 195 of a
//     375px phone's 335px and wrapped its presets onto extra lines, making the
//     panel 72-108px taller. No rule may cap the row's width.
// R2  An EMPTY row (no power toggle, no presets) is 0px tall but is still a
//     flex item, so it cost the panel one gap (12px, 8px tight). The markup
//     marks it `.is-empty` (a class, not :has(), for Safari < 15.4), and only
//     it: a row with the toggle, with presets, or with both is not empty.
// R3  The stylesheet hides `.is-empty`, and in switch-only mode (where the
//     toggle is hidden with the bars) any row without presets.
// R4  `_refreshColorPresets`, which swaps the presets in place without a
//     render, keeps `.is-empty` in step: presets arriving clear it, presets
//     leaving set it again, and a row holding the toggle never gets it.
//
// Runs the SHIPPED card class (the whole file, evaluated with just enough of
// the browser stubbed): setConfig, _styles, _renderControlsFloating,
// _renderControlsBelow and _refreshColorPresets are the real ones. Synthetic
// ids only.
//   node presets-row.test.js [card.js]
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
const section = (name, fn) => { try { fn(); } catch (e) { console.log(`FAIL ${name}: threw ${e && e.message}`); fails++; } };

const lamp = (rgb) => ({ state: 'on', attributes: { brightness: 200, supported_color_modes: ['rgb', 'color_temp'], color_mode: 'rgb', rgb_color: rgb } });
function card(extra) {
  const o = new Card();
  o.setConfig(Object.assign({ type: 'custom:spatial-light-color-card', entities: ['light.a', 'light.b'],
    positions: { 'light.a': { x: 20, y: 30 }, 'light.b': { x: 70, y: 60 } } }, extra));
  o._hass = { states: { 'light.a': lamp([255, 0, 0]), 'light.b': lamp([0, 0, 255]) } };
  o._selectedLights = new Set(['light.a']);
  return o;
}
// The body of the first rule for `selector` inside `block` (comments stripped).
function ruleBody(block, selector) {
  const re = new RegExp('(^|[\\s};])' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}');
  const m = re.exec(block);
  return m ? m[2] : null;
}
// The text of the first `@media (...)` block whose prelude matches.
function atBlock(css, prelude) {
  const i = css.indexOf(prelude);
  if (i < 0) return null;
  const open = css.indexOf('{', i);
  let depth = 0, k = open;
  for (; k < css.length; k++) { if (css[k] === '{') depth++; else if (css[k] === '}' && --depth === 0) break; }
  return css.slice(open + 1, k);
}
const rowClasses = (html) => {
  const m = /<div class="(presets-row[^"]*)"/.exec(html);
  return m ? m[1].split(/\s+/).sort() : null;
};

section('R1', () => {
  const css = card()._styles().replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = atBlock(css, '@media (max-width: 768px)');
  const body = phone && ruleBody(phone, '.presets-row');
  eq('R1 the phone block still has its .presets-row rule (the test is looking at the right thing)', body != null, true);
  eq('R1 phones: the presets row carries no max-width (the 128px wheel it made room for is gone)',
    body == null ? 'no rule' : (/max-width/.test(body) ? body.trim().replace(/\s+/g, ' ') : 'none'), 'none');
  const base = ruleBody(css, '.presets-row');
  eq('R1 and the base rule caps nothing either', base != null && !/max-width/.test(base), true);
});

section('R2', () => {
  const ctx = (o) => o._getControlContext();
  const shapes = [
    ['no toggle, no presets', { show_power_button: false }, ['is-empty', 'presets-row']],
    ['toggle, no presets', {}, ['presets-row']],
    ['no toggle, presets', { show_power_button: false, color_presets: ['#ff0000'] }, ['has-presets', 'presets-row']],
    ['toggle and presets', { color_presets: ['#ff0000'] }, ['has-presets', 'presets-row']],
  ];
  for (const [label, extra, want] of shapes) {
    const o = card(extra);
    eq(`R2 floating, ${label}: the row's classes`, rowClasses(o._renderControlsFloating(true, ctx(o))), want);
    eq(`R2 below, ${label}: the row's classes`, rowClasses(o._renderControlsBelow(ctx(o))), want);
  }
});

section('R3', () => {
  const css = card()._styles().replace(/\/\*[\s\S]*?\*\//g, '');
  const hides = (sel) => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .some(([, sels, body]) => sels.split(',').map((s) => s.trim()).includes(sel) && /display\s*:\s*none/.test(body));
  eq('R3 an empty row is not displayed, so it takes no gap', hides('.presets-row.is-empty'), true);
  eq('R3 in switch-only mode (toggle hidden) a row without presets is not displayed either, floating and below',
    [hides('.controls-floating.switch-only-mode .presets-row:not(.has-presets)'),
      hides('.controls-below.switch-only-mode .presets-row:not(.has-presets)')], [true, true]);
});

section('R4', () => {
  // A row as the DOM would hold it: a classList, an optional toggle, one presets area.
  const mkRow = (withToggle, classes) => {
    const set = new Set(classes);
    const row = {
      classList: { toggle: (c, on) => { if (on === undefined) on = !set.has(c); if (on) set.add(c); else set.delete(c); return on; },
        contains: (c) => set.has(c), add: (c) => set.add(c), remove: (c) => set.delete(c) },
      querySelector: (s) => (s === '.power-toggle' && withToggle ? {} : null),
      classes: () => [...set].sort(),
    };
    const area = { innerHTML: '', closest: (s) => (s === '.presets-row' ? row : null) };
    return { row, area };
  };
  const run = (o, area) => {
    o.shadowRoot = { querySelectorAll: (s) => (s === '.presets-area' ? [area] : []) };
    o._bindPresetHandlers = () => {};
    o._refreshEffectPresetIcons = () => {};
    o._refreshColorPresets();
  };
  // No toggle: presets arrive, then leave.
  const o = card({ show_power_button: false });
  const { row, area } = mkRow(false, ['presets-row', 'is-empty']);
  o._config = Object.assign({}, o._config, { color_presets: ['#ff0000'] });
  run(o, area);
  const withPresets = row.classes();
  o._config = Object.assign({}, o._config, { color_presets: [] });
  run(o, area);
  eq('R4 no toggle: presets arriving clear .is-empty, presets leaving set it again',
    [withPresets, row.classes()], [['has-presets', 'presets-row'], ['is-empty', 'presets-row']]);
  // With the toggle: never empty.
  const t = card({});
  const r2 = mkRow(true, ['presets-row']);
  t._config = Object.assign({}, t._config, { color_presets: ['#ff0000'] });
  run(t, r2.area);
  t._config = Object.assign({}, t._config, { color_presets: [] });
  run(t, r2.area);
  eq('R4 with the power toggle the row is never marked empty', r2.row.classes(), ['presets-row']);
});

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} presets-row assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
