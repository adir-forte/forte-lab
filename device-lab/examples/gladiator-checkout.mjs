// Gladiator (gladiator-clean.co.il) checkout guard on iPhone Safari.
// Read-only-safe: adds one product to the cart, opens /checkout/, NEVER fills the form,
// NEVER submits with data. Presses "place order" only while every field is empty.
const SITE = 'https://gladiator-clean.co.il';
const STICKY_TEXT = 'המשך למילוי הפרטים';

export default async function (t) {
  // 1. Home -> a product page -> add one product
  await t.goto(`${SITE}/`);
  await t.screenshot('home');
  const products = await t.eval(() => [...new Set([...document.querySelectorAll('a[href*="/products/"], a[href*="/product/"]')]
    .map((a) => a.href).filter((h) => !/\/products?\/?$/.test(h)))]);
  t.log('product links', products.slice(0, 8));
  let added = false;
  const cartish = () => t.eval(() => [...document.querySelectorAll('button, a, input[type=submit]')]
    .filter((e) => { const r = e.getBoundingClientRect(); const s = (e.innerText || e.value || '') + ' ' + e.className + ' ' + (e.getAttribute('name') || ''); return r.width > 0 && r.height > 0 && /סל|cart|קנ|הזמ/i.test(s); })
    .slice(0, 12).map((e) => ({ tag: e.tagName.toLowerCase(), text: (e.innerText || e.value || '').trim().slice(0, 40), cls: String(e.className).slice(0, 90), name: e.getAttribute('name'), href: e.getAttribute('href') })));
  for (const prod of products.slice(0, 2)) {
    await t.goto(prod);
    await t.screenshot('product');
    t.log('cart-like controls on product page', await cartish());
    const sel = await t.eval(() => {
      const c = ['button.single_add_to_cart_button', 'form.cart button[type=submit]', 'a.add_to_cart_button', 'button[name="add-to-cart"]'];
      for (const s of c) { const e = document.querySelector(s); if (e && e.getBoundingClientRect().width > 0) return s; }
      return null;
    });
    if (!sel) continue;
    const countBefore = await t.eval(() => { const e = document.querySelector('.cart-contents-count, .cart-count, .elementor-button-icon-qty, [data-counter]'); return e ? e.innerText.trim() : null; });
    await t.tap(sel);
    added = await t.waitUntil(async () => {
      const u = await t.url();
      return /add-to-cart=|\/cart\/?/.test(u) || t.exists('.woocommerce-message, a.added_to_cart, .add_to_cart_button.added');
    }, { timeout: 20000 });
    t.log('cart counter before/after', countBefore, await t.eval(() => { const e = document.querySelector('.cart-contents-count, .cart-count, .elementor-button-icon-qty, [data-counter]'); return e ? e.innerText.trim() : null; }));
    if (added) break;
  }
  t.check('one product added to the cart', added);
  await t.screenshot('after-add-to-cart');

  // 2. Checkout
  await t.goto(`${SITE}/checkout/`);
  const hasForm = await t.waitUntil(() => t.exists('form.checkout #billing_first_name'), { timeout: 20000 });
  t.check('checkout form is shown (cart not empty)', hasForm, { url: await t.url() });
  if (!hasForm) { await t.screenshot('checkout-missing'); return; }
  t.log('viewport', await t.viewport());
  await t.screenshot('checkout-top');

  // Safety: the form must be empty before we press anything that could submit it.
  const filled = await t.eval(() => [...document.querySelectorAll('form.checkout input[type=text], form.checkout input[type=tel], form.checkout input[type=email], form.checkout textarea')]
    .filter((e) => e.value && e.value.trim()).map((e) => e.id || e.name));
  t.check('checkout form is empty before the test', filled.length === 0, filled);
  if (filled.length) return;

  // 3. Sticky bar → focus moves to the first field, nothing is submitted
  const stickySel = await t.eval((txt) => {
    const els = [...document.querySelectorAll('a,button,div,span')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (e.innerText || '').replace(/\s+/g, ' ').trim().includes(txt);
    }).sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
    const e = els[0];
    if (!e) return null;
    e.setAttribute('data-lab-sticky', '1');
    return '[data-lab-sticky="1"]';
  }, STICKY_TEXT);
  const sticky = stickySel ? await t.info(stickySel) : null;
  const fixedAncestor = stickySel ? await t.eval((s) => { let e = document.querySelector(s); while (e && e !== document.body) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return { tag: e.tagName.toLowerCase(), id: e.id || null, cls: String(e.className).slice(0, 100), position: p, bottom: Math.round(innerHeight - e.getBoundingClientRect().bottom) }; e = e.parentElement; } return null; }, stickySel) : null;
  t.check(`sticky bar "${STICKY_TEXT}" is visible in the viewport`, !!(sticky && sticky.visible && sticky.inViewport), { sticky, fixedAncestor });
  await t.screenshot('checkout-sticky-bar');
  if (sticky) {
    await t.resetCapture();
    await t.touch(stickySel); // a finger tap exactly where the bar is
    await t.sleep(1500);
    const active = await t.active();
    const field = await t.info('#billing_first_name');
    t.check('tap on sticky bar focuses #billing_first_name', active && active.id === 'billing_first_name', { active });
    t.check('#billing_first_name is on screen after the tap', field && field.inViewport, field && field.rect);
    const sent = await t.requestsMatching(/wc-ajax=checkout/);
    t.check('sticky bar sent no checkout request', sent.length === 0, sent);
    const submits = (await t.requests()).hooked.filter((r) => r.via.startsWith('submit') || r.via.startsWith('form'));
    t.check('sticky bar fired no form submit', submits.length === 0, submits);
    await t.screenshot('after-sticky-tap');
  }

  // 4. Place order with every field empty → fields marked invalid, no wc-ajax=checkout request
  await t.eval(() => { if (document.activeElement) document.activeElement.blur(); });
  const stillEmpty = await t.eval(() => [...document.querySelectorAll('form.checkout input[type=text], form.checkout input[type=tel], form.checkout input[type=email]')].every((e) => !e.value.trim()));
  if (!stillEmpty) { t.check('form still empty before place order', false); return; }
  const btn = await t.info('#place_order');
  t.log('place order button', btn);
  await t.scrollTo('#place_order');
  await t.screenshot('place-order-button');
  await t.resetCapture();
  await t.tap('#place_order');
  await t.sleep(3500);
  const sent2 = await t.requestsMatching(/wc-ajax=checkout/);
  t.check('place order with empty form sent NO wc-ajax=checkout request', sent2.length === 0, sent2);
  const invalid = await t.eval(() => ({
    invalidRows: [...document.querySelectorAll('.woocommerce-invalid, .woocommerce-invalid-required-field')].map((e) => e.id || e.className).slice(0, 20),
    ariaInvalid: [...document.querySelectorAll('[aria-invalid="true"]')].map((e) => e.id || e.name).slice(0, 20),
    notices: [...document.querySelectorAll('.woocommerce-error li, .woocommerce-NoticeGroup li, [role=alert]')].map((e) => e.innerText.trim()).filter(Boolean).slice(0, 10),
  }));
  t.check('empty required fields are marked as errors', invalid.invalidRows.length + invalid.ariaInvalid.length > 0, invalid);
  const url = await t.url();
  t.check('still on /checkout/ (no order, no payment page)', /\/checkout\/?(\?|#|$)/.test(url) && !/order-received|order-pay/.test(url), url);
  t.log('focus after place order', await t.active());
  await t.screenshot('after-place-order');
  await t.scrollTo(0);
  await t.screenshot('after-place-order-top');
  const errs = (await t.console()).filter((c) => /error|rejection/.test(c.level));
  t.log('console errors', errs);
}
