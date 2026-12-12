// The full-size wall editor's "an ancestor is acting as its containing block" warning.
//
// _openWallEditor shows the editor with showModal() and, a frame later, checks that it really
// reached the top layer, logging a console warning with numbers if it looks boxed in. It judged
// that from WIDTH alone (`box.width < 90% of the viewport`), but the dialog is `width: fit-content`
// under `max-height: 95vh`: a plan limited by HEIGHT gives a narrow dialog on every wide screen,
// so the warning fired on every open at 1440x800 and 1920x1080 for a dialog that was exactly
// where it belonged (measured in Chrome).
//
// W1  A dialog in the top layer (`:modal`) cannot be confined by an ancestor: no warning, whatever
//     its size.
// W2  The fallback paths still warn when the box really is small: the dialog opened without
//     showModal (it threw), or a browser that does not know `:modal`, and a box short of the
//     viewport in BOTH axes.
// W3  ...and stay quiet there for a dialog at full height (a height-limited plan).
//
// Runs the SHIPPED _openWallEditor on `new SpatialLightColorCard()` (the whole file, evaluated
// with just enough browser stubbed). The dialog is a stub whose box and `:modal` answer each case
// sets; the frame callback runs at once. Synthetic config only.
//   node wall-editor-warning.test.js [card.js]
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
global.requestAnimationFrame = (fn) => { fn(); return 1; };   // the check's frame, run at once
global.cancelAnimationFrame = () => {};
global.Image = class { set src(_) { if (this.onerror) this.onerror(); } };
global.ResizeObserver = class { observe() {} disconnect() {} };
const Card = new Function(`${SRC}\nreturn SpatialLightColorCard;`)();

let fails = 0, oks = 0;
const eq = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { console.log(`FAIL ${name}: got ${g} want ${w}`); fails++; } else { console.log(`  ok  ${name}`); oks++; }
};
const WARN = [];
console.warn = (...a) => WARN.push(a.map((x) => (x && x.message) || String(x)).join(' '));

// One open of the editor; returns the confinement warnings it logged.
// modal: true / false / 'unsupported' (matches(':modal') throws); showModal: 'ok' / 'throws'.
function open({ vw, vh, box, modal, showModal = 'ok' }) {
  global.innerWidth = vw; global.innerHeight = vh;
  const o = new Card();
  o.setConfig({ type: 'custom:spatial-light-color-card', entities: ['light.a'], positions: { 'light.a': { x: 50, y: 50 } } });
  const overlay = {
    open: false, isConnected: true,
    showModal() { if (showModal === 'throws') throw new Error('injected showModal failure'); this.open = true; },
    setAttribute(k) { if (k === 'open') this.open = true; },
    matches(sel) {
      if (sel !== ':modal') return false;
      if (modal === 'unsupported') throw new SyntaxError("':modal' is not a valid selector");
      return modal;
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: box[0], height: box[1] }),
  };
  o._wallEditMode = true;
  o._els = { wallOverlay: overlay };
  WARN.length = 0;
  o._openWallEditor();
  return WARN.filter((w) => /containing block/.test(w)).length;
}

// W1: top layer, height-limited dialogs on wide screens (the reported false alarm), and a small one.
eq('W1 modal, 1440x800, a height-limited dialog 700x760: no warning', open({ vw: 1440, vh: 800, box: [700, 760], modal: true }), 0);
eq('W1 modal, 1920x1080, a height-limited dialog 1000x1026: no warning', open({ vw: 1920, vh: 1080, box: [1000, 1026], modal: true }), 0);
eq('W1 modal, even a small dialog (300x200): no ancestor can box in the top layer', open({ vw: 1440, vh: 800, box: [300, 200], modal: true }), 0);
// W2: the fallbacks, really confined.
eq('W2 showModal threw (not modal), boxed into 300x200 of 1440x800: warns', open({ vw: 1440, vh: 800, box: [300, 200], modal: false, showModal: 'throws' }), 1);
eq('W2 no :modal support, boxed into 300x200 of 1440x800: warns', open({ vw: 1440, vh: 800, box: [300, 200], modal: 'unsupported' }), 1);
// W3: the fallbacks, at full height.
eq('W3 not modal, a height-limited dialog 700x760 of 1440x800: no warning', open({ vw: 1440, vh: 800, box: [700, 760], modal: false, showModal: 'throws' }), 0);
eq('W3 no :modal support, a height-limited dialog 1000x1026 of 1920x1080: no warning', open({ vw: 1920, vh: 1080, box: [1000, 1026], modal: 'unsupported' }), 0);

console.log(fails ? `\n${fails} FAILED, ${oks} passed` : `\nall ${oks} wall editor warning assertions pass against shipped code`);
process.exit(fails ? 1 : 0);
