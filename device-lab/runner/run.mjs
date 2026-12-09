// iPhone lab runner: runs on a GitHub-hosted macOS runner.
// Boots one iOS Simulator per requested device, drives the REAL Mobile Safari of that
// simulator through Apple's safaridriver (W3C WebDriver), runs the step script, and
// writes screenshots + result JSON to OUT_DIR.
//
// Env: OUT_DIR, LAB_URL (optional), LAB_SCRIPT (path to steps .mjs, optional),
//      LAB_DEVICES ("iPhone 15,iPhone SE"), LAB_IOS (runtime version prefix, optional),
//      LAB_STEP_TIMEOUT_MS (optional, per whole device run, default 8 min)

import { execFileSync, execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Driver } from './wd.mjs';
import { HOOK_JS } from './hooks.mjs';

const OUT = path.resolve(process.env.OUT_DIR || 'out');
fs.mkdirSync(OUT, { recursive: true });
let PORT = 4723 + Math.floor(Math.random() * 200);
const execFileP = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}
function log(...a) { console.log(`[lab ${new Date().toISOString().slice(11, 19)}]`, ...a); }

// ---------- simulator selection ----------
function simInventory() {
  const j = JSON.parse(sh('xcrun', ['simctl', 'list', '-j', 'devicetypes', 'runtimes']));
  const runtimes = j.runtimes.filter((r) => r.isAvailable && /iOS/.test(r.name));
  return { devicetypes: j.devicetypes, runtimes };
}

function pickRuntime(inv, prefix) {
  const ok = inv.runtimes
    .filter((r) => !prefix || r.version.startsWith(prefix))
    .sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }));
  if (!ok.length) throw new Error(`no iOS runtime${prefix ? ` matching ${prefix}` : ''}; have: ${inv.runtimes.map((r) => r.version).join(', ')}`);
  return ok[ok.length - 1];
}

function pickDeviceType(inv, runtime, wanted) {
  const supported = new Set((runtime.supportedDeviceTypes || []).map((d) => d.identifier));
  const pool = inv.devicetypes.filter((d) => !supported.size || supported.has(d.identifier));
  const ALIAS = { 'iphone se': 'iPhone SE (3rd generation)', 'se': 'iPhone SE (3rd generation)' };
  const w = (ALIAS[wanted.trim().toLowerCase()] || wanted).trim().toLowerCase();
  const exact = pool.find((d) => d.name.toLowerCase() === w);
  if (exact) return exact;
  const starts = pool.filter((d) => d.name.toLowerCase().startsWith(w));
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  if (starts.length) return starts.sort(byName)[starts.length - 1];
  const has = pool.filter((d) => d.name.toLowerCase().includes(w));
  if (has.length) return has[has.length - 1];
  throw new Error(`device "${wanted}" not available on iOS ${runtime.version}. Available: ${pool.filter((d) => /iPhone|iPad/.test(d.name)).map((d) => d.name).join(' | ')}`);
}

// Prefer a simulator the runner image already has for this model + runtime (it may already be
// initialised); otherwise create one. Returns { udid, created }.
function createSim(name, type, runtime) {
  try {
    const all = JSON.parse(sh('xcrun', ['simctl', 'list', '-j', 'devices'])).devices[runtime.identifier] || [];
    const have = all.find((d) => d.isAvailable && d.deviceTypeIdentifier === type.identifier);
    if (have) { log('using existing simulator', name, have.udid, have.state); return { udid: have.udid, created: false }; }
  } catch (e) { log('simctl list failed (ignored)', e.message.split('\n')[0]); }
  const udid = sh('xcrun', ['simctl', 'create', `lab ${name}`, type.identifier, runtime.identifier]).trim();
  log('created', name, udid);
  return { udid, created: true };
}

// Boot (first boot of a fresh simulator can take 1-5 min) and warm up Mobile Safari once,
// so the WebDriver session does not time out on Safari's first launch.
async function bootSim(udid) {
  const t0 = Date.now();
  await execFileP('xcrun', ['simctl', 'bootstatus', udid, '-b'], { timeout: 900000, maxBuffer: 16 * 1024 * 1024 });
  try {
    sh('xcrun', ['simctl', 'status_bar', udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--cellularBars', '4', '--wifiBars', '3']);
  } catch { log('status_bar override failed (ignored)'); }
  for (let i = 1; i <= 4; i += 1) {
    try {
      await execFileP('xcrun', ['simctl', 'launch', udid, 'com.apple.mobilesafari'], { timeout: 120000 });
      await sleep(8000);
      break;
    } catch (e) {
      log(`safari warm-up attempt ${i} failed`, (e.stderr || e.message).toString().split('\n').filter(Boolean).slice(-1)[0]);
      await sleep(15000);
    }
  }
  log('booted', udid, `${Math.round((Date.now() - t0) / 1000)}s`);
  return udid;
}

const simShotBroken = new Set();
// On Intel runners `simctl io screenshot` hangs and then stalls WebDriver screenshots too: off there.
const INTEL = (() => { try { return sh('uname', ['-m']).trim() === 'x86_64'; } catch { return false; } })();
function simShot(udid, file) {
  if (INTEL || simShotBroken.has(udid)) return false;
  try {
    sh('xcrun', ['simctl', 'io', udid, 'screenshot', '--type=png', file], { timeout: 30000 });
    return true;
  } catch (e) {
    simShotBroken.add(udid);
    try { sh('pkill', ['-9', '-f', 'simctl io']); } catch { /* none */ }
    log('simctl screenshot failed; device-frame shots off for this device:', e.message.split('\n')[0]);
    return false;
  }
}

// Safari shows one-time tip bubbles ("View Bookmarks, Share Menu...") on a fresh simulator. They
// swallow the first tap and cover the page. With Appium we can close them from the native UI.
async function dismissSafariTips(drv, logs) {
  if (ENGINE !== 'appium') return;
  let web = null;
  try {
    const ctxs = await drv.contexts();
    web = ctxs.find((c) => c !== 'NATIVE_APP') || null;
    await drv.setContext('NATIVE_APP');
    for (const q of ["type == 'XCUIElementTypeButton' AND (name == 'Close' OR label == 'Close' OR name == 'close')", "type == 'XCUIElementTypeButton' AND label CONTAINS[c] 'dismiss'"]) {
      try {
        const id = await drv.findNative('-ios predicate string', q);
        await drv.click(id);
        logs.push(`closed a Safari tip bubble (${q.split(' AND ')[1] || q})`);
        await sleep(800);
      } catch { /* none */ }
    }
  } catch (e) {
    logs.push(`Safari tip check skipped: ${e.message.split('\n')[0]}`);
  } finally {
    if (web) { try { await drv.setContext(web); } catch (e) { logs.push(`could not return to web context: ${e.message}`); } }
  }
}

// ---------- the test API given to step scripts ----------
function makeApi(drv, ctx) {
  const shots = ctx.shots;
  const checks = ctx.checks;
  const logs = ctx.logs;
  let n = 0;

  const inject = async () => {
    try { await drv.exec(HOOK_JS); } catch (e) { logs.push(`hook inject failed: ${e.message}`); }
  };
  const ensure = async () => {
    try {
      const has = await drv.exec('return !!window.__lab');
      if (!has) await inject();
    } catch { /* page navigating */ }
  };
  const waitReady = async (timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try {
        const rs = await drv.exec('return document.readyState');
        if (rs === 'complete') return true;
      } catch { /* navigating */ }
      await sleep(300);
    }
    return false;
  };

  const t = {
    device: ctx.device,
    _driver: drv, // raw W3C client (wd.mjs) for experiments
    sleep,
    wait: sleep,
    log: (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); logs.push(s); log('  ·', s); },

    async goto(url, { waitMs = 1500 } = {}) {
      await drv.navigate(url);
      await waitReady();
      await sleep(waitMs);
      if (!ctx.tipsDone) { ctx.tipsDone = true; await dismissSafariTips(drv, logs); }
      await inject();
      return drv.getUrl();
    },
    url: () => drv.getUrl(),
    title: () => drv.title(),

    // Run JS in the page. fn may be a function (stringified) or a string body (use `return`).
    async eval(fn, ...args) {
      await ensure();
      const body = typeof fn === 'function' ? `return (${fn.toString()}).apply(null, arguments)` : fn;
      return drv.exec(body, args);
    },

    async exists(sel) { return t.eval((s) => !!document.querySelector(s), sel); },
    async count(sel) { return t.eval((s) => document.querySelectorAll(s).length, sel); },
    async text(sel) { return t.eval((s) => { const e = document.querySelector(s); return e ? e.innerText.trim() : null; }, sel); },

    // Geometry, visibility, focus, classes, computed style of one element.
    async info(sel) {
      return t.eval((s) => {
        const e = typeof s === 'string' ? document.querySelector(s) : s;
        if (!e) return null;
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        return {
          tag: e.tagName.toLowerCase(), id: e.id || null, name: e.getAttribute('name'), classes: e.className && e.className.baseVal === undefined ? String(e.className) : null,
          text: (e.innerText || e.value || '').trim().slice(0, 200),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          inViewport: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
          position: cs.position, zIndex: cs.zIndex,
          focused: document.activeElement === e,
          ariaInvalid: e.getAttribute('aria-invalid'),
        };
      }, sel);
    },

    async active() {
      return t.eval(() => { const e = document.activeElement; return e ? { tag: e.tagName.toLowerCase(), id: e.id || null, name: e.getAttribute('name') } : null; });
    },

    viewport: () => t.eval(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, scrollY: Math.round(scrollY), docH: document.documentElement.scrollHeight, ua: navigator.userAgent })),

    async waitFor(sel, { timeout = 15000, visible = false } = {}) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const ok = await t.eval((s, v) => {
          const e = document.querySelector(s);
          if (!e) return false;
          if (!v) return true;
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
        }, sel, visible).catch(() => false);
        if (ok) return true;
        await sleep(300);
      }
      throw new Error(`waitFor timeout: ${sel}`);
    },

    async waitUntil(fn, { timeout = 15000, interval = 300 } = {}) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        try { if (await fn()) return true; } catch { /* retry */ }
        await sleep(interval);
      }
      return false;
    },

    // Tap = WebDriver Element Click. On iOS safaridriver this is a real touch tap at the
    // element's center (WebKit's touch pipeline), after scrolling it into view.
    // Tap = WebDriver Element Click, which iOS safaridriver delivers as a real touch sequence
    // (pointerdown/touchstart ... touchend/click), scrolling the element into view only if needed.
    // The command returns after touchstart; touchend/click arrive later (seconds on Intel runners).
    // So tap() waits until the page has actually received the click (or navigated) before returning.
    async tap(sel, { settleMs = 15000 } = {}) {
      await ensure();
      const mark = await drv.exec('return window.__lab ? window.__lab.events.length : 0');
      const id = await drv.find(sel);
      try {
        await drv.click(id);
      } catch (e) {
        if (!/intercept|not interactable|obscured/i.test(e.message)) throw e;
        logs.push(`tap(${sel}): ${e.message.split(':').slice(-1)[0].trim()} → finger tap at its center instead`);
        await t.scrollTo(sel);
        // W3C touch action anchored on the element (viewport-coordinate actions deliver nothing on iOS)
        await drv.actions([{ type: 'pointer', id: 'finger1', parameters: { pointerType: 'touch' }, actions: [
          { type: 'pointerMove', duration: 0, origin: drv.elementRef(await drv.find(sel)), x: 0, y: 0 },
          { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 },
        ] }]);
      }
      const end = Date.now() + settleMs;
      let state = 'timeout';
      while (Date.now() < end) {
        try {
          state = await drv.exec('if (!window.__lab) return "navigated"; return window.__lab.events.slice(arguments[0]).some(function (e) { return e.type === "click"; }) ? "clicked" : "waiting";', [mark]);
        } catch { state = 'navigating'; }
        if (state !== 'waiting') break;
        await sleep(250);
      }
      if (state === 'waiting' || state === 'timeout') logs.push(`tap(${sel}): no click event reached the page within ${settleMs} ms`);
      await sleep(300);
      return state;
    },

    // Tap an element where it is now, without scrolling (sticky/fixed bars). Uses the same real tap
    // as tap(); falls back to a W3C touch action only if the element is not in the viewport.
    async touch(sel) {
      const r = await t.eval((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), inView: b.bottom > 0 && b.top < innerHeight }; }, sel);
      if (!r) throw new Error(`touch: not found ${sel}`);
      if (r.inView) return t.tap(sel);
      return t.touchAt(r.x, r.y);
    },
    // Experimental: W3C touch at viewport coordinates. In the Dec 2026 calibration this delivered no
    // events at all (both engines); element-anchored touches and Element Click do. Prefer tap()/touch().
    async touchAt(x, y) {
      await drv.actions([{ type: 'pointer', id: 'finger1', parameters: { pointerType: 'touch' }, actions: [
        { type: 'pointerMove', duration: 0, origin: 'viewport', x, y },
        { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 60 }, { type: 'pointerUp', button: 0 },
      ] }]);
      try { await drv.releaseActions(); } catch { /* ignore */ }
      await sleep(400);
    },

    // Tap the first visible element (matching css, default clickable things) whose text includes `text`.
    async tapText(text, { selector = 'a,button,input[type=submit],[role=button],label,span,div' } = {}) {
      const mark = await t.eval((txt, s) => {
        const els = [...document.querySelectorAll(s)].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && ((e.innerText || e.value || '').replace(/\s+/g, ' ').includes(txt));
        });
        // innermost match
        const e = els.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
        if (!e) return null;
        e.setAttribute('data-lab-tap', '1');
        return true;
      }, text, selector);
      if (!mark) throw new Error(`tapText: no element with text "${text}"`);
      await t.tap('[data-lab-tap="1"]');
      await t.eval(() => document.querySelectorAll('[data-lab-tap]').forEach((e) => e.removeAttribute('data-lab-tap'))).catch(() => {});
    },

    async type(sel, text, { clear = true } = {}) {
      const id = await drv.find(sel);
      if (clear) { try { await drv.clear(id); } catch { /* ignore */ } }
      await drv.sendKeys(id, text);
    },

    async scrollTo(yOrSel) {
      if (typeof yOrSel === 'number') await t.eval((y) => window.scrollTo(0, y), yOrSel);
      else await t.eval((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ block: 'center' }); }, yOrSel);
      await sleep(500);
    },
    async scrollBy(dy) { await t.eval((d) => window.scrollBy(0, d), dy); await sleep(500); },

    // Two screenshots: <name>.png = what the page renders in the Safari viewport (WebDriver),
    // <name>.device.png = the whole simulator screen incl. Safari's address bar and status bar.
    async screenshot(name) {
      n += 1;
      const base = `${ctx.prefix}-${String(n).padStart(2, '0')}-${slug(name)}`;
      const vp = path.join(OUT, `${base}.png`);
      try {
        const b64 = await drv.screenshot();
        fs.writeFileSync(vp, Buffer.from(b64, 'base64'));
        shots.push(path.basename(vp));
      } catch (e) { logs.push(`webdriver screenshot failed: ${e.message}`); }
      const dev = path.join(OUT, `${base}.device.png`);
      if (simShot(ctx.udid, dev)) shots.push(path.basename(dev));
      return base;
    },
    async screenshotElement(sel, name) {
      n += 1;
      const f = path.join(OUT, `${ctx.prefix}-${String(n).padStart(2, '0')}-${slug(name)}.el.png`);
      const id = await drv.find(sel);
      fs.writeFileSync(f, Buffer.from(await drv.elementScreenshot(id), 'base64'));
      shots.push(path.basename(f));
    },
    // Scroll through the page and capture each screen (no stitching).
    async screenshotPage(name, { max = 8 } = {}) {
      const vp = await t.viewport();
      const step = Math.max(200, vp.h - 80);
      for (let i = 0, y = 0; i < max && y < vp.docH; i += 1, y += step) {
        await t.scrollTo(y);
        await t.screenshot(`${name}-${i + 1}`);
      }
      await t.scrollTo(0);
    },

    // Network seen by the page: XHR/fetch/beacon/form submits hooked after load (with method),
    // plus every resource the browser fetched since navigation (Resource Timing).
    async requests() {
      await ensure();
      return t.eval(() => {
        const hooked = (window.__lab && window.__lab.req) || [];
        const timing = performance.getEntriesByType('resource').map((r) => ({ url: r.name, type: r.initiatorType, via: 'timing' }));
        return { hooked, timing };
      });
    },
    async requestsMatching(re) {
      const { hooked, timing } = await t.requests();
      const rx = re instanceof RegExp ? re : new RegExp(re);
      return [...hooked, ...timing].filter((r) => rx.test(r.url));
    },
    async console() { await ensure(); return t.eval(() => (window.__lab && window.__lab.console) || []); },
    // Input events the page received since load: touchstart/touchend/pointerdown/click/submit/focusin/invalid,
    // with isTrusted and target. Use it to prove a tap really reached the element.
    async events() { await ensure(); return t.eval(() => (window.__lab && window.__lab.events) || []); },
    // What the PREVIOUS page recorded just before it navigated away (events + requests), e.g. after a
    // tap that submitted a form and reloaded the page. Read it right after the new page loads.
    async previousPage() { await ensure(); return t.eval(() => (window.__lab && window.__lab.prevPage) || null); },
    async resetCapture() { await ensure(); await t.eval(() => { if (window.__lab) { window.__lab.req.length = 0; window.__lab.console.length = 0; window.__lab.events.length = 0; } performance.clearResourceTimings(); }); },

    check(name, pass, details) {
      checks.push({ name, pass: !!pass, details: details === undefined ? null : details });
      log(`  ${pass ? 'PASS' : 'FAIL'} ${name}`, details === undefined ? '' : JSON.stringify(details).slice(0, 300));
      return !!pass;
    },
  };
  return t;
}

// ---------- main ----------
let driverProc = null;
async function restartDriver() {
  try { driverProc && driverProc.kill('SIGKILL'); } catch { /* ignore */ }
  await sleep(2000);
  PORT += 1;
  driverProc = await startDriver();
  log('safaridriver restarted');
}

const ENGINE = (process.env.LAB_ENGINE || 'appium').toLowerCase() === 'safaridriver' ? 'safaridriver' : 'appium';
function findWda() {
  const dir = process.env.LAB_WDA_DIR;
  if (!dir || !fs.existsSync(dir)) return null;
  const walk = (d, depth) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (f === 'WebDriverAgentRunner-Runner.app') return p;
      if (depth < 3 && fs.statSync(p).isDirectory() && !f.endsWith('.app')) { const r = walk(p, depth + 1); if (r) return r; }
    }
    return null;
  };
  return walk(dir, 0);
}
function sessionCaps(udid, runtime) {
  if (ENGINE === 'safaridriver') return { platformName: 'iOS', browserName: 'Safari', 'safari:useSimulator': true, 'safari:deviceUDID': udid };
  const wda = findWda();
  return {
    platformName: 'iOS', browserName: 'Safari',
    'appium:automationName': 'XCUITest', 'appium:udid': udid, 'appium:platformVersion': runtime.version.split('.').slice(0, 2).join('.'),
    'appium:nativeWebTap': true, 'appium:newCommandTimeout': 900, 'appium:webviewConnectTimeout': 180000, 'appium:webviewConnectRetries': 20, 'appium:safariInitialUrl': 'about:blank',
    'appium:wdaLaunchTimeout': 600000, 'appium:wdaConnectionTimeout': 600000, 'appium:simulatorStartupTimeout': 600000,
    ...(wda ? { 'appium:usePreinstalledWDA': true, 'appium:prebuiltWDAPath': wda } : {}),
  };
}

async function startDriver() {
  const logFile = path.join(OUT, `${ENGINE}.log`);
  const p = ENGINE === 'safaridriver'
    ? spawn('safaridriver', ['-p', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('appium', ['--port', String(PORT), '--log-level', 'info', '--log-no-colors'], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => fs.appendFileSync(logFile, d));
  p.stderr.on('data', (d) => fs.appendFileSync(logFile, d));
  const drv = new Driver(`http://127.0.0.1:${PORT}`);
  for (let i = 0; i < 240; i += 1) {
    try { await drv.status(); return p; } catch { await sleep(500); }
  }
  throw new Error('safaridriver did not start');
}

async function defaultSteps(t, url) {
  await t.goto(url);
  t.log('viewport', await t.viewport());
  await t.screenshot('top');
  await t.screenshotPage('page', { max: 4 });
}

async function runDevice(sim, runtime, steps, url) {
  const { wanted, type } = sim;
  const prefix = slug(type.name);
  const ctx = { device: { requested: wanted, name: type.name, ios: runtime.version }, prefix, shots: [], checks: [], logs: [] };
  const started = Date.now();
  let udid = null;
  let error = null;
  const drv = new Driver(`http://127.0.0.1:${PORT}`);
  try {
    const made = createSim(type.name, type, runtime);
    udid = made.udid;
    ctx.udid = udid;
    ctx.created = made.created;
    await bootSim(udid);
    log('session on', type.name, `iOS ${runtime.version}`);
    let caps;
    for (let attempt = 1; ; attempt += 1) {
      try {
        caps = await drv.newSession(sessionCaps(udid, runtime), ENGINE === 'appium' ? 900000 : 180000);
        break;
      } catch (e) {
        log(`newSession attempt ${attempt} failed: ${e.message}`);
        if (attempt >= 3) throw e;
        // retry as is while safaridriver answers; restart it (on a new port) only if it died
        let alive = true;
        try { await drv.status(); } catch { alive = false; }
        if (!alive) { await restartDriver(); drv.base = `http://127.0.0.1:${PORT}`; }
        await sleep(10000);
      }
    }
    ctx.device.caps = caps;
    await drv.setTimeouts({ script: 30000, pageLoad: 120000, implicit: 0 });
    const t = makeApi(drv, ctx);
    const limit = Number(process.env.LAB_STEP_TIMEOUT_MS || 15 * 60 * 1000);
    await Promise.race([
      steps ? steps(t, { url }) : defaultSteps(t, url),
      sleep(limit).then(() => { throw new Error(`steps exceeded ${limit} ms`); }),
    ]);
  } catch (e) {
    error = e.stack || e.message;
    log('ERROR', e.message);
    if (udid) {
      const f = path.join(OUT, `${prefix}-zz-error.device.png`);
      if (simShot(udid, f)) ctx.shots.push(path.basename(f));
    }
  } finally {
    await drv.quit();
    if (udid) {
      try { sh('xcrun', ['simctl', 'shutdown', udid]); } catch { /* ignore */ }
      if (ctx.created) { try { sh('xcrun', ['simctl', 'delete', udid]); } catch { /* ignore */ } }
    }
  }
  for (const a of drv.alerts) ctx.logs.push(`dialog dismissed: ${JSON.stringify(a)}`);
  const failed = ctx.checks.filter((c) => !c.pass).length;
  return {
    device: ctx.device, ok: !error && failed === 0, error, seconds: Math.round((Date.now() - started) / 1000),
    checks: ctx.checks, screenshots: ctx.shots, logs: ctx.logs,
  };
}

async function main() {
  const url = process.env.LAB_URL || '';
  const devices = (process.env.LAB_DEVICES || 'iPhone 15').split(',').map((s) => s.trim()).filter(Boolean);
  let steps = null;
  if (process.env.LAB_SCRIPT && fs.existsSync(process.env.LAB_SCRIPT) && fs.statSync(process.env.LAB_SCRIPT).size > 0) {
    steps = (await import(pathToFileURL(path.resolve(process.env.LAB_SCRIPT)).href)).default;
    if (typeof steps !== 'function') throw new Error('step script must `export default async function (t, { url }) {...}`');
  } else if (!url) {
    throw new Error('need LAB_URL or LAB_SCRIPT');
  }
  const env = {
    macos: sh('sw_vers', ['-productVersion']).trim(),
    xcode: sh('xcodebuild', ['-version']).trim().split('\n').join(' '),
    safaridriver: (() => { try { return sh('safaridriver', ['--version']).trim(); } catch { return null; } })(),
  };
  const inv = simInventory();
  env.runtimes = inv.runtimes.map((r) => r.version);
  const runtime = pickRuntime(inv, process.env.LAB_IOS || '');
  env.runtime = runtime.version;
  env.engine = ENGINE;
  env.wda = ENGINE === 'appium' ? (findWda() ? 'prebuilt' : 'build on first session') : null;
  log('env', JSON.stringify(env));
  driverProc = await startDriver();
  const results = [];
  try {
    // one simulator at a time: two booted simulators starve a 4-core runner (simctl times out)
    const sims = devices.map((wanted) => {
      const type = pickDeviceType(inv, runtime, wanted);
      return { wanted, type };
    });
    for (const sim of sims) results.push(await runDevice(sim, runtime, steps, url));
  } finally {
    try { driverProc.kill(); } catch { /* ignore */ }
  }
  const summary = { ok: results.every((r) => r.ok), url, env, results };
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  log('summary ok =', summary.ok);
  // a device that could not run at all (boot/session/timeout) fails the job, so the CLI's runner race
  // waits for the other pool; failed checks alone do not.
  if (results.some((r) => r.error)) process.exitCode = 3;
  for (const r of results) log(r.device.name, r.ok ? 'OK' : 'FAILED', `${r.checks.filter((c) => c.pass).length}/${r.checks.length} checks`, r.error ? r.error.split('\n')[0] : '');
}

main().then(() => process.exit(process.exitCode || 0)).catch((e) => {
  console.error(e);
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ ok: false, error: e.stack || e.message }, null, 2));
  process.exit(1);
});
