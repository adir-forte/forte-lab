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
  // eslint-disable-next-line prefer-const
  const cartCount = async () => {
    await t.goto(`${SITE}/cart/`);
    return t.eval(() => document.querySelectorAll('.cart_item, .woocommerce-cart-form__cart-item, .wc-block-cart-items__row').length);
  };
  for (const prod of products.slice(0, 1)) {
    await t.goto(prod);
    await t.screenshot('product');
    // every control that says "add to cart", where it sits (fixed bar / inside a form), what it is
    const cands = await t.eval(() => [...document.querySelectorAll('button, a, input[type=submit], [role=button]')]
      .filter((e) => /הוספה לעגלה|הוסף לעגלה|add to cart/i.test(e.innerText || e.value || e.getAttribute('aria-label') || ''))
      .map((e, i) => {
        e.setAttribute('data-lab-atc', String(i));
        let fixed = false; for (let p = e; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p).position; if (ps === 'fixed' || ps === 'sticky') { fixed = true; break; } }
        const f = e.closest('form');
        const r = e.getBoundingClientRect();
        return { i, tag: e.tagName.toLowerCase(), type: e.getAttribute('type'), cls: String(e.className).slice(0, 90), name: e.getAttribute('name'), value: e.getAttribute('value'), href: e.getAttribute('href'),
          text: (e.innerText || e.value || '').replace(/\s+/g, ' ').trim().slice(0, 50), fixed, inForm: !!f, form: f ? { cls: String(f.className).slice(0, 80), action: f.getAttribute('action'), inputs: [...f.querySelectorAll('input,select')].map((x) => `${x.name}=${x.value}`).slice(0, 12) } : null, visible: r.width > 0 && r.height > 0 };
      }));
    t.log('add-to-cart candidates', cands);
    const order = [...cands].sort((a, b) => (b.inForm - a.inForm) || (a.fixed - b.fixed));
    for (const c of order.slice(0, 3)) {
      await t.goto(prod);
      await t.eval((i) => { const e = [...document.querySelectorAll('button, a, input[type=submit], [role=button]')].filter((x) => /הוספה לעגלה|הוסף לעגלה|add to cart/i.test(x.innerText || x.value || x.getAttribute('aria-label') || ''))[i]; if (e) { e.setAttribute('data-lab-go', '1'); if (!c_fixed(e)) e.scrollIntoView({ block: 'center' }); } function c_fixed(e) { for (let p = e; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p).position; if (ps === 'fixed' || ps === 'sticky') return true; } return false; } }, c.i);
      await t.sleep(600);
      if (c.fixed) await t.touch('[data-lab-go="1"]'); else await t.tap('[data-lab-go="1"]');
      await t.sleep(4000);
      t.log(`after tapping candidate ${c.i}`, { url: await t.url(), previousPage: await t.previousPage(), events: (await t.events()).map((e) => `${e.type}${e.trusted ? '' : '(untrusted)'}@${e.target}`), cookies: await t.eval(() => document.cookie.split('; ').map((x) => x.split('=')[0])), requests: (await t.requests().catch(() => ({ hooked: [] }))).hooked.map((r) => `${r.via} ${r.method} ${r.url}${r.prevented !== undefined ? ` prevented=${r.prevented}` : ''}`), console: await t.console().catch(() => []) });
      await t.screenshot(`after-tap-candidate-${c.i}`);
      const n = await cartCount();
      t.log(`candidate ${c.i} (${c.tag}${c.fixed ? ', fixed bar' : ''}${c.inForm ? ', in form' : ''}) -> cart items: ${n}`);
      if (n > 0) { added = true; break; }
    }
    if (added) break;
  }
  t.check('tapping "הוספה לעגלה" on iPhone Safari puts the product in the cart', added);
  if (!added && products.length) {
    // Setup fallback so the checkout part can still be tested: WooCommerce's standard add-to-cart
    // GET with the product form's own fields (no tap involved).
    await t.goto(products[0]);
    const q = await t.eval(() => { const f = document.querySelector('form.p-buy__form, form.cart'); return f ? new URLSearchParams(new FormData(f)).toString() : null; });
    t.log('fallback add-to-cart query', q);
    if (q) { await t.goto(`${products[0]}?${q}`); added = (await cartCount()) > 0; }
    t.check('fallback: product added via WooCommerce add-to-cart URL', added);
  }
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
    t.check('tap on sticky bar focuses #billing_first_name', active && active.id === 'billing_first_name', { active, events: (await t.events()).map((e) => `${e.type}${e.trusted ? '' : '(untrusted)'}@${e.target}`) });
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
  invalid.events = (await t.events()).map((e) => `${e.type}${e.trusted ? '' : '(untrusted)'}@${e.target}`);
  invalid.anyErrorLooking = await t.eval(() => [...document.querySelectorAll('[class*="error"],[class*="invalid"],[class*="missing"],[aria-invalid]')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)}`).slice(0, 15));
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
