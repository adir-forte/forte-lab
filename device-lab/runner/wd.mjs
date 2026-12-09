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
  }

  async req(method, path, body, timeoutMs = 120000) {
    const url = this.base + path;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { value: { error: 'bad json', message: text.slice(0, 300) } }; }
    if (!res.ok) throw new WdError(res.status, data, `${method} ${path}`);
    return data ? data.value : null;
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
  actions(actions) { return this.req('POST', this.s('/actions'), { actions }); }
  releaseActions() { return this.req('DELETE', this.s('/actions')); }
  elementRef(id) { return { [ELEMENT]: id }; }
}
