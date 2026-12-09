// Screenshot a bait-basharon.co.il project page on iPhone Safari + basic mobile layout checks.
export default async function (t, { url }) {
  const page = url || 'https://bait-basharon.co.il/project/ocean/';
  await t.goto(page, { waitMs: 2500 });
  const vp = await t.viewport();
  t.log('viewport', vp);
  await t.screenshot('project-top');
  const overflow = await t.eval(() => {
    const w = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > w + 1 || r.left < -1) && getComputedStyle(e).position !== 'fixed'; })
      .slice(0, 8).map((e) => ({ tag: e.tagName.toLowerCase(), cls: String(e.className).slice(0, 80), left: Math.round(e.getBoundingClientRect().left), right: Math.round(e.getBoundingClientRect().right) }));
    return { scrollW: document.documentElement.scrollWidth, clientW: w, wide };
  });
  t.check('no horizontal scroll on the page', overflow.scrollW <= overflow.clientW + 1, overflow);
  t.check('page has a mobile viewport (width = device width)', vp.w < 500, { w: vp.w });
  await t.screenshotPage('project', { max: 5 });
  const errs = (await t.console()).filter((c) => /error|rejection/.test(c.level));
  t.log('console errors after load', errs);
}
