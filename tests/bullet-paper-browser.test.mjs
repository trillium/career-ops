// tests/bullet-paper-browser.test.mjs — the paper view, in a real browser.
//
// What only a browser can show:
//   - the sheets on screen break where the printed PDF breaks, bullet for bullet;
//   - Cursorless hats are drawn over the letters they name, and drawing them
//     moves no line and no page break;
//   - the open page follows a bead: an edit made in it, one made behind its
//     back, and one made behind its back while a draft is open.
//
// The stores are in memory (tests/helpers/fake-bead-store.mjs) and the résumé
// is made up; no real bead store is read or written.
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { bulletServer } from '../bullet-versions.mjs';
import { renderLive } from '../lavish-live.mjs';
import { paperDoc, printReady } from '../lib/bullet-paper.mjs';
import { installedEmbedDir } from '../lib/hat-keys-embed.mjs';
import { useStoreRunner } from '../resume-beads.mjs';
import { fixtureResume } from './helpers/fake-bead-store.mjs';
import { toolRequired } from './required-tools.mjs';

const NO_BROWSER = !toolRequired('browser') && !existsSync(chromium.executablePath()) && 'Chromium is not installed';
const NO_HATS = NO_BROWSER || (!installedEmbedDir() && '@cursorless/lib-embed is not installed');

// Six jobs of six bullets: more than one Letter sheet holds.
const fx = fixtureResume({ jobs: 6, perJob: 6 });
process.env.CAREER_OPS_ROOT = fx.dir;
useStoreRunner(fx.stores.run);

let browser;
let server;
let base;

before(async () => {
  if (NO_BROWSER) return;
  browser = await chromium.launch({ headless: true });
  ({ server } = bulletServer(fx.payloadPath, { about: 'testing', keys: [] }));
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await browser?.close();
  server?.close();
  useStoreRunner();
  rmSync(fx.dir, { recursive: true, force: true });
});

/**
 * Which page of a Chromium PDF each link under `prefix` is on, by link target. A link is the
 * one thing a page of a PDF names in plain bytes (its annotations), so this
 * needs no PDF library: read the page tree's order, then each page's link
 * annotations.
 */
function pagesOfLinks(pdf, prefix) {
  const text = pdf.toString('latin1');
  const objects = new Map([...text.matchAll(/(\d+) 0 obj\s*([\s\S]*?)endobj/g)].map((m) => [m[1], m[2]]));
  const refs = (s) => [...s.matchAll(/(\d+) 0 R/g)].map((m) => m[1]);
  const tree = [...objects.values()].find((body) => /\/Type\s*\/Pages\b/.test(body));
  const pages = refs(/\/Kids\s*\[([^\]]*)\]/.exec(tree)[1]);
  const where = new Map();
  pages.forEach((id, index) => {
    const body = objects.get(id);
    const inline = /\/Annots\s*\[([^\]]*)\]/.exec(body);
    const indirect = /\/Annots\s+(\d+) 0 R/.exec(body);
    for (const ref of inline ? refs(inline[1]) : indirect ? refs(objects.get(indirect[1])) : []) {
      const uri = /\/URI\s*\(([^)]*)\)/.exec(objects.get(ref) || '');
      if (uri?.[1].startsWith(prefix) && !where.has(uri[1])) where.set(uri[1], index);
    }
  });
  return { count: pages.length, where };
}

test('the sheets break where the printed PDF breaks, bullet for bullet', { skip: NO_BROWSER }, async () => {
  // Each bullet becomes a link to its own ref, in the print and the screen document alike, so the PDF can say which page holds it.
  const marked = renderLive(fx.payloadPath, { server: '', token: '', tree: false }).html
    .replace(/(<li id="it-experience-\d+-bullets-\d+"[^>]*data-ref="([^"]+)"[^>]*>)([\s\S]*?)(<code class="lv-chip)/g,
      (m, open, ref, inner, chip) => `${open}<a href="https://bullet.test/${ref}" style="color:inherit;text-decoration:none;white-space:normal">${inner}</a>${chip}`);
  const ready = await printReady(marked, { format: 'letter' });

  const print = await browser.newPage();
  await print.setContent(ready, { waitUntil: 'load' });
  const pdf = pagesOfLinks(await print.pdf({ printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' }, preferCSSPageSize: true }), 'https://bullet.test/');
  await print.close();

  const screen = await browser.newPage();
  await screen.setContent(paperDoc(ready, { format: 'letter', live: false }), { waitUntil: 'load' });
  const shown = await screen.evaluate(() => {
    const { pages, sheet } = window.BVPaper.size();
    const left = document.getElementById('bv-stage').getBoundingClientRect().left;
    return { pages, where: [...document.querySelectorAll('li[data-ref]')].map((li) => [`https://bullet.test/${li.dataset.ref}`, Math.floor((li.getBoundingClientRect().left - left) / (sheet.w + 24))]) };
  });
  await screen.close();

  assert.equal(pdf.where.size, 36, 'the PDF names every bullet');
  assert.equal(pdf.count, 2);
  assert.equal(shown.pages, pdf.count);
  assert.deepEqual(shown.where, [...shown.where].map(([url]) => [url, pdf.where.get(url)]));
  assert.deepEqual([...new Set(shown.where.map(([, page]) => page))], [0, 1], 'the fixture really does break');
});

async function openPage({ view = 'paper' } = {}) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  await page.addInitScript((v) => { localStorage.bvView = v; }, view);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/`);
  const frame = page.frames().find((f) => f.url().endsWith('/paper')) ?? await page.waitForEvent('framenavigated', (f) => f.url().endsWith('/paper'));
  await frame.waitForFunction(() => window.BVPaper && document.querySelectorAll('li[data-ref]').length > 0);
  return { page, frame, errors };
}
const textOf = (frame, ref) => frame.evaluate((r) => [...document.querySelectorAll('li[data-ref]')].find((li) => li.dataset.ref === r).firstChild.textContent, ref);

test('the served page shows Letter sheets and says how many', { skip: NO_BROWSER }, async () => {
  const { page, frame, errors } = await openPage();
  const sheets = await frame.evaluate(() => [...document.querySelectorAll('.bv-sheet')].map((s) => { const r = s.getBoundingClientRect(); return [r.width, r.height]; }));
  // 8.5in by 11in at CSS's 96px to the inch.
  assert.deepEqual(sheets, [[816, 1056], [816, 1056]]);
  await page.waitForFunction(() => document.querySelector('#pages').textContent === ' · 2 pages');
  const lines = await (await fetch(`${base}/api/lines`)).json();
  await frame.waitForFunction((n) => document.querySelectorAll('.bv-dim').length === n, lines.lines.filter((l) => !l.about).length);
  assert.deepEqual(errors, []);
  await page.close();
});

test('opened on the cards, the page counts no sheets until the paper is on show', { skip: NO_BROWSER }, async () => {
  const { page, frame, errors } = await openPage({ view: 'versions' });
  // Hidden, the paper has no boxes to measure, so any count it gave would be a guess.
  await page.waitForFunction(() => document.querySelector('#dk-bead').textContent.length > 0);
  // lib-embed's stylesheet lands when its import settles, which is when the paper used to report a size unmeasured.
  if (!NO_HATS) await frame.waitForFunction(() => document.head.lastElementChild.tagName === 'STYLE' && document.head.lastElementChild.textContent.includes('cl-hat'));
  assert.equal(await page.evaluate(() => document.querySelector('#pages').textContent), '');
  await page.click('[data-view="paper"]');
  await page.waitForFunction(() => document.querySelector('#pages').textContent === ' · 2 pages');
  assert.deepEqual(errors, []);
  await page.close();
});

test('hats sit over the letters they name and move nothing', { skip: NO_HATS }, async () => {
  const { page, frame, errors } = await openPage();
  await frame.waitForFunction(() => document.querySelectorAll('.bv-hat .cl-hat svg').length > 100);
  const boxes = () => frame.evaluate(() => [...document.querySelectorAll('li[data-ref]')].map((li) => { const r = li.getBoundingClientRect(); return [li.dataset.ref, r.left, r.top, r.width, r.height]; }));
  const withHats = await boxes();

  const hats = await frame.evaluate(() => [...document.querySelectorAll('.bv-hat')].map((anchor) => {
    const a = anchor.getBoundingClientRect();
    const hat = anchor.querySelector('.cl-hat').getBoundingClientRect();
    const line = [...document.querySelectorAll('[data-ref]')].find((el) => el.dataset.ref === anchor.dataset.line && !el.classList.contains('bv-hat')).getBoundingClientRect();
    // A quarter of the way into the letter's box, well inside its height: the caret lands just before that letter.
    const caret = document.caretRangeFromPoint(a.left + a.width / 4, a.top + parseFloat(anchor.style.fontSize) * 0.6);
    return {
      names: anchor.dataset.char,
      under: caret ? caret.startContainer.data?.[caret.startOffset] : null,
      overLetter: Math.abs((hat.left + hat.width / 2) - (a.left + a.width / 2)) < 1,
      aboveLetter: hat.bottom <= a.top + parseFloat(anchor.style.fontSize) * 0.35 && hat.top >= a.top - parseFloat(anchor.style.fontSize) * 0.6,
      inLine: hat.left >= line.left - 1 && hat.right <= line.right + 1,
      drawn: hat.width > 1 && hat.height > 1,
    };
  }));
  assert.ok(hats.length > 100);
  assert.deepEqual(hats.filter((h) => h.under !== h.names || !h.overLetter || !h.aboveLetter || !h.inLine || !h.drawn), []);
  assert.ok(new Set(hats.map((h) => h.names.toLowerCase())).size > 10, 'hats are spread over many letters, as Cursorless allocates them');

  await page.click('#hats');
  await frame.waitForFunction(() => document.querySelectorAll('.bv-hat').length === 0);
  assert.deepEqual(await boxes(), withHats, 'no line moved when the hats came off');
  assert.equal(await frame.evaluate(() => window.BVPaper.size().pages), 2);
  await page.click('#hats');
  await frame.waitForFunction(() => document.querySelectorAll('.bv-hat').length > 100);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the open page follows the beads: its own edit, an edit made elsewhere, and one that crosses a draft', { skip: NO_BROWSER }, async () => {
  const { page, frame, errors } = await openPage();

  // Its own edit.
  const mine = 'experience[1].bullets[0]';
  await frame.click(`li[data-ref="${mine}"]`);
  await page.waitForFunction((t) => document.querySelector('#ed-text').value === t, fx.stores.bead('rb-1-0').description);
  await page.fill('#ed-text', 'Reworded in the page and saved from the page.');
  await page.click('#ed-save');
  await page.waitForFunction(() => /^Saved to rb-1-0\./.test(document.querySelector('#dk-msg').textContent));
  assert.equal(fx.stores.bead('rb-1-0').description, 'Reworded in the page and saved from the page.');
  await frame.waitForFunction((r) => [...document.querySelectorAll('li[data-ref]')].find((li) => li.dataset.ref === r).textContent.includes('Reworded in the page'), mine);

  // An edit made elsewhere: nobody touches the page, and it repaints.
  fx.stores.rewrite('rb-2-2', 'Rewritten by an agent, outside the page.');
  await frame.waitForFunction((r) => [...document.querySelectorAll('li[data-ref]')].find((li) => li.dataset.ref === r).textContent.includes('Rewritten by an agent'), 'experience[2].bullets[2]', { timeout: 15000 });

  // An edit made elsewhere while a draft is open: the page warns before anything is overwritten.
  const crossed = 'experience[0].bullets[1]';
  await frame.click(`li[data-ref="${crossed}"]`);
  await page.waitForFunction((t) => document.querySelector('#ed-text').value === t, fx.stores.bead('rb-0-1').description);
  await page.fill('#ed-text', 'My draft.');
  fx.stores.rewrite('rb-0-1', 'Their wording, saved first.');
  await page.waitForFunction(() => /This bead changed since you loaded it\. It now reads: Their wording, saved first\./.test(document.querySelector('#dk-warn').textContent), null, { timeout: 15000 });
  assert.equal(await page.inputValue('#ed-text'), 'My draft.', 'the draft is not lost');
  const refused = page.waitForResponse((r) => r.url().endsWith('/api/edit') && r.status() === 409);
  await page.click('#ed-save');
  await refused;
  assert.equal(fx.stores.bead('rb-0-1').description, 'Their wording, saved first.');
  await page.click('#cf-over');
  await page.waitForFunction(() => /^Saved to rb-0-1\./.test(document.querySelector('#dk-msg').textContent));
  assert.equal(fx.stores.bead('rb-0-1').description, 'My draft.');
  assert.equal(await textOf(frame, mine), 'Reworded in the page and saved from the page.');
  assert.deepEqual(errors, []);
  await page.close();
});
