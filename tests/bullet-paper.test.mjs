// tests/bullet-paper.test.mjs — the pieces under the live bullet page, one at a time.
//
// lib/bullet-paper.mjs turns a built résumé into the sheets it prints on;
// lib/bullet-live.mjs reads its lines from the beads, flags them with the
// repo's existing checks and saves a rewording. tests/bullet-live-edit.test.mjs
// follows an edit through the server; these pin each rule on its own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutMatcher, findLine, lineFlags, liveLines, oneLine, saveLine } from '../lib/bullet-live.mjs';
import { paperDoc, printCss } from '../lib/bullet-paper.mjs';
import { beadIndex } from '../payload-beads.mjs';
import { hashOf, useStoreRunner } from '../resume-beads.mjs';
import { fakeStores } from './helpers/fake-bead-store.mjs';

const BULLET = 'experience[0].bullets[0]';

test('printCss reads a stylesheet as the printer does', () => {
  const css = printCss(`
    a { x: 1 }
    /* padding set outside @media print { has no effect */
    @media print { .p { y: 2 } @media (min-width: 1px) { .q { z: 3 } } }
    @media screen { .s { w: 4 } }
    @media (max-width: 5px) { .m { v: 5 } }
    @media screen, print { .b { u: 6 } }
    @media not print { .n { t: 7 } }
  `);
  assert.match(css, /a \{ x: 1 \}/);
  assert.match(css, /^\s*\.p \{ y: 2 \} @media \(min-width: 1px\) \{ \.q \{ z: 3 \} \}/m, 'a print block is unwrapped, what it holds is kept');
  assert.doesNotMatch(css, /\.s \{/, 'screen-only rules do not print');
  assert.match(css, /@media \(max-width: 5px\) \{ \.m \{ v: 5 \} \}/, 'a query about size, not medium, still applies');
  assert.match(css, /^\s*\.b \{ u: 6 \}/m);
  assert.match(css, /@media not print \{ \.n \{ t: 7 \} \}/);
  assert.doesNotMatch(css, /has no effect/);
});

const DOC = '<html><head><meta name="htmx-config" content=\'{}\'><script src="htmx.min.js"></script><style>@media screen { body { padding-right: 260px; } } @media print { .lv-chip { display: none !important; } }</style></head><body hx-headers="{}"><div class="page"><li data-ref="experience[0].bullets[0]">One.</li></div><div id="lv-poll" hx-get="/poll?v=a&s=b" hx-trigger="every 4s"></div></body></html>';

test('paperDoc puts the document on sheets of the stated paper', () => {
  const letter = paperDoc(DOC, { format: 'letter' });
  assert.match(letter, /--bv-pw: 8\.5in; --bv-ph: 11in;/);
  assert.match(letter, /<body hx-headers="\{\}"><div id="bv-stage"><div id="bv-bg"><\/div><div id="bv-sheets"><div class="page">/);
  assert.match(letter, /\.lv-chip \{ display: none !important; \}/);
  assert.doesNotMatch(letter, /padding-right: 260px/);
  assert.match(paperDoc(DOC, { format: 'a4' }), /--bv-pw: 210mm; --bv-ph: 297mm;/);
  assert.throws(() => paperDoc(DOC, { format: 'legal' }), /unknown page format legal/);
});

test('a live paper keeps its poller and may load hats; a static copy does neither', () => {
  const live = paperDoc(DOC, { embed: true });
  assert.match(live, /<script src="htmx\.min\.js">/);
  assert.match(live, /id="lv-poll"/);
  assert.match(live, /"embed":true/);
  const copy = paperDoc(DOC, { embed: true, live: false });
  assert.doesNotMatch(copy, /<script src="htmx|id="lv-poll"|htmx-config/);
  assert.match(copy, /"embed":false/);
});

test('aboutMatcher matches a subject by word start, across text, title and labels', () => {
  const testing = aboutMatcher('testing');
  for (const yes of ['Wrote tests for the scheduler', 'ApprovalTests co-author', 'Tested on real Postgres', 'CI test stage']) assert.equal(testing(yes), true, yes);
  for (const no of ['Shipped the latest release', 'Won a contest', 'QA lead']) assert.equal(testing(no), false, no);
  assert.equal(testing('Rebuilt onboarding', 'Test migration'), true, 'the bead title counts');
  assert.equal(testing('Rebuilt onboarding', null, ['topic:testing']), true, 'labels count');
  assert.equal(testing('Moved Jest suites to Vitest'), false, 'a word start, not any run of letters');
  assert.equal(aboutMatcher('testing postgres')('Wrote tests'), false, 'words side by side must all match');
  assert.equal(aboutMatcher('testing postgres')('Property tests on Postgres'), true);
  assert.equal(aboutMatcher('testing, vitest')('Moved Jest suites to Vitest'), true, 'a comma starts an alternative');
  assert.equal(aboutMatcher('')('anything'), true);
  assert.equal(aboutMatcher('c++')('Wrote C++ bindings'), true, 'a word is matched as written, not as a pattern');
});

test('lineFlags reports the bullet shape rules and the voice rules', () => {
  assert.deepEqual(lineFlags(BULLET, 'Cut the CI test stage from 18 minutes to 6.'), []);
  assert.deepEqual(lineFlags(BULLET, 'position: Engineer\ncompany: Northwind').map((f) => f.check), ['shape']);
  assert.deepEqual(lineFlags(BULLET, 'Spearheaded a best practices guild.').map((f) => f.problem), ['stock phrase "spearheaded"', 'stock phrase "best practices"']);
  assert.deepEqual(lineFlags(BULLET, 'Cut build time 60\u2013 70%.').map((f) => f.problem), ['bullet contains an em dash or en dash; reword without one'], 'a dash is reported once, not by both checks');
  assert.deepEqual(lineFlags('summary', 'Engineer who builds and tests web platforms'), [], 'a summary is not held to the bullet shape');
});

test('lineFlags traces numbers to cv.md only when there is a cv.md to trace them to', () => {
  const source = '# CV\n- Cut the CI test stage from 18 minutes to 6.\n- I led a best practices guild.';
  assert.deepEqual(lineFlags(BULLET, 'Cut the CI test stage from 18 minutes to 6.', { source }), []);
  assert.deepEqual(lineFlags(BULLET, 'Cut the CI test stage by 70% for 300 engineers.', { source }).map((f) => f.problem), ['number 70% is not in cv.md', 'number 300 engineers is not in cv.md']);
  assert.deepEqual(lineFlags(BULLET, 'Cut the CI test stage by 70% for 300 engineers.'), []);
  assert.deepEqual(lineFlags(BULLET, 'Led a best practices guild.', { source }), [], "a phrase the candidate's own CV uses is theirs");
});

test('oneLine keeps a bullet to one line', () => {
  assert.equal(oneLine('  Built it.\r\n  Shipped it. \n'), 'Built it. Shipped it.');
});

function resume({ summary }) {
  const text = 'Built a contract test suite for the billing API.';
  const stores = fakeStores({
    resume_bullets: [{ id: 'rb-1', title: 'Billing', description: text, labels: [`confirmed:${hashOf(text)}`, 'confirmed:0123456789ab'] }],
    career: [{ id: 'career-1', title: 'Summary', description: summary }],
    employment: [{ id: 'employment-1', title: 'Northwind frame', description: 'workExperience:\n  - position: Engineer\n    company: Northwind' }],
  });
  useStoreRunner(stores.run);
  const payload = { summary: 'Engineer.', experience: [{ company: 'Northwind', role: 'Engineer', bullets: [text, 'An unbound line.', 'A line bound to a frame.'] }] };
  const side = { version: 1, bindings: { summary: { bead: 'career-1' }, [BULLET]: { bead: 'rb-1' }, 'experience[0].bullets[2]': { bead: 'employment-1' }, 'experience[0].bullets[3]': { bead: 'rb-gone' } } };
  const lines = [{ ref: 'summary', where: 'Summary', source: payload.summary }, ...payload.experience[0].bullets.map((source, j) => ({ ref: `experience[0].bullets[${j}]`, where: 'Northwind', source }))];
  return { stores, text, lines: liveLines({ payload, side, idx: beadIndex() }, { lines }) };
}

test('a line is editable when its bead holds it as one plain line of text', () => {
  const plain = resume({ summary: 'Engineer who tests what they build.' });
  assert.deepEqual(plain.lines.map((l) => l.editable), [true, true, false, false]);
  assert.equal(plain.lines[0].text, 'Engineer who tests what they build.', 'the editor loads the bead, not the payload copy');
  assert.match(plain.lines[2].why, /no bead is bound/);
  assert.match(plain.lines[3].why, /does not hold this line as one plain line/);
  assert.equal(findLine(plain.lines, 'rb-1').ref, BULLET);
  assert.equal(findLine(plain.lines, '1').ref, BULLET);
  assert.equal(findLine(plain.lines, 'Summary').ref, 'summary');
  assert.throws(() => findLine(plain.lines, 'rb-nope'), /no line "rb-nope"/);

  const framed = resume({ summary: 'careerSummary:\n  - title: Experience\n    text: Engineer who tests what they build.' });
  assert.equal(framed.lines[0].editable, false);
  assert.match(framed.lines[0].why, /resume-yaml\.mjs/);
  useStoreRunner();
});

test('saveLine writes only when it has something new to say and knows what it replaces', () => {
  const { stores, text, lines } = resume({ summary: 'Engineer.' });
  const line = lines[1];
  assert.throws(() => saveLine(lines[2], 'New.', { force: true }), /no bead is bound/);
  assert.throws(() => saveLine(line, '   ', { base: line.hash }), /empty text/);
  assert.throws(() => saveLine(line, 'New.'), /names the text it was made from/);
  assert.deepEqual(saveLine(line, `${text}\n`, { base: line.hash }), { saved: false, same: true });
  assert.deepEqual(saveLine(line, 'New.', { base: 'ffffffffffff' }), { saved: false, conflict: { hash: line.hash, text } });
  assert.deepEqual(stores.writes(), []);

  const saved = saveLine(line, 'New.', { base: line.hash });
  assert.deepEqual([saved.saved, saved.lapsed, saved.now.status], [true, true, 'STALE']);
  assert.deepEqual(stores.writes(), [['resume_bullets', 'update', 'rb-1', '-d', 'New.']]);
  useStoreRunner();
});

test('going back to a wording a person confirmed is confirmed again, by their label, not by the save', () => {
  const { stores, text, lines } = resume({ summary: 'Engineer.' });
  stores.rewrite('rb-1', 'A later wording.');
  useStoreRunner(stores.run);
  const later = { ...lines[1], text: 'A later wording.', hash: hashOf('A later wording.'), status: 'STALE' };
  const back = saveLine(later, text, { base: later.hash });
  assert.deepEqual([back.now.status, back.lapsed], ['CONFIRMED', false]);
  assert.ok(!stores.calls.some(([, cmd]) => cmd === 'label'));
  useStoreRunner();
});
