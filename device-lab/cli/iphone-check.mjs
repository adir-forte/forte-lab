#!/usr/bin/env node
// iphone-check: run a page (and optional step script) in real Mobile Safari on an iOS Simulator,
// on a GitHub-hosted macOS runner, from any Claude session that can call `gh api`.
//
//   node iphone-check.mjs --url https://example.com [--script steps.mjs] [--device "iPhone 15"]
//        [--device "iPhone SE"] [--ios 26] [--out DIR] [--repo owner/name] [--ref main] [--timeout 45]
//        [--runner auto|macos-26|macos-26-intel|macos-15-intel] [--engine appium|safaridriver] [--allow-trackers] [--keep-branch]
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
const deviceList = opt.device.length ? opt.device : ['iPhone 15'];
const devices = JSON.stringify(deviceList); // one parallel macOS job per device
const reqId = `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${crypto.randomBytes(3).toString('hex')}`;
const outDir = path.resolve(opt.out || path.join(os.tmpdir(), 'iphone-lab', reqId));
const timeoutMin = Number(opt.timeout || 45);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(`[iphone-check ${new Date().toISOString().slice(11, 19)}]`, ...a);

function gh(apiArgs, { json = true, input, raw = false } = {}) {
  const out = execFileSync('gh', ['api', ...apiArgs], { input, maxBuffer: 512 * 1024 * 1024, encoding: raw ? 'buffer' : 'utf8' });
  return raw ? out : json ? (out.length ? JSON.parse(out) : null) : out;
}

// How many devices of a run returned results, and did every device actually run (no lab error)?
function resultScore(rid) {
  let n = 0;
  let clean = true;
  try {
    const refs = gh([`repos/${REPO}/git/matching-refs/heads/lab-results/${rid}--d`]) || [];
    for (const ref of refs) {
      const commit = gh([`repos/${REPO}/git/commits/${ref.object.sha}`]);
      const tree = gh([`repos/${REPO}/git/trees/${commit.tree.sha}`]);
      const sum = (tree.tree || []).find((e) => e.path === 'summary.json');
      if (!sum) { clean = false; continue; }
      const part = JSON.parse(Buffer.from(gh([`repos/${REPO}/git/blobs/${sum.sha}`]).content, 'base64').toString('utf8'));
      n += 1;
      if (part.error || (part.results || []).some((x) => x.error)) clean = false;
    }
  } catch { clean = false; }
  return { n, full: clean && n === deviceList.length };
}

async function main() {
  let scriptB64 = '';
  if (opt.script) {
    const src = fs.readFileSync(opt.script);
    if (src.length > 45000) throw new Error('step script too big for a dispatch input (max ~45 KB)');
    scriptB64 = src.toString('base64');
  }
  // --runner auto (default): GitHub's Apple-silicon macOS pool is often out of capacity and the
  // Intel pool is slow, so race both (free in a public repo) and keep whichever finishes first.
  const wantRunner = opt.runner || 'macos-26-intel';
  const plan = wantRunner === 'auto' ? ['macos-26', 'macos-26-intel'] : [wantRunner];
  // default is ONE run on Intel: always available, no duplicate runs. 'auto' races both pools (faster when
  // Apple silicon is free, but GitHub may mark the starved arm run failed and email the repo owner).
  const runs = [];
  for (let k = 0; k < plan.length; k += 1) {
    const rid = plan.length > 1 ? `${reqId}-${k ? 'i' : 'a'}` : reqId;
    const body = JSON.stringify({ ref: REF, inputs: { request_id: rid, url: opt.url || '', script_b64: scriptB64, devices, ios: opt.ios || '', runner: plan[k], engine: opt.engine || 'appium', allow_trackers: opt['allow-trackers'] === 'true' ? 'true' : 'false' } });
    gh(['-X', 'POST', `repos/${REPO}/actions/workflows/${WF}/dispatches`, '--input', '-'], { input: body, json: false });
    say(`dispatched ${rid} runner=${plan[k]} devices=${devices}`);
    runs.push({ id: rid, runner: plan[k], run: null });
  }
  for (let i = 0; i < 40 && runs.some((r) => !r.run); i += 1) {
    await sleep(i ? 5000 : 3000);
    const list = gh([`repos/${REPO}/actions/workflows/${WF}/runs?event=workflow_dispatch&per_page=30`]).workflow_runs || [];
    for (const r of runs) if (!r.run) { r.run = list.find((x) => (x.display_title || '').endsWith(` ${r.id}`)) || null; if (r.run) say(`${r.runner}: ${r.run.html_url}`); }
  }
  if (runs.every((r) => !r.run)) throw new Error('run not found after dispatch');

  const end = Date.now() + timeoutMin * 60000;
  let winner = null;
  const seen = {};
  while (!winner) {
    if (Date.now() > end) throw new Error(`timed out after ${timeoutMin} min: ${runs.map((r) => r.run && r.run.html_url).join(' ')}`);
    await sleep(15000);
    for (const r of runs.filter((x) => x.run && !x.done)) {
      r.run = gh([`repos/${REPO}/actions/runs/${r.run.id}`]);
      if (seen[r.id] !== r.run.status) { say(`${r.runner}: ${r.run.status}`); seen[r.id] = r.run.status; }
      if (r.run.status === 'completed') {
        r.done = true;
        r.score = resultScore(r.id);
        // the workflow is green whenever the lab ran, so judge by what came back, not by the conclusion
        if (r.score.full) { winner = r; break; }
        if (runs.every((x) => !x.run || x.done)) {
          for (const x of runs.filter((y) => y.run)) if (!winner || (x.score && x.score.n > winner.score.n)) winner = x;
          break;
        }
      }
    }
  }
  for (const r of runs) {
    if (r !== winner && r.run && !r.done) {
      try { gh(['-X', 'POST', `repos/${REPO}/actions/runs/${r.run.id}/cancel`], { json: false }); say(`cancelled the slower ${r.runner} run`); } catch { /* ignore */ }
    }
  }
  let run = winner.run;
  const id = winner.id;
  say(`using ${winner.runner}`);
  say(`conclusion ${run.conclusion} (${Math.round((new Date(run.updated_at) - new Date(run.run_started_at)) / 1000)} s)`);

  fs.mkdirSync(outDir, { recursive: true });
  // Results come from temporary branches lab-results/<id>--d<n>, one per device job, read as git
  // blobs via api.github.com (this sandbox cannot reach GitHub's artifact storage host).
  const prefix = `lab-results/${id}--d`;
  const merged = { ok: true, env: null, results: [], errors: [] };
  let refs = [];
  try { refs = gh([`repos/${REPO}/git/matching-refs/heads/${prefix}`]) || []; } catch (e) { say(`listing result branches failed: ${e.message.split('\n')[0]}`); }
  for (const ref of refs) {
    const n = ref.ref.split('--d').pop();
    try {
      const commit = gh([`repos/${REPO}/git/commits/${ref.object.sha}`]);
      const tree = gh([`repos/${REPO}/git/trees/${commit.tree.sha}?recursive=1`]);
      for (const e of tree.tree.filter((x) => x.type === 'blob')) {
        const blob = gh([`repos/${REPO}/git/blobs/${e.sha}`]);
        const buf = Buffer.from(blob.content, blob.encoding === 'base64' ? 'base64' : 'utf8');
        if (e.path === 'summary.json') {
          const part = JSON.parse(buf.toString('utf8'));
          merged.env = merged.env || part.env || null;
          merged.ok = merged.ok && !!part.ok;
          if (part.error) merged.errors.push(part.error);
          merged.results.push(...(part.results || []));
          continue;
        }
        const name = /^[^/]+\.log$/.test(e.path) ? e.path.replace(/\.log$/, `-d${n}.log`) : e.path;
        const f = path.join(outDir, name);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, buf);
      }
      say(`downloaded ${tree.tree.length} files from ${ref.ref.replace('refs/heads/', '')}`);
    } catch (e) { say(`download of ${ref.ref} failed: ${e.message.split('\n')[0]}`); merged.ok = false; }
  }
  const got = refs.length > 0;
  if (got && !opt['keep-branch']) {
    // this sandbox may not delete refs itself, so a small free Ubuntu job deletes them
    try {
      gh(['-X', 'POST', `repos/${REPO}/actions/workflows/lab-cleanup.yml/dispatches`, '--input', '-'], { input: JSON.stringify({ ref: REF, inputs: { branch: `lab-results/${reqId}` } }), json: false });
      say(`cleanup of lab-results/${reqId}* dispatched`);
    } catch (e) { say(`could not dispatch cleanup: ${e.message.split('\n')[0]}`); }
  }
  if (refs.length < deviceList.length) { merged.ok = false; merged.errors.push(`${deviceList.length - refs.length} device job(s) returned no results`); }
  if (run.conclusion !== 'success' || !got || !merged.ok) {
    try {
      const jobs = gh([`repos/${REPO}/actions/runs/${run.id}/jobs`]).jobs || [];
      for (const j of jobs) {
        const logTxt = gh([`repos/${REPO}/actions/jobs/${j.id}/logs`], { json: false });
        fs.writeFileSync(path.join(outDir, `job-${j.id}.log`), logTxt);
        say(`job log saved: ${path.join(outDir, `job-${j.id}.log`)}`);
        if (!got) console.log(logTxt.split('\n').slice(-60).join('\n'));
      }
    } catch (e) { say('could not fetch logs:', e.message); }
  }
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(merged, null, 2));
  const s = merged;
  console.log('');
  if (s.env) console.log(`Environment: macOS ${s.env.macos}, ${s.env.xcode}, iOS Simulator runtime ${s.env.runtime}, ${s.env.safaridriver || ''}`);
  for (const err of s.errors) console.log('RUN ERROR:', String(err).split('\n')[0]);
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
