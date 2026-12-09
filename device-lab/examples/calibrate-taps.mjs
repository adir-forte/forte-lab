// Which way of tapping actually delivers a full touch sequence (touchend + click) on iOS Simulator?
// Each method taps its own button; we record the events that button received.
export default async function (t) {
  await t.goto('https://example.com/');
  await t.eval(() => {
    document.body.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1"><div id="wrap" style="padding:12px;font:16px -apple-system"></div><div id="pad" style="height:220px;background:#eee;margin:12px">pad</div>';
    const w = document.getElementById('wrap');
    for (let i = 1; i <= 7; i += 1) {
      const b = document.createElement('button');
      b.id = `m${i}`; b.textContent = `method ${i}`;
      b.style.cssText = 'display:block;width:100%;font-size:18px;padding:14px;margin:6px 0';
      b.addEventListener('click', () => { b.dataset.clicks = String(Number(b.dataset.clicks || 0) + 1); });
      w.appendChild(b);
    }
  });
  const center = (sel) => t.eval((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; }, sel);
  const drv = t._driver;
  const report = async (label, sel, waitMs = 4000) => {
    await t.sleep(waitMs);
    const ev = (await t.events()).map((e) => `${e.type}@${e.target}`);
    const clicks = await t.eval((s) => Number(document.querySelector(s).dataset.clicks || 0), sel);
    t.log(label, { clicks, events: ev });
    t.check(`${label}: button got a click`, clicks > 0, { clicks });
    await t.resetCapture();
  };
  await t.resetCapture();

  // 1. plain Element Click
  await drv.click(await drv.find('#m1'));
  await report('1 Element Click', '#m1');

  // 2. Element Click, then Element Click on an inert area (does the 2nd input flush the 1st?)
  await drv.click(await drv.find('#m2'));
  await drv.click(await drv.find('#pad'));
  await report('2 Element Click + click on inert pad', '#m2');

  // 3. W3C mouse pointer
  let c = await center('#m3');
  await drv.actions([{ type: 'pointer', id: 'mouse1', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', duration: 0, origin: 'viewport', x: c.x, y: c.y }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 }] }]);
  await report('3 actions mouse', '#m3');

  // 4. W3C touch pointer (viewport coords)
  c = await center('#m4');
  await drv.actions([{ type: 'pointer', id: 'finger1', parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', duration: 0, origin: 'viewport', x: c.x, y: c.y }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 }] }]);
  await report('4 actions touch (viewport)', '#m4');

  // 5. W3C touch pointer with element origin
  const el5 = drv.elementRef(await drv.find('#m5'));
  await drv.actions([{ type: 'pointer', id: 'finger2', parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', duration: 0, origin: el5, x: 0, y: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 }] }]);
  await report('5 actions touch (element origin)', '#m5');

  // 6. Element Click, then a mouse move (flush)
  await drv.click(await drv.find('#m6'));
  await drv.actions([{ type: 'pointer', id: 'mouse2', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', duration: 0, origin: 'viewport', x: 5, y: 5 }] }]);
  await report('6 Element Click + mouse move', '#m6');

  // 7. Element Click, then releaseActions
  await drv.click(await drv.find('#m7'));
  try { await drv.releaseActions(); } catch (e) { t.log('releaseActions error', e.message); }
  await report('7 Element Click + releaseActions', '#m7');
  await t.screenshot('calibrate-taps');
}
