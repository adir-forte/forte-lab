import http from 'node:http';

// Minimal W3C WebDriver client for safaridriver (no dependencies).
// Only the endpoints the lab needs. Every call throws WdError with the driver's message.

export class WdError extends Error {
  constructor(status, data, where) {
    const v = data && data.value;
    super(`${where}: ${v && v.error ? `${v.error}: ${v.message}` : `HTTP ${status}`}`);
    this.status = status;
    this.wd = v;
  }
}

const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

export class Driver {
  constructor(base) {
    this.base = base.replace(/\/$/, '');
    this.sid = null;
    this.alerts = [];
  }

  // node:http instead of fetch: fetch (undici) aborts any response slower than 300 s, and creating
  // an Appium session can legitimately take longer than that.
  // A native/JS dialog blocks every command ("unexpected alert open"). Record its text, dismiss it
  // (Cancel: never confirms anything), and retry the command once. Dialogs land in this.alerts.
  async req(method, path, body, timeoutMs = 120000) {
    try {
      return await this.raw(method, path, body, timeoutMs);
    } catch (e) {
      if (!this.sid || !/unexpected alert open/i.test(e.message) || path.includes('/alert')) throw e;
      let text = null;
      try { text = await this.raw('GET', this.s('/alert/text'), undefined, 30000); } catch { /* unknown */ }
      try { await this.raw('POST', this.s('/alert/dismiss'), {}, 30000); } catch { /* ignore */ }
      this.alerts.push({ at: new Date().toISOString(), text, during: `${method} ${path.replace(/\/session\/[^/]+/, '')}` });
      return this.raw(method, path, body, timeoutMs);
    }
  }

  raw(method, path, body, timeoutMs = 120000) {
    const u = new URL(this.base + path);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, agent: false,
        headers: { 'content-type': 'application/json; charset=utf-8', ...(payload ? { 'content-length': payload.length } : {}) } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          clearTimeout(timer);
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try { data = text ? JSON.parse(text) : null; } catch { data = { value: { error: 'bad json', message: text.slice(0, 300) } }; }
          if (res.statusCode >= 400) reject(new WdError(res.statusCode, data, `${method} ${path}`));
          else resolve(data ? data.value : null);
        });
      });
      const timer = setTimeout(() => { r.destroy(new Error(`${method} ${path}: timed out after ${timeoutMs} ms`)); }, timeoutMs);
      r.on('error', (e) => { clearTimeout(timer); reject(e); });
      if (payload) r.write(payload);
      r.end();
    });
  }

  s(path) { return `/session/${this.sid}${path}`; }

  async status() { return this.req('GET', '/status', undefined, 10000); }

  async newSession(alwaysMatch, timeoutMs = 180000) {
    const v = await this.req('POST', '/session', { capabilities: { alwaysMatch } }, timeoutMs);
    this.sid = v.sessionId;
    return v.capabilities;
  }

  async quit() {
    if (!this.sid) return;
    try { await this.req('DELETE', this.s(''), undefined, 60000); } catch { /* ignore */ }
    this.sid = null;
  }

  setTimeouts(t) { return this.req('POST', this.s('/timeouts'), t); }
  navigate(url) { return this.req('POST', this.s('/url'), { url }, 180000); }
  getUrl() { return this.req('GET', this.s('/url')); }
  title() { return this.req('GET', this.s('/title')); }
  exec(script, args = []) { return this.req('POST', this.s('/execute/sync'), { script, args }); }
  execAsync(script, args = []) { return this.req('POST', this.s('/execute/async'), { script, args }); }
  screenshot() { return this.req('GET', this.s('/screenshot'), undefined, 180000); }

  async find(css) {
    const v = await this.req('POST', this.s('/element'), { using: 'css selector', value: css });
    return v[ELEMENT];
  }
  async findAll(css) {
    const v = await this.req('POST', this.s('/elements'), { using: 'css selector', value: css });
    return v.map((e) => e[ELEMENT]);
  }
  click(id) { return this.req('POST', this.s(`/element/${id}/click`), {}); }
  clear(id) { return this.req('POST', this.s(`/element/${id}/clear`), {}); }
  sendKeys(id, text) { return this.req('POST', this.s(`/element/${id}/value`), { text }); }
  elementScreenshot(id) { return this.req('GET', this.s(`/element/${id}/screenshot`), undefined, 180000); }
  contexts() { return this.req('GET', this.s('/contexts')); }
  setContext(name) { return this.req('POST', this.s('/context'), { name }); }
  async findNative(using, value) { const v = await this.req('POST', this.s('/element'), { using, value }); return v[ELEMENT]; }
  actions(actions) { return this.req('POST', this.s('/actions'), { actions }); }
  releaseActions() { return this.req('DELETE', this.s('/actions')); }
  elementRef(id) { return { [ELEMENT]: id }; }
}
