---
name: iphone-safari-check
description: Test any public web page in iPhone Safari (Mobile Safari on an iOS 26 Simulator, on GitHub's macOS runners) from a cloud Claude session - screenshots, real taps, typing, DOM/console/network checks. Use whenever a site, landing page, checkout, sticky bar, popup or form must be verified "on iPhone", after any mobile fix, and before telling Adir something works on mobile.
---

# iPhone Safari check (device-lab)

Lives in the public repo `adir-forte/forte-lab`, folder `device-lab/` (README there has the full API).
One command dispatches a GitHub Actions run on macOS, boots an iOS Simulator, drives its real Mobile
Safari, and brings back PASS/FAIL checks, logs and screenshots. No keys, no Mac, no cost.

## Say it precisely

- It is Apple's real Mobile Safari (iOS 26.5 Simulator runtime, Xcode 26.6): real WebKit, real Safari
  UI, real iPhone viewport and user agent (iPhone 15: 393x659-695 CSS px, DPR 3; iPhone SE 3rd gen: 375 px,
  DPR 2). Taps are real iOS touches delivered through Appium's WebDriverAgent (trusted
  touchstart/touchend/click), so focus, sticky bars, `click` handlers and form submits behave as on a phone.
- It is NOT a physical iPhone: no real CPU/GPU speed, no cellular network, no Apple Pay/Face ID/camera,
  one finger only. Report it as "iPhone Safari (iOS Simulator)", never "on a real iPhone".

## Set up in a session (once)

1. Load `mcp__claude-code-remote__add_repo` (ToolSearch if deferred) and attach owner `adir-forte`,
   repo `forte-lab`, access `push`. Then:
   `git clone --depth 1 https://github.com/adir-forte/forte-lab /home/claude/forte-lab`
2. That's all: only `gh api` REST is used (dispatch, poll, read git blobs). No secrets anywhere.

## Run

```bash
cd /home/claude/forte-lab
node device-lab/cli/iphone-check.mjs --url https://site.co.il/page/ --device "iPhone 15" --device "iPhone SE" --out <scratchpad>/iphone-lab/<name>
node device-lab/cli/iphone-check.mjs --script my-steps.mjs --device "iPhone 15" --out <scratchpad>/iphone-lab/<name>
```

- Always run with `run_in_background: true`. Tell Adir up front: about 15-35 minutes (waiting for a free
  GitHub Mac, ~3-8 min simulator boot, ~4 min Appium/WebDriverAgent start, then the steps).
- `--device` any simulator name ("iPhone 17 Pro Max", "iPhone 16e", "iPhone SE" = 3rd gen, iPads). Each
  device is its own parallel job. A wrong name fails and lists the valid names.
- Prints PASS/FAIL lines and the absolute path of every screenshot; `summary.json` has everything. Look at
  the PNGs with the Read tool before reporting. Exit code 0 = all checks passed.
- `NAME.png` = Safari's viewport as rendered (via WebDriver). `NAME.device.png` (Apple-silicon runs only)
  = the whole phone screen with Safari's bars; `simctl` screenshots often time out on these runners.

## Step scripts

`export default async function (t, { url }) { ... }` (ES module, runs on the runner). Main calls:
`t.goto(url)`, `t.screenshot(name)`, `t.screenshotPage(name)`, `t.tap(sel)` (real tap, scrolls into view,
waits until the page received the `click`), `t.touch(sel)` (same, without scrolling: sticky/fixed bars),
`t.tapText('טקסט')`, `t.type(sel, text)`, `t.info(sel)` (rect, visible, inViewport, focused, aria-invalid),
`t.active()`, `t.eval(fn, ...args)`, `t.waitFor(sel)`, `t.waitUntil(fn)`, `t.requestsMatching(/re/)`
(XHR/fetch/beacon/submits + resource timing), `t.events()` (touch/click/submit/focusin with isTrusted),
`t.previousPage()` (what a page recorded before it navigated away), `t.console()`, `t.resetCapture()`,
`t.check(name, bool, details)`, `t.log(...)`.
Examples: `device-lab/examples/gladiator-checkout.mjs` (add to cart, sticky bar focus, empty-form guard),
`bait-basharon-project.mjs` (screenshots + horizontal overflow), `calibrate-taps.mjs` (harness self-test).

## Rules

- Never place an order, pay, submit a filled form, or send a message. Add-to-cart is fine. Press a
  submit/pay button only with an empty form, after checking in the script that it is empty.
- Public repo: runs, inputs and results are visible to anyone. Public pages only; nothing behind a login,
  no personal data, no secrets in scripts or URLs.
- Meta/Google/TikTok/Hotjar/Clarity/LinkedIn/Bing pixels are blocked (/etc/hosts) so tests don't pollute
  clients' ad data. Server-side events (e.g. Meta CAPI on add-to-cart) can still fire. `--allow-trackers`
  only when the test is about tracking.
- If a tap result looks odd, check the `events` in the details: a real tap shows
  `pointerdown, touchstart, touchend, click`. No `click` = the harness, not the site.

## Known limits

- GitHub's Apple-silicon macOS pool is often out of capacity (jobs wait, or GitHub cancels them after
  ~15 min); Intel (`macos-26-intel`) is available but 3-5x slower. Default is one Intel run.
  `--runner auto` races both pools (faster when Apple silicon is free) but a starved Apple-silicon run
  can end "failed" and email Adir, so don't use it routinely.
- The workflow is green whenever the lab ran: failed checks, a page that won't load or a device that
  won't boot are results in `summary.json` and the run's job summary, not a failed run (a failed run
  emails Adir). Only "no summary at all" turns a run red. Iterate one run at a time.
- `--engine safaridriver` (Apple's driver) renders and runs JS fine, but on these CI simulators its taps
  never produce a `click` (measured Dec 2026), so it is only for screenshots/JS checks.
- Native dialogs or JS alerts that block the page are dismissed (Cancel) and logged as "dialog dismissed".
- Results come back through a temporary branch `lab-results/<id>--d<n>` (this sandbox cannot reach
  GitHub's artifact storage); the CLI dispatches `lab-cleanup` to delete it; leftovers go within 6 h.
- Script max ~45 KB; per-device step limit 25 min, job limit 60 min. On Intel, 3x devices (iPhone 15) are very slow under Appium; prefer "iPhone SE" or short scripts when only Intel is free.

## Cost

Free while `forte-lab` is public (GitHub-hosted standard runners are free for public repos). In a private
repo it would bill $0.062 per macOS minute: roughly $1-2 per device per run.
