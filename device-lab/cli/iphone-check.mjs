#!/usr/bin/env node
// iphone-check: run a page (and optional step script) in real Mobile Safari on an iOS Simulator,
// on a GitHub-hosted macOS runner, from any Claude session that can call `gh api`.
//
//   node iphone-check.mjs --url https://example.com [--script steps.mjs] [--device "iPhone 15"]
//        [--device "iPhone SE"] [--ios 26] [--out DIR] [--repo owner/name] [--ref main] [--timeout 30]
//        [--runner auto|macos-26|macos-26-intel] [--queue-wait 180] [--allow-trackers] [--keep-branch]
//
// Prints a summary and the absolute paths of every screenshot. Exit code 0 = all checks passed.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const opt = { device: [] };
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  const v = args[i + 1] && !args[i + 1].startsWith('--') ? args[(i += 1)] : 'true';
  if (k === 'device') opt.device.push(v); else opt[k] = v;
}
if (opt.help || (!opt.url && !opt.script)) {
  console.log(fs.readFileSync(new URL(import.meta.url)).toString().split("\n").slice(1, 10).join('\n').replace(/^\/\/ ?/gm, ''));
  process.exit(opt.help ? 0 : 2);
}

const REPO = opt.repo || process.env.IPHONE_LAB_REPO || 'adir-forte/forte-lab';
const REF = opt.ref || 'main';
const WF = 'iphone-check.yml';
const devices = (opt.device.length ? opt.device : ['iPhone 15']).join(',');
const reqId = `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${crypto.randomBytes(3).toString('hex')}`;
const outDir = path.resolve(opt.out || path.join(os.tmpdir(), 'iphone-lab', reqId));
const timeoutMin = Number(opt.timeout || 30);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(`[iphone-check ${new Date().toISOString().slice(11, 19)}]`, ...a);

function gh(apiArgs, { json = true, input, raw = false } = {}) {
  const out = execFileSync('gh', ['api', ...apiArgs], { input, maxBuffer: 512 * 1024 * 1024, encoding: raw ? 'buffer' : 'utf8' });
  return raw ? out : json ? (out.length ? JSON.parse(out) : null) : out;
}

async function main() {
  let scriptB64 = '';
  if (opt.script) {
    const src = fs.readFileSync(opt.script);
    if (src.length > 45000) throw new Error('step script too big for a dispatch input (max ~45 KB)');
    scriptB64 = src.toString('base64');
  }
  // --runner auto (default): Apple-silicon runner first (fast boot); if GitHub has no arm64
  // capacity within --queue-wait seconds, cancel and use the Intel macOS 26 runner instead.
  const wantRunner = opt.runner || 'auto';
  const plan = wantRunner === 'auto' ? ['macos-26', 'macos-26-intel'] : [wantRunner];
  const queueWait = Number(opt['queue-wait'] || 180) * 1000;
  let run = null;
  let id = reqId;
  for (let k = 0; k < plan.length; k += 1) {
    id = k ? `${reqId}-${k}` : reqId;
    const body = JSON.stringify({ ref: REF, inputs: { request_id: id, url: opt.url || '', script_b64: scriptB64, devices, ios: opt.ios || '', runner: plan[k], allow_trackers: opt['allow-trackers'] === 'true' ? 'true' : 'false' } });
    gh(['-X', 'POST', `repos/${REPO}/actions/workflows/${WF}/dispatches`, '--input', '-'], { input: body, json: false });
    say(`dispatched ${id} on ${REPO} runner=${plan[k]} (${devices})`);
    run = null;
    for (let i = 0; i < 40 && !run; i += 1) {
      await sleep(i ? 5000 : 3000);
      const r = gh([`repos/${REPO}/actions/workflows/${WF}/runs?event=workflow_dispatch&per_page=30`]);
      run = (r.workflow_runs || []).find((x) => (x.display_title || x.name || '').endsWith(` ${id}`));
    }
    if (!run) throw new Error('run not found after dispatch');
    say(`run ${run.html_url}`);
    if (k === plan.length - 1) break;
    const qEnd = Date.now() + queueWait;
    let started = false;
    while (Date.now() < qEnd && !started) {
      await sleep(10000);
      const jobs = gh([`repos/${REPO}/actions/runs/${run.id}/jobs`]).jobs || [];
      started = jobs.some((j) => j.status !== 'queued');
    }
    if (started) break;
    say(`no ${plan[k]} runner after ${queueWait / 1000}s, cancelling and falling back`);
    try { gh(['-X', 'POST', `repos/${REPO}/actions/runs/${run.id}/cancel`], { json: false }); } catch { /* ignore */ }
  }

  const end = Date.now() + timeoutMin * 60000;
  let last = '';
  while (run.status !== 'completed') {
    if (Date.now() > end) throw new Error(`timed out after ${timeoutMin} min; run still ${run.status}: ${run.html_url}`);
    await sleep(15000);
    run = gh([`repos/${REPO}/actions/runs/${run.id}`]);
    if (run.status !== last) { say(`status ${run.status}`); last = run.status; }
  }
  say(`conclusion ${run.conclusion} (${Math.round((new Date(run.updated_at) - new Date(run.run_started_at)) / 1000)} s)`);

  fs.mkdirSync(outDir, { recursive: true });
  // Results come from the temporary branch lab-results/<id> (git blobs via api.github.com);
  // the artifact zip lives on a storage host this sandbox cannot reach, so it is only a fallback.
  let got = false;
  const branch = `lab-results/${id}`;
  try {
    const ref = gh([`repos/${REPO}/git/ref/heads/${branch}`]);
    const commit = gh([`repos/${REPO}/git/commits/${ref.object.sha}`]);
    const tree = gh([`repos/${REPO}/git/trees/${commit.tree.sha}?recursive=1`]);
    for (const e of tree.tree.filter((x) => x.type === 'blob')) {
      const blob = gh([`repos/${REPO}/git/blobs/${e.sha}`]);
      const f = path.join(outDir, e.path);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, Buffer.from(blob.content, blob.encoding === 'base64' ? 'base64' : 'utf8'));
    }
    got = true;
    say(`downloaded ${tree.tree.length} files from ${branch}`);
    if (!opt['keep-branch']) {
      // this sandbox may not delete refs itself, so a small Ubuntu job (free) deletes the branch
      try {
        gh(['-X', 'POST', `repos/${REPO}/actions/workflows/lab-cleanup.yml/dispatches`, '--input', '-'], { input: JSON.stringify({ ref: REF, inputs: { branch } }), json: false });
        say(`cleanup of ${branch} dispatched`);
      } catch (e) { say(`could not dispatch cleanup: ${e.message.split('\n')[0]}`); }
    }
  } catch (e) {
    say(`no results branch (${e.message.split('\n')[0]})`);
  }
  if (!got) {
    const arts = gh([`repos/${REPO}/actions/runs/${run.id}/artifacts`]).artifacts || [];
    const a = arts.find((x) => x.name === `iphone-${id}`);
    if (a) {
      try {
        const zip = path.join(outDir, 'results.zip');
        fs.writeFileSync(zip, gh([`repos/${REPO}/actions/artifacts/${a.id}/zip`], { raw: true }));
        execFileSync('unzip', ['-o', '-q', zip, '-d', outDir]);
        fs.unlinkSync(zip);
        got = true;
      } catch (e) { say('artifact download blocked here; open the run page to see it:', run.html_url); }
    }
  }
  if (run.conclusion !== 'success' || !got) {
    try {
      const jobs = gh([`repos/${REPO}/actions/runs/${run.id}/jobs`]).jobs || [];
      for (const j of jobs) {
        const logTxt = gh([`repos/${REPO}/actions/jobs/${j.id}/logs`], { json: false });
        fs.writeFileSync(path.join(outDir, `job-${j.id}.log`), logTxt);
        say(`job log saved: ${path.join(outDir, `job-${j.id}.log`)}`);
        console.log(logTxt.split('\n').slice(-60).join('\n'));
      }
    } catch (e) { say('could not fetch logs:', e.message); }
  }

  const sumFile = path.join(outDir, 'summary.json');
  if (!fs.existsSync(sumFile)) { say('no summary.json'); process.exitCode = 1; return; }
  const s = JSON.parse(fs.readFileSync(sumFile, 'utf8'));
  console.log('');
  if (s.env) console.log(`Environment: macOS ${s.env.macos}, ${s.env.xcode}, iOS Simulator runtime ${s.env.runtime}, ${s.env.safaridriver || ''}`);
  if (s.error) console.log('RUN ERROR:', s.error);
  for (const r of s.results || []) {
    console.log(`\n== ${r.device.name} (iOS ${r.device.ios}) ${r.ok ? 'OK' : 'FAILED'} in ${r.seconds}s`);
    if (r.error) console.log('  error:', r.error.split('\n')[0]);
    for (const c of r.checks) console.log(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${c.details !== null ? `  ${JSON.stringify(c.details).slice(0, 400)}` : ''}`);
    for (const l of r.logs) console.log(`  log: ${l.slice(0, 400)}`);
    for (const f of r.screenshots) console.log(`  shot: ${path.join(outDir, f)}`);
  }
  console.log(`\nResults folder: ${outDir}\nRun: ${run.html_url}`);
  process.exitCode = s.ok ? 0 : 1;
}

main().catch((e) => { console.error('iphone-check failed:', e.message); process.exitCode = 2; });
