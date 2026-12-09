---
name: iphone-safari-check
description: Test any web page in real iPhone Safari (Mobile Safari on an iOS Simulator, iOS 26) from a cloud Claude session, with screenshots, taps, typing, DOM/console/network checks. Use whenever a site, landing page, checkout, sticky bar, popup or form must be verified "on iPhone", after any mobile fix, or before telling Adir something works on mobile.
---

# iPhone Safari check (device-lab)

Runs on GitHub-hosted macOS runners from the repo `adir-forte/forte-lab` (folder `device-lab/`).
Apple's `safaridriver` drives the real Mobile Safari of an iOS Simulator. No keys, no Mac, no cost
(public repo). One command dispatches, waits, downloads and prints results.

## What it is, said precisely

- Real Mobile Safari for iOS (iOS 26.x Simulator runtime from Xcode 26), real WebKit, real Safari UI,
  real iPhone user agent and viewport (iPhone 15: 393 px wide, DPR 3). Good for layout, sticky/fixed
  bars, safe areas, `vh/dvh`, focus/scroll behaviour, JS errors, what requests a tap sends.
- Not a physical iPhone: CPU/GPU are the Mac's (no performance conclusions), no Apple Pay sheet,
  Face ID, camera, real cellular network, or multi-finger gestures. Say "iPhone Safari (iOS Simulator)"
  when reporting, never "on a real iPhone".

## Set up in a new session (once)

1. Attach the repo with push access: `add_repo` owner `adir-forte`, repo `forte-lab`, access `push`
   (load `mcp__claude-code-remote__add_repo` with ToolSearch if deferred), then clone:
   `git clone --depth 1 https://github.com/adir-forte/forte-lab /home/claude/forte-lab`
2. Nothing else. `gh api` (REST) is the only transport; no secrets are involved.

## Run

```bash
cd /home/claude/forte-lab
# screenshots only
node device-lab/cli/iphone-check.mjs --url https://site.co.il/page/ --device "iPhone 15" --device "iPhone SE" --out <scratchpad>/iphone-lab/<name>
# scripted flow
node device-lab/cli/iphone-check.mjs --script my-steps.mjs --device "iPhone 15" --out <scratchpad>/iphone-lab/<name>
```

- Run it with `run_in_background: true` and tell Adir up front it takes about 6-25 minutes
  (6-8 min when GitHub has an Apple-silicon Mac free, up to ~25 min on the Intel fallback).
- Devices: any simulator name (`"iPhone 17 Pro Max"`, `"iPhone 15"`, `"iPhone 16e"`, `"iPhone SE"` =
  SE 3rd gen, iPads too). A wrong name fails with the list of valid names.
- Output: prints PASS/FAIL per check and the absolute path of every screenshot. `NAME.png` = Safari's
  viewport (what the page renders), `NAME.device.png` = the whole iPhone screen with Safari's bars
  (Apple-silicon runs only; on Intel `simctl` screenshots hang, so only `NAME.png`). A device shot may
  show Safari's one-time "View Bookmarks, Share Menu..." tip bubble; it is Safari UI, not the site.
  Look at the PNGs with the Read tool before reporting. `summary.json` has everything.
- Exit code 0 = all checks passed.

## Step scripts

`export default async function (t, { url }) { ... }` — runs on the runner. API:
`t.goto(url)`, `t.screenshot(name)`, `t.screenshotPage(name)`, `t.screenshotElement(sel, name)`,
`t.tap(sel)` (touch tap, scrolls into view; falls back to a finger tap if covered), `t.touch(sel)`
(finger tap at the element's current center — use for sticky/fixed bars), `t.tapText(text)`,
`t.type(sel, text)`, `t.scrollTo(y|sel)`, `t.eval(fn, ...args)`, `t.info(sel)` (rect, visible,
inViewport, focused, position, aria-invalid), `t.active()`, `t.viewport()`, `t.waitFor(sel)`,
`t.waitUntil(fn)`, `t.exists/count/text`, `t.requests()` / `t.requestsMatching(/re/)` (XHR, fetch,
beacon, submits after load + Resource Timing), `t.console()`, `t.resetCapture()`,
`t.check(name, bool, details)`, `t.log(...)`.
Examples: `device-lab/examples/gladiator-checkout.mjs` (cart, sticky bar focus, empty-form guard),
`device-lab/examples/bait-basharon-project.mjs` (screenshots + horizontal-overflow check).

## Rules

- Never place an order, pay, submit a real form, or send a message. Add-to-cart is fine. Press a
  submit button only with an empty form, and check it is empty in the script first.
- The repo is public: runs, inputs and results are visible. Only public pages; nothing behind a login,
  no personal data, no secrets in scripts or URLs.
- Ad/analytics pixels (Meta, Google, TikTok, Hotjar, Clarity...) are blocked by default so tests don't
  pollute clients' ad data. Server-side events (e.g. Meta CAPI on add-to-cart) can still fire.
  `--allow-trackers` only when the test is about tracking.

## Limits and known behaviour

- Apple-silicon runners (`macos-26`) are often out of capacity, Intel ones (`macos-26-intel`) are free
  but 3-5x slower. `--runner auto` (default) dispatches on both and keeps the first run that finishes
  without an infrastructure error, cancelling the other. Each device is its own parallel job.
- Boot of a fresh iOS 26 simulator: ~3 min Apple silicon, 4-8 min Intel. Every WebDriver call is
  slow on Intel (navigation ~20-30 s). Keep scripts short; per-device step limit is 15 min.
- Results travel through a temporary branch `lab-results/<id>` (this sandbox cannot reach GitHub's
  artifact storage); the CLI downloads it via `gh api .../git/blobs` and dispatches `lab-cleanup` to
  delete it (the sandbox itself may not delete refs). Branches older than 2 h are also cleaned every 6 h.
- Console/requests are captured from page load on; earlier requests appear only by URL (Resource Timing).
- Script max ~45 KB (it travels as a workflow input).
- If a run fails, the CLI saves and prints the job log. `newSession ... RWIApplication` timeouts are
  retried 3x; if they persist, rerun.

## Cost

Free while the repo is public (GitHub-hosted standard runners are free for public repos). In a private
repo: $0.062 per macOS minute, about $0.60-1.20 per run, from the account's included $12 (Free plan) a month.
