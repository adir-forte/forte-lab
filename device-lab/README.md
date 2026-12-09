# device-lab: iPhone Safari checks from any Claude session

Runs a page, or a scripted flow, in **Mobile Safari on an iOS Simulator** on a GitHub-hosted
macOS runner, and brings back screenshots, checks and logs. Started with one command from any
session that can call `gh api` on this repo. No keys, no Mac needed.

## What it is (and isn't)

- The browser is Apple's real **Mobile Safari for iOS** (the iOS Simulator runtime that ships
  with Xcode, e.g. iOS 26.5 / Safari 26.x), driven by Apple's own `safaridriver` (W3C WebDriver).
  Same WebKit engine, same Safari UI (address bar, toolbars, safe areas, `100vh`/`dvh`, fixed
  and sticky elements, the iOS keyboard suppressed), same user agent as a real iPhone.
- It is **not a physical iPhone**: it runs on a Mac's CPU/GPU (performance numbers mean nothing),
  no real cellular network, no Face ID / Apple Pay sheet / camera, and no real-finger multi-touch
  (one touch point only). For those, use a real-device cloud (BrowserStack / AWS Device Farm).
- Taps: `t.tap()` is WebDriver Element Click, which on iOS is delivered as a touch tap. `t.touch()`
  is an explicit single-finger touch at the element's center (use it for fixed/sticky bars).

## Use

```bash
node device-lab/cli/iphone-check.mjs --url https://example.com --device "iPhone 15" --device "iPhone SE"
node device-lab/cli/iphone-check.mjs --script device-lab/examples/gladiator-checkout.mjs --device "iPhone 15"
```

Options: `--ios 26.5` (runtime prefix, default newest), `--out DIR`, `--runner auto|macos-26|macos-26-intel`
(auto: Apple-silicon first, Intel after 180 s without a runner), `--queue-wait SEC`, `--timeout MIN`,
`--allow-trackers` (default: Meta/Google/TikTok/Hotjar/Clarity pixels are blocked in `/etc/hosts`
so tests don't pollute clients' ad data; server-side events such as Meta CAPI can still fire),
`--repo owner/name` (default `adir-forte/forte-lab`, or env `IPHONE_LAB_REPO`).

Output: `<out>/summary.json` and two screenshots per `t.screenshot()`:
`NAME.png` = the page as rendered in Safari's viewport (WebDriver), `NAME.device.png` = the whole
simulator screen including Safari's address bar and the status bar.

## Step scripts

An ES module, run on the runner (Node), with a `t` object:

```js
export default async function (t, { url }) {
  await t.goto('https://site.co.il/');          // navigate + wait for load + install capture hooks
  await t.screenshot('home');
  await t.tap('a.button');                       // touch tap (scrolls into view)
  await t.touch('.sticky-bar');                  // finger tap at the element's center, no scrolling
  await t.tapText('המשך');                       // tap the innermost visible element with this text
  await t.type('#billing_email', 'x@y.z');       // only on test/staging forms
  const info = await t.info('#el');              // rect, visible, inViewport, focused, position, aria-invalid
  const active = await t.active();               // document.activeElement
  const v = await t.eval(() => innerHeight);     // any JS in the page
  const reqs = await t.requestsMatching(/wc-ajax=checkout/); // XHR/fetch/beacon/submits + resource timing
  const logs = await t.console();                // console + page errors captured after load
  t.check('name', condition, details);           // recorded in summary.json, sets pass/fail
}
```

Also: `t.waitFor(sel)`, `t.waitUntil(fn)`, `t.exists`, `t.count`, `t.text`, `t.viewport()`,
`t.scrollTo(y|sel)`, `t.scrollBy`, `t.screenshotElement(sel, name)`, `t.screenshotPage(name)`,
`t.resetCapture()`, `t.touchAt(x, y)`, `t.url()`, `t.log(...)`, `t.device`.

Capture limits: requests and console are recorded from when the page finished loading (hooks are
injected then); earlier resource loads still appear via Resource Timing (URL only, no method).

## Cost and time

- This repo is public, so GitHub-hosted macOS runners cost nothing. In a private repo each run
  bills about $0.062/min (macOS standard runner), roughly $0.60-1.20 per run.
- A run takes about 6-15 min: runner start, first boot of a fresh simulator (1-5 min, slower on
  Intel), then the steps. Several devices boot in parallel.
- Public repo means the run, its inputs and the artifacts (kept 3 days) are visible to anyone.
  Test only public pages here; nothing behind a login, no personal data, no secrets.

## Safety rules for scripts

No orders, no payments, no real form submissions, no messages. Adding to cart is fine; press a
submit button only with an empty form (and check it is empty first, as the Gladiator example does).
