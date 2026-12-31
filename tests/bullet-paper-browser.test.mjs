// tests/bullet-paper-browser.test.mjs — the paper view, in a real browser.
//
// What only a browser can show:
//   - the sheets on screen break where the printed PDF breaks, bullet for bullet;
//   - Cursorless hats are drawn over the letters they name, and drawing them
//     moves no line and no page break;
//   - the open page follows a bead: an edit made in it, one made behind its
//     back, and one made behind its back while a draft is open;
//   - the open page tells its server what its reader has selected and has on
//     screen, and a save made through the page's tool lands in the open page in
//     place: no document reloads, and the reader's place, selected line and
//     unsaved wording are as they were;
//   - a page whose server was restarted reloads itself onto the new one, and
//     waits for its reader instead when a reload would lose unsaved wording;
//   - on a wide window the menus and the editor sit beside the paper, which
//     then has the window's whole height, and a whole sheet can be fitted in.
//
// The stores are in memory (tests/helpers/fake-bead-store.mjs) and the résumé
// is made up; no real bead store is read or written.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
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
let token;
let stop;
let base;

before(async () => {
  if (NO_BROWSER) return;
  browser = await chromium.launch({ headless: true });
  ({ server, token, stop } = bulletServer(fx.payloadPath, { about: 'testing', keys: [] }));
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await browser?.close();
  stop?.();
  server?.close();
  useStoreRunner();
  rmSync(fx.dir, { recursive: true, force: true });
});

const payloadOnDisk = () => JSON.parse(readFileSync(fx.payloadPath, 'utf8'));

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

async function openPage({ view = 'paper', viewport = { width: 1500, height: 1000 } } = {}) {
  const page = await browser.newPage({ viewport });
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

test('a save made through the tool lands in the open page in place, and the page says where its reader is', { skip: NO_BROWSER }, async () => {
  const { page, frame, errors } = await openPage();
  const look = async () => (await fetch(`${base}/api/look`)).json();
  const set = (field, text, hash) => fetch(`${base}/api/set`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lavish-token': token }, body: JSON.stringify({ field, text, base: hash }) });
  const until = async (what, ok) => {
    for (let n = 0; n < 100; n += 1) {
      const seen = await look();
      if (ok(seen)) return seen;
      await new Promise((next) => { setTimeout(next, 100); });
    }
    throw new Error(`the page never reported ${what}`);
  };

  // The reader picks a line on the second sheet, scrolls a little further, and starts a wording they do not save.
  const mine = 'experience[4].bullets[4]';
  await frame.click(`li[data-ref="${mine}"]`);
  await page.waitForFunction((t) => document.querySelector('#ed-text').value === t, fx.stores.bead('rb-4-4').description);
  await page.fill('#ed-text', 'A wording I have not saved.');
  await page.evaluate(() => { const pane = document.querySelector('#paperwrap'); pane.scrollTop += 90; pane.scrollLeft += 60; });
  const place = () => page.evaluate(() => { const pane = document.querySelector('#paperwrap'); return [pane.scrollLeft, pane.scrollTop]; });
  const at = await place();
  assert.ok(at[0] > 0 && at[1] > 0, 'the reader is somewhere a reload would not put them back');

  // What the page tells its server, held to what is measurably inside the pane.
  const boxes = await page.evaluate(() => {
    const pane = document.querySelector('#paperwrap').getBoundingClientRect();
    const inner = document.querySelector('#paper');
    const z = inner.getBoundingClientRect().width / inner.offsetWidth;
    const o = inner.getBoundingClientRect();
    return [...inner.contentDocument.querySelectorAll('li[data-ref^="experience["]')].map((li) => {
      const pieces = [...li.getClientRects()].map((r) => ({ l: o.left + r.left * z, t: o.top + r.top * z, r: o.left + r.right * z, b: o.top + r.bottom * z }));
      const inside = (q) => q.l >= pane.left && q.r <= pane.left + pane.width && q.t >= pane.top && q.b <= pane.top + pane.height;
      const outside = (q) => q.r <= pane.left || q.l >= pane.left + pane.width || q.b <= pane.top || q.t >= pane.top + pane.height;
      return [li.dataset.ref, pieces.every(inside) ? 'in' : pieces.every(outside) ? 'out' : 'part'];
    });
  });
  const whollyIn = boxes.filter(([, where]) => where === 'in').map(([ref]) => ref);
  const whollyOut = boxes.filter(([, where]) => where === 'out').map(([ref]) => ref);
  assert.ok(whollyIn.includes(mine) && whollyIn.length > 3 && whollyOut.length > 3, 'some lines are on screen and some are not');
  const seen = await until('the selected line, its draft and this scroll position', (v) => v.open && v.selected?.field === mine && v.selected.draft === 'A wording I have not saved.'
    && whollyIn.every((ref) => v.visible.some((f) => f.field === ref)) && !whollyOut.some((ref) => v.visible.some((f) => f.field === ref)));
  assert.deepEqual([seen.view, seen.sheets, seen.selected.bead, seen.selected.line], ['paper', 2, 'rb-4-4', 29]);
  assert.deepEqual(seen.visible.map((f) => f.line), [...seen.visible.map((f) => f.line)].sort((a, b) => a - b), 'in reading order');
  assert.ok(seen.visible.every((f) => f.hash && f.page === 2), 'each with the hash a save must name and the sheet it is on');
  assert.ok(seen.fields.some((f) => f.field === 'experience[4].period' && f.home === 'payload'), 'the heading of the job on screen is there as fields');

  // Text the reader highlights is reported with the line it is in.
  await frame.evaluate((ref) => {
    const text = [...document.querySelectorAll('li[data-ref]')].find((li) => li.dataset.ref === ref).firstChild;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 5);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, 'experience[4].bullets[3]');
  const marked = await until('the highlighted text', (v) => v.marked);
  assert.deepEqual(marked.marked, { ref: 'experience[4].bullets[3]', text: fx.stores.bead('rb-4-3').description.slice(0, 5) });
  await frame.evaluate(() => getSelection().removeAllRanges());

  // From here on, neither document may load again: a mark on each would not survive it.
  await page.evaluate(() => { window.sameDocument = true; });
  await frame.evaluate(() => { window.sameDocument = true; });
  let loads = 0;
  page.on('framenavigated', () => { loads += 1; });
  const unmoved = async (after) => {
    assert.deepEqual(await place(), at, `the reader's place, after ${after}`);
    assert.deepEqual([await page.evaluate(() => window.sameDocument), await frame.evaluate(() => window.sameDocument), loads], [true, true, 0], `no document loaded again, after ${after}`);
    assert.deepEqual(await frame.evaluate(() => [...document.querySelectorAll('.bv-sel')].map((el) => el.dataset.ref)), [mine], `the selected line, after ${after}`);
    assert.equal(await page.evaluate(() => document.querySelector('#dk-id').textContent), 'Line 29', `the editor's line, after ${after}`);
    assert.equal(await page.inputValue('#ed-text'), 'A wording I have not saved.', `the unsaved wording, after ${after}`);
  };

  // A bullet on screen, saved through the tool: the page is told as it happens and swaps that one line.
  const other = seen.visible.find((f) => f.field === 'experience[4].bullets[2]');
  const pulsed = page.waitForResponse((r) => r.url().includes('/api/pulse') && r.status() === 200);
  assert.equal((await set(other.field, 'Reworded by an agent through the page\'s tool.', other.hash)).status, 200);
  assert.equal((await (await pulsed).json()).rev, seen.rev + 1, 'the pulse the page held open is what tells it');
  await frame.waitForFunction((r) => [...document.querySelectorAll('li[data-ref]')].find((li) => li.dataset.ref === r).textContent.includes('Reworded by an agent through'), other.field);
  await unmoved('a bullet was saved');

  // A job's dates are outside every tagged element: the whole sheets' content is replaced, still in place.
  const period = seen.fields.find((f) => f.field === 'experience[4].period');
  assert.equal((await set(period.field, '2031 to 2032', period.hash)).status, 200);
  await frame.waitForFunction(() => [...document.querySelectorAll('.job-period')].some((el) => el.textContent === '2031 to 2032'));
  // The lines are new elements now; the layout settles a moment after they land.
  await frame.waitForFunction((r) => document.querySelector('.bv-sel')?.dataset.ref === r && document.body.dataset.pages === '2', mine);
  await unmoved('a job\'s dates were saved');
  assert.equal(payloadOnDisk().experience[4].period, '2031 to 2032');

  // The About box follows the tool too.
  assert.equal((await set('about', 'vitest')).status, 200);
  await page.waitForFunction(() => document.querySelector('#about').value === 'vitest');
  await unmoved('the subject was set');

  // The selected line itself, saved under the reader's unsaved wording: nothing is lost, and the page says the bead moved.
  const own = (await look()).selected;
  assert.equal((await set('selected', 'The agent reworded the line the reader is on.', own.hash)).status, 200);
  await page.waitForFunction(() => /This bead changed since you loaded it\. It now reads: The agent reworded the line the reader is on\./.test(document.querySelector('#dk-warn').textContent));
  await unmoved('the selected line was saved by someone else');
  assert.equal(fx.stores.bead('rb-4-4').description, 'The agent reworded the line the reader is on.');
  assert.ok(!fx.stores.calls.some(([, cmd]) => cmd === 'label'), 'and none of it touched a label');
  assert.deepEqual(errors, []);
  await page.close();
});

test('when its server is restarted the open page reloads itself, unless that would lose unsaved wording', { skip: NO_BROWSER }, async () => {
  // A server of its own, so that restarting it is nobody else's business.
  let own = bulletServer(fx.payloadPath, { keys: [] });
  await new Promise((ok) => { own.server.listen(0, '127.0.0.1', ok); });
  const { port } = own.server.address();
  const restart = async () => {
    own.stop();
    own.server.close();
    own.server.closeAllConnections();
    own = bulletServer(fx.payloadPath, { keys: [] });
    await new Promise((ok) => { own.server.listen(port, '127.0.0.1', ok); });
  };
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => document.querySelector('#dk-bead').textContent.length > 0);
    return page;
  };
  try {
    // The restarted server has a new token; a page left on the old one could save nothing.
    const idle = await open();
    await restart();
    await idle.waitForFunction((token) => LIVE.token === token, own.token, { timeout: 15000 });
    await idle.waitForFunction(() => document.querySelector('#dk-bead').textContent.length > 0);
    await idle.close();

    const busy = await open();
    await busy.fill('#ed-text', 'A wording I have not saved.');
    await busy.evaluate(() => { window.sameDocument = true; });
    await restart();
    await busy.waitForFunction(() => document.querySelector('#dk-msg').textContent === 'The page was restarted. Copy your unsaved wording, then reload.', null, { timeout: 15000 });
    assert.deepEqual([await busy.evaluate(() => window.sameDocument), await busy.inputValue('#ed-text')], [true, 'A wording I have not saved.']);
    await busy.close();
  } finally {
    own.stop();
    own.server.close();
    own.server.closeAllConnections();
  }
});

test('on a wide window the menus and the editor sit beside the paper, which gets the whole height', { skip: NO_BROWSER }, async () => {
  const wide = { width: 1728, height: 1080 };
  const { page, frame, errors } = await openPage({ viewport: wide });
  const boxes = () => page.evaluate(() => Object.fromEntries(['#paperwrap', 'header', '#dock', '#ed-text', '#ed-save'].map((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return [sel, { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }];
  })));
  const side = () => page.evaluate(() => [document.body.classList.contains('side'), document.querySelector('#side').textContent, localStorage.bvSide ?? null]);
  const lineInPane = (ref) => page.evaluate((r) => {
    const pane = document.querySelector('#paperwrap').getBoundingClientRect();
    const inner = document.querySelector('#paper');
    const z = inner.getBoundingClientRect().width / inner.offsetWidth;
    const li = [...inner.contentDocument.querySelectorAll('li[data-ref]')].find((el) => el.dataset.ref === r).getBoundingClientRect();
    const o = inner.getBoundingClientRect();
    return o.top + li.top * z >= pane.top && o.top + li.bottom * z <= pane.bottom && o.left + li.left * z >= pane.left;
  }, ref);
  const mine = 'experience[4].bullets[4]';
  await frame.click(`li[data-ref="${mine}"]`);
  await page.waitForFunction(() => document.querySelector('#dk-id').textContent === 'Line 29');

  // Nobody has chosen yet, and the window is far wider than it is tall: the panels take a column at the side.
  assert.deepEqual(await side(), [true, 'Side panels on', null]);
  const beside = await boxes();
  assert.deepEqual([beside['#paperwrap'].top, beside['#paperwrap'].bottom, beside['#paperwrap'].left], [0, wide.height, 0], 'the paper has the window from top to bottom');
  for (const panel of ['header', '#dock']) {
    assert.ok(beside[panel].left >= beside['#paperwrap'].right, `${panel} starts where the paper's pane ends`);
    assert.equal(beside[panel].right, wide.width);
  }
  assert.ok(beside.header.bottom <= beside['#dock'].top && beside['#dock'].bottom === wide.height, 'the menus above the editor, in one column');
  const column = wide.width - beside['#dock'].left;
  assert.ok(column >= 340 && column <= 440, `a column of ${column}px leaves the paper most of the width`);
  for (const control of ['#ed-text', '#ed-save']) {
    assert.ok(beside[control].left >= beside['#dock'].left && beside[control].right <= wide.width && beside[control].bottom <= wide.height, `${control} is inside the column and on screen`);
  }
  assert.ok(beside['#ed-text'].bottom - beside['#ed-text'].top >= 120, 'the editor is tall enough to read a bullet in a narrow column');
  assert.ok(await lineInPane(mine), 'the selected line is in the pane');

  // A whole sheet fits the pane: nothing of the page is below the fold.
  await page.click('[data-zoom="page"]');
  const whole = await page.evaluate(() => {
    const pane = document.querySelector('#paperwrap');
    const inner = document.querySelector('#paper');
    const z = inner.getBoundingClientRect().width / inner.offsetWidth;
    const sheet = inner.contentDocument.querySelector('.bv-sheet').getBoundingClientRect();
    return { scrolls: pane.scrollHeight > pane.clientHeight, sheet: sheet.height * z, pane: pane.clientHeight, label: document.querySelector('#zoom').textContent };
  });
  assert.ok(!whole.scrolls && whole.sheet <= whole.pane && whole.sheet > whole.pane * 0.85, `a sheet ${Math.round(whole.sheet)}px tall in a pane of ${whole.pane}px`);
  assert.match(whole.label, /^\d\d%$/);
  await page.click('[data-zoom="fit"]');

  // The reader puts the panels back above and below, and the page keeps to that.
  await page.click('#side');
  assert.deepEqual(await side(), [false, 'Side panels off', 'off']);
  const stacked = await boxes();
  assert.ok(stacked.header.left === 0 && stacked.header.right === wide.width && stacked['#dock'].right === wide.width, 'the panels span the window again');
  assert.ok(stacked['#paperwrap'].top >= stacked.header.bottom && stacked['#paperwrap'].bottom <= stacked['#dock'].top, 'the paper is between them');
  assert.ok(beside['#paperwrap'].bottom - beside['#paperwrap'].top > (stacked['#paperwrap'].bottom - stacked['#paperwrap'].top) * 1.3, 'beside, the paper had at least a third more height');
  assert.ok(await lineInPane(mine), 'the selected line is still in the pane');
  assert.equal(await page.evaluate(() => document.querySelector('#pages').textContent), ' · 2 pages');
  await page.keyboard.press('s');
  assert.deepEqual(await side(), [true, 'Side panels on', 'on']);

  // With no choice made, the layout follows the window: a tall or narrow one keeps the panels above and below.
  await page.evaluate(() => { delete localStorage.bvSide; });
  await page.setViewportSize({ width: 1000, height: 1300 });
  await page.waitForFunction(() => !document.body.classList.contains('side'));
  await page.setViewportSize(wide);
  await page.waitForFunction(() => document.body.classList.contains('side'));
  assert.deepEqual(errors, []);
  await page.close();
});
