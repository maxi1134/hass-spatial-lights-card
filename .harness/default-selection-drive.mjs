// Drives default-selection.html in headless Chrome over CDP. Synthetic ids only.
//   node .harness/default-selection-drive.mjs [card.js relative to the repo root, default hass-spatial-lights-card.js]
//     [baseline, default .harness/_baseline-head.js: git show HEAD:hass-spatial-lights-card.js > .harness/_baseline-head.js]
// Writes .harness/perf-out/default-selection-results.json; exits 1 on any failed check or console error.
// Own profile and port, in-process http server; Chrome, the server and the profile are removed at the end.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);                       // the repo root
const SRC = process.argv[2] || 'hass-spatial-lights-card.js';
const BASE = process.argv[3] || '.harness/_baseline-head.js';
const OUTDIR = path.join(HERE, 'perf-out');
fs.mkdirSync(OUTDIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  const type = p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const HTTP = server.address().port;
const PORT = 9300 + Math.floor(Math.random() * 600);
const PROFILE = path.join(HERE, 'chrome-profile-' + PORT);
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--window-size=1100,800', '--force-color-profile=srgb',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
let ws = null;
async function cleanup() {
  try { if (ws) ws.close(); } catch (_) {}
  try { chrome.kill(); } catch (_) {}
  try { server.close(); } catch (_) {}
  for (let i = 0; i < 20; i++) { await sleep(300); try { fs.rmSync(PROFILE, { recursive: true, force: true }); break; } catch (_) {} }
  return !fs.existsSync(PROFILE);
}
let target = null;
for (let i = 0; i < 100 && !target; i++) { await sleep(150); try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch (_) {} }
if (!target) { console.log('no chrome target'); await cleanup(); process.exit(1); }
ws = new WebSocket(target.webSocketDebuggerUrl); let nextId = 1; const pending = new Map();
const consoleErrors = [], consoleWarnings = [], logErrors = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result); return; }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map((a) => a.value !== undefined ? String(a.value) : (a.description || '')).join(' ');
    if (msg.params.type === 'error') consoleErrors.push(text);
    if (msg.params.type === 'warning') consoleWarnings.push(text);
  }
  if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push('EXCEPTION ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 400));
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/favicon/.test(msg.params.entry.url || '')) logErrors.push(msg.params.entry.text + ' ' + (msg.params.entry.url || ''));
};
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((res, rej) => { const id = nextId++; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(expr.slice(0, 80) + ' :: ' + JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });

async function click(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(70);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(450);
}
async function tapRoom(name) { const p = await ev(`floorPoint(${JSON.stringify(name)})`); if (!p) throw new Error('no free floor in ' + name); await click(p.x, p.y); }
async function wheel() { const p = await ev(`planPoint(50, 92)`); await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.x, y: p.y, deltaX: 0, deltaY: 1 }); }
async function load(src) {
  await send('Page.navigate', { url: `http://127.0.0.1:${HTTP}/.harness/default-selection.html?src=../${src}` });
  for (let i = 0; i < 100; i++) { await sleep(100); try { if (await ev(`!!customElements.get('spatial-light-color-card') && typeof mount === 'function'`)) break; } catch (_) {} }
}
const mount = (over = {}, opts = {}) => ev(`mount(${JSON.stringify(over)}, ${JSON.stringify(opts)})`);

const OUT = { src: SRC, base: BASE, probes: {}, checks: [] };
let failed = 0;
const check = (name, ok, detail) => { OUT.checks.push({ name, ok: !!ok, detail }); if (!ok) failed++; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const LOFT3 = ['light.loft_ceiling', 'light.loft_lamp', 'light.study_desk'];
const DEN = ['light.den_lamp'];
const KITCHEN_A = ['light.kitchen_main', 'light.kitchen_spot', 'light.kitchen_strip', 'light.nook_lamp'];
const beside = (v) => v.panel && v.panel.visible && v.panel.roomOverlapPx2 === 0 && v.panel.markerOverlapPx2 === 0;
const run = async (name, fn) => { try { OUT.probes[name] = await fn(); } catch (e) { OUT.probes[name] = { ERROR: String(e).slice(0, 600) }; check(name + ' ran', false, String(e).slice(0, 300)); } };

// ---------- P0 a card without the option: the same markup, listeners and messages as the baseline ----------
await run('noOptionParity', async () => {
  const one = async (src) => {
    await load(src);
    await ev('listenReset()');
    const build = await mount({}, {});
    // The room clip-path ids are random per card instance (unique on the page); everything else must match.
    const markup = (await ev('markup()')).replace(/\bslr[a-z0-9]+-r/g, 'slrID-r');
    await tapRoom('den');
    const afterTap = await ev('view()');
    await ev('detach()'); await sleep(1500); await ev('attachNow()'); await sleep(600);
    await ev('moveSameTask()'); await sleep(400);
    const subsAfterChurn = await ev('stateChurn(20)');
    await sleep(300);
    return { build, markupLen: markup.length, markup, afterTap: { sel: afterTap.sel, covered: afterTap.covered }, listen: await ev('listenRead()'), subs: subsAfterChurn, final: await ev('sel()') };
  };
  const b = await one(BASE), s = await one(SRC);
  if (b.markup !== s.markup) { fs.writeFileSync(path.join(OUTDIR, 'markup-base.html'), b.markup); fs.writeFileSync(path.join(OUTDIR, 'markup-src.html'), s.markup); }
  check('P0 no-option markup identical to the baseline (per-instance clip ids normalized)', b.markup === s.markup, { base: b.markupLen, src: s.markupLen });
  check('P0 no-option listener adds/removes identical through mount, tap, detach/reattach, move, 20 hass updates', same(b.listen, s.listen), { base: b.listen, src: s.listen });
  check('P0 no subscribeMessage at all, in both', b.subs === 0 && s.subs === 0, { base: b.subs, src: s.subs });
  check('P0 same selection behaviour (tap den, survive moves)', same(b.afterTap, s.afterTap) && same(b.final, s.final), { base: [b.afterTap, b.final], src: [s.afterTap, s.final] });
  return { base: { build: b.build, listen: b.listen, markupLen: b.markupLen }, src: { build: s.build, listen: s.listen, markupLen: s.markupLen } };
});

await load(SRC);
// ---------- P1 the open = a real tap on that room ----------
await run('openEqualsTap', async () => {
  await mount({}, {});
  await tapRoom('loft');
  await sleep(700);
  const tap = await ev('view()');
  await mount({ default_selection: 'loft' }, { wait: 1300 });
  const def = await ev('view()');
  check('P1 open selects the room', same(def.sel, LOFT3), def.sel);
  check('P1 outline drawn (covered room) like the tap', def.covered.length === 1 && same(def.covered, tap.covered), { def: def.covered, tap: tap.covered });
  check('P1 panel beside the room: no overlap with the room outline or its markers', beside(def), def.panel);
  check('P1 panel target identical to the tap', def.panel.x === tap.panel.x && def.panel.y === tap.panel.y, { def: [def.panel.x, def.panel.y], tap: [tap.panel.x, tap.panel.y] });
  check('P1 caption identical', def.caption === tap.caption && /Loft/.test(def.caption || ''), { def: def.caption, tap: tap.caption });
  check('P1 announcement identical', def.announced === tap.announced, { def: def.announced, tap: tap.announced });
  check('P1 _lastRoomTap key identical', same(def.lastRoomTap, tap.lastRoomTap), { def: def.lastRoomTap, tap: tap.lastRoomTap });
  return { tap, def };
});

// ---------- P2 navigate away and back re-applies; a same-task move does not ----------
await run('navigateAwayBack', async () => {
  await mount({ default_selection: 'loft' }, { wait: 1300 });
  await tapRoom('den');
  const picked = await ev('sel()');
  await ev('detach()'); await sleep(1500);
  const relayout = await ev('attachNow()');        // off the page 1.5 s on the same address: a slow re-layout
  await sleep(500);
  check('P2 a 1.5 s detach on the same address (no navigation) keeps the user selection', same(relayout.sel, DEN) && same(await ev('sel()'), DEN), relayout.sel);
  await ev('leaveView()'); await sleep(1500);
  const sync = await ev('backToView()');
  await sleep(700);
  const settled = await ev('view()');
  check('P2 user picked den', same(picked, DEN), picked);
  check('P2 navigating away and back applies the default in the attach task', same(sync.sel, LOFT3), sync.sel);
  check('P2 ...with the outline and the panel beside the room', settled.covered.length === 1 && beside(settled), settled);
  await tapRoom('den');
  const moved = await ev('moveSameTask()');
  await sleep(600);
  const after = await ev('sel()');
  check('P2 a same-task move keeps the user selection', same(moved, DEN) && same(after, DEN), { moved, after });
  return { picked, relayout: relayout.sel, sync: sync.sel, settled, moved, after };
});

// ---------- P3 idle return ----------
await run('idleReturn', async () => {
  await mount({ default_selection: 'loft', default_selection_idle: 2 }, { wait: 1300, idleMin: 1 });
  await tapRoom('den');
  const t0 = Date.now();
  await sleep(1200 - (Date.now() - t0));
  const at1 = await ev('sel()');
  await wheel();                                   // activity at ~1.2 s pushes the return to ~3.2 s
  await sleep(2600 - (Date.now() - t0));
  const at26 = await ev('sel()');
  await sleep(4200 - (Date.now() - t0));
  const back = await ev('view()');
  check('P3 still the user\'s room before the idle time', same(at1, DEN), at1);
  check('P3 activity (a wheel) pushes the return out', same(at26, DEN), at26);
  check('P3 the default comes back after the idle time, outlined, panel beside it', same(back.sel, LOFT3) && back.covered.length === 1 && beside(back), back);
  return { at1, at26, back };
});

// ---------- P4 template result changes ----------
const TPL = "{{ states('input_select.tablet_room') }}";
await run('templateFollow', async () => {
  await mount({ default_selection: TPL }, { wait: 600 });
  const s0 = await ev('subs()');
  const before = await ev('sel()');
  await ev(`push('loft')`); await sleep(500);
  const first = await ev('view()');
  await ev(`push('den')`); await sleep(500);
  const followed = await ev('sel()');
  await tapRoom('kitchen');
  const touched = await ev('sel()');
  await ev(`push('loft')`); await sleep(500);
  const notFollowed = await ev('sel()');
  const churnSubs = await ev('stateChurn(50)');
  await ev('leaveView()'); await sleep(1500);
  const reattach = await ev('backToView()');
  await sleep(300);
  const s1 = await ev('subs()');
  check('P4 one render_template subscription with the template, report_errors and every variable', s0.length === 1 && s0[0].msg.type === 'render_template' && s0[0].msg.template === TPL && s0[0].msg.report_errors === true
    && same(Object.keys(s0[0].msg.variables).sort(), ['kiosk', 'kiosk_area', 'kiosk_area_name', 'kiosk_device_id', 'kiosk_name', 'query', 'user', 'user_id']), s0);
  check('P4 nothing applied before the first result', before.length === 0, before);
  check('P4 the first result is applied as the open (outline, panel beside)', same(first.sel, LOFT3) && first.covered.length === 1 && beside(first), first);
  check('P4 a changed result is followed while untouched', same(followed, DEN), followed);
  check('P4 ...and not once the user changed the selection', same(touched, KITCHEN_A) && same(notFollowed, KITCHEN_A), { touched, notFollowed });
  check('P4 50 hass state updates open no new subscription', churnSubs === 1, churnSubs);
  check('P4 re-attach: old subscription closed, a new one opened, the latest result applied in the attach task', s1.length === 2 && s1[0].unsubbed && !s1[1].unsubbed && same(reattach.sel, LOFT3), { subs: s1.map((s) => s.unsubbed), sel: reattach.sel });
  return { first, followed, touched, notFollowed, reattach: reattach.sel };
});

// ---------- P5 Kiosk Satellite variables ----------
await run('kioskAbsent', async () => {
  await mount({ default_selection: "{{ kiosk_area or 'den' }}" }, { wait: 600 });
  const v = await ev('vars()');
  await ev(`push('den')`); await sleep(500);
  const s = await ev('view()');
  check('P5a outside Kiosk Satellite the kiosk variables are empty and the template still renders', v && v.kiosk === false && v.kiosk_name === '' && v.kiosk_area === '' && v.kiosk_area_name === '' && v.kiosk_device_id === '', v);
  check('P5a the result applies', same(s.sel, DEN) && s.covered.length === 1, s);
  return { vars: v, sel: s.sel };
});
await run('kioskPresent', async () => {
  await mount({ default_selection: '{{ kiosk_area }}' }, { wait: 800, kiosk: { name: 'Panel Alpha', ip: '10.0.0.21', model: 'Tablet' } });
  const v = await ev('vars()');
  await ev(`push('den')`); await sleep(500);
  const s = await ev('view()');
  check('P5b inside Kiosk Satellite: its own device (not the same-named decoy) and that device\'s area', v && v.kiosk === true && v.kiosk_name === 'Panel Alpha' && v.kiosk_device_id === 'dev_a' && v.kiosk_area === 'den' && v.kiosk_area_name === 'Den Room', v);
  check('P5b the result applies', same(s.sel, DEN), s.sel);
  return { vars: v, sel: s.sel };
});
await run('kioskScreensaver', async () => {
  await mount({ default_selection: 'loft' }, { wait: 1300, kiosk: { name: 'Panel Alpha' } });
  await tapRoom('den');
  await ev(`dispatchEvent(new Event('kiosksatellite:screensaverstart')), 1`);
  await sleep(1300);
  await ev(`dispatchEvent(new Event('kiosksatellite:screensaverstop')), 1`);
  await sleep(600);
  const s = await ev('view()');
  check('P5c the screensaver ending re-applies the default', same(s.sel, LOFT3) && s.covered.length === 1, s);
  return { sel: s.sel };
});

// ---------- P6 the editor rows (fresh page: the idle minimum is the shipped 5) ----------
await load(SRC);
await run('editorRows', async () => {
  const r = await ev(`editorRows(${JSON.stringify({ default_selection: ['den', 'light.uv_lamp'], default_selection_idle: 120 })})`);
  check('P6 both rows exist and show the config', r.field && r.idle && r.shown === 'den, light.uv_lamp' && String(r.shownIdle) === '120', r);
  check('P6 typing writes the template and the clamped idle, through config-changed', r.wrote.default_selection === '{{ kiosk_area }}' && r.wrote.default_selection_idle === 5, r.wrote);
  check('P6 empty deletes both keys', !r.cleared.hasSel && !r.cleared.hasIdle, r.cleared);
  return r;
});

check('console: 0 errors, 0 exceptions', consoleErrors.length === 0 && logErrors.length === 0, { consoleErrors, logErrors });
OUT.consoleErrors = consoleErrors; OUT.logErrors = logErrors;
OUT.defaultSelectionWarnings = consoleWarnings.filter((w) => /default_selection/.test(w));
for (const p of Object.values(OUT.probes)) if (p && p.base && p.base.markup) delete p.base.markup;
fs.writeFileSync(path.join(OUTDIR, 'default-selection-results.json'), JSON.stringify(OUT, null, 1));
for (const c of OUT.checks) console.log(`${c.ok ? '  ok ' : ' FAIL'} ${c.name}${c.ok ? '' : '\n       ' + JSON.stringify(c.detail).slice(0, 700)}`);
console.log(`\n${OUT.checks.length - failed} of ${OUT.checks.length} browser checks pass (${SRC} vs baseline ${BASE})`);
const removed = await cleanup();
console.log('chrome closed, server closed, profile removed:', removed);
process.exit(failed ? 1 : 0);
