// Self-test of the harness on a neutral page: do taps arrive as trusted touch events, can a tap
// handler focus an input (as on a real iPhone), what happens with a delayed focus, and does a
// tap on a submit button fire a real submit. Run this whenever a site result looks suspicious.
export default async function (t) {
  await t.goto('https://example.com/');
  await t.eval(() => {
    document.body.innerHTML = `
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <div style="padding:20px;font:16px -apple-system">
        <input id="i1" placeholder="i1" style="font-size:16px;width:90%;margin:8px 0">
        <input id="i2" placeholder="i2" style="font-size:16px;width:90%;margin:8px 0">
        <button id="b1" style="font-size:18px;padding:12px">focus now</button>
        <button id="b2" style="font-size:18px;padding:12px">focus after 400ms</button>
        <form id="f" action="#" onsubmit="event.preventDefault();window.__submitted=(window.__submitted||0)+1">
          <input id="req" required><button id="s" type="submit" style="font-size:18px;padding:12px">submit</button>
        </form>
        <div style="height:1500px"></div>
      </div>
      <div id="bar" style="position:fixed;left:0;right:0;bottom:0;height:64px;background:#7b4a22;color:#fff;font:18px -apple-system;display:flex;align-items:center;justify-content:center">fixed bar: focus i2</div>`;
    document.getElementById('b1').addEventListener('click', () => document.getElementById('i1').focus());
    document.getElementById('b2').addEventListener('click', () => setTimeout(() => document.getElementById('i2').focus(), 400));
    document.getElementById('bar').addEventListener('click', () => { const i = document.getElementById('i2'); i.scrollIntoView({ block: 'center' }); i.focus(); });
  });
  await t.screenshot('calibration-page');
  const ev = async () => (await t.events()).map((e) => `${e.type}${e.trusted ? '' : '(untrusted)'}@${e.target}`);
  const blur = () => t.eval(() => document.activeElement && document.activeElement.blur());

  await t.resetCapture();
  await t.tap('#b1');
  let a = await t.active();
  t.check('tap -> sync focus() in click handler focuses the input', a && a.id === 'i1', { active: a, events: await ev() });

  await blur(); await t.resetCapture();
  await t.tap('#b2'); await t.sleep(1200);
  a = await t.active();
  t.log('tap -> focus() 400ms later (iOS may refuse outside the gesture):', { active: a, events: await ev() });

  await blur(); await t.resetCapture();
  await t.touch('#bar'); await t.sleep(800);
  a = await t.active();
  t.check('finger tap on a fixed bar -> sync focus() works', a && a.id === 'i2', { active: a, events: await ev() });

  await blur(); await t.resetCapture();
  await t.tap('#s'); await t.sleep(800);
  const st = await t.eval(() => ({ submitted: window.__submitted || 0, invalid: document.getElementById('req').matches(':invalid'), active: document.activeElement && document.activeElement.id }));
  t.log('tap on submit with an empty required field (browser validation):', { ...st, events: await ev() });
  await t.screenshot('calibration-after');
}
