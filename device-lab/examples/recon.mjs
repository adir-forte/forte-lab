// Recon: open pages, screenshot, and dump what a later test needs (links, buttons).
export default async function (t) {
  t.log('viewport', await t.viewport());

  await t.goto('https://bait-basharon.co.il/');
  await t.screenshot('bait-basharon-home');
  t.log('bait links', await t.eval(() => [...new Set([...document.querySelectorAll('a[href]')].map((a) => a.href).filter((h) => h.includes('bait-basharon.co.il')))].slice(0, 80)));

  await t.goto('https://gladiator-clean.co.il/');
  await t.screenshot('gladiator-home');
  t.log('gladiator add-to-cart', await t.eval(() => [...document.querySelectorAll('a.add_to_cart_button, button[name=add-to-cart], .ajax_add_to_cart, [data-product_id]')].slice(0, 15).map((e) => ({ tag: e.tagName, cls: String(e.className).slice(0, 120), pid: e.getAttribute('data-product_id'), href: e.getAttribute('href'), text: (e.innerText || '').trim().slice(0, 40) }))));
  t.log('gladiator product links', await t.eval(() => [...new Set([...document.querySelectorAll('a[href*="/product"]')].map((a) => a.href))].slice(0, 20)));
  t.log('console', await t.console());
}
