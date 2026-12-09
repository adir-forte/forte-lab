// Injected into every page after load: records XHR / fetch / sendBeacon / form submits and
// console output into window.__lab. Idempotent. Runs as the body of an execute/sync script.
export const HOOK_JS = `
if (window.__lab) return true;
var lab = window.__lab = { req: [], console: [], events: [], since: Date.now() };
function desc(e) { try { return e && e.tagName ? (e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '')) : String(e); } catch (x) { return '?'; } }
['touchstart', 'touchend', 'pointerdown', 'click', 'submit', 'focusin', 'invalid'].forEach(function (k) { document.addEventListener(k, function (ev) { if (lab.events.length < 300) lab.events.push({ type: k, trusted: ev.isTrusted, target: desc(ev.target), t: Date.now() - lab.since }); }, true); });
try { var pv = sessionStorage.getItem('__lab_prev'); if (pv) { lab.prevPage = JSON.parse(pv); sessionStorage.removeItem('__lab_prev'); } } catch (e) {}
window.addEventListener('pagehide', function () { try { sessionStorage.setItem('__lab_prev', JSON.stringify({ url: location.href, events: lab.events, req: lab.req })); } catch (e) {} });
function rec(kind, method, url, extra) {
  try { lab.req.push(Object.assign({ via: kind, method: (method || 'GET').toUpperCase(), url: String(new URL(url, location.href)), t: Date.now() - lab.since }, extra || {})); } catch (e) {}
}
var XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.open = function (m, u) { this.__lab = { m: m, u: u }; return XO.apply(this, arguments); };
XMLHttpRequest.prototype.send = function (b) { if (this.__lab) rec('xhr', this.__lab.m, this.__lab.u, { bodyBytes: b ? String(b).length : 0 }); return XS.apply(this, arguments); };
if (window.fetch) { var F = window.fetch; window.fetch = function (i, o) { rec('fetch', (o && o.method) || (i && i.method), (i && i.url) || i); return F.apply(this, arguments); }; }
if (navigator.sendBeacon) { var B = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = function (u, d) { rec('beacon', 'POST', u); return B(u, d); }; }
var FS = HTMLFormElement.prototype.submit;
HTMLFormElement.prototype.submit = function () { rec('form.submit()', this.method, this.action || location.href); return FS.apply(this, arguments); };
document.addEventListener('submit', function (e) { var f = e.target; rec('submit-event', f.method, f.action || location.href, { prevented: null, form: f.id || f.name || f.className || null }); var r = lab.req[lab.req.length - 1]; setTimeout(function () { r.prevented = e.defaultPrevented; }, 0); }, true);
['log', 'info', 'warn', 'error'].forEach(function (k) { var o = console[k]; console[k] = function () { try { lab.console.push({ level: k, t: Date.now() - lab.since, text: Array.prototype.map.call(arguments, function (a) { try { return typeof a === 'string' ? a : JSON.stringify(a); } catch (e) { return String(a); } }).join(' ').slice(0, 1000) }); } catch (e) {} return o.apply(console, arguments); }; });
window.addEventListener('error', function (e) { lab.console.push({ level: 'pageerror', t: Date.now() - lab.since, text: String(e.message) + ' @ ' + (e.filename || '') + ':' + (e.lineno || '') }); });
window.addEventListener('unhandledrejection', function (e) { lab.console.push({ level: 'unhandledrejection', t: Date.now() - lab.since, text: String(e.reason) }); });
return true;
`;
