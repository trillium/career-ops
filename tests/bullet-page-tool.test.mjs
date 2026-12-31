// tests/bullet-page-tool.test.mjs — the open page's own tool: where the reader is, and saving a field.
//
// bullet-versions.mjs serves a résumé a person reads while an agent rewords
// it. The agent needs two things from the page itself: which line the person
// has selected and what is on their screen, and a way to save any text the
// page shows to the place that text lives. These tests follow both through the
// server (the page's reports in, the tool's answers out) and through the
// `page` command, and hold every save to the rules a line's save already has.
//
// The stores are tests/helpers/fake-bead-store.mjs, in memory. Nothing here
// reaches a real bead store, and the résumé is made up.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { bulletServer, main, pageFilePath, writePageFile } from '../bullet-versions.mjs';
import { findField } from '../lib/bullet-fields.mjs';
import { hashOf, useStoreRunner } from '../resume-beads.mjs';
import { fixtureResume } from './helpers/fake-bead-store.mjs';

// Two jobs, each with a frame bead; the résumé bead lists them in the reverse of the payload file's order.
const fx = fixtureResume({ framed: true });
// Pinned so the template, profile and cv.md lookups stay inside the fixture folder.
process.env.CAREER_OPS_ROOT = fx.dir;
useStoreRunner(fx.stores.run);

let base;
let token;
let server;
let stop;

before(async () => {
  ({ server, token, stop } = bulletServer(fx.payloadPath, { resumeId: 'resume-1', about: 'testing', keys: [] }));
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  stop();
  server.close();
  useStoreRunner();
  rmSync(fx.dir, { recursive: true, force: true });
});

const get = async (path) => (await fetch(base + path)).json();
const post = (path, body, headers = { 'x-lavish-token': token }) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const fields = async () => (await get('/api/fields')).fields;
const field = async (name) => (await fields()).find((f) => f.field === name);
const set = (name, text, more = {}) => post('/api/set', { field: name, text, ...more });
/** What a copy of the page reports when a person moves in it. */
const tell = (page, look, user = true) => post('/api/look', { page, user, look: { view: 'paper', sheets: 1, zoom: 80, about: 'testing', draft: null, marked: null, visible: [], ...look } });
const payloadOnDisk = () => JSON.parse(readFileSync(fx.payloadPath, 'utf8'));
async function quiet(fn) {
  const out = [];
  const real = { log: console.log, error: console.error };
  console.log = (...a) => out.push(a.join(' '));
  console.error = (...a) => out.push(a.join(' '));
  try { return { code: await fn(), out: out.join('\n') }; } finally { Object.assign(console, real); }
}

test('every text the page shows is a field, named by where the page shows it, with the home it is read from', async () => {
  const all = await fields();
  const home = (name) => { const f = all.find((x) => x.field === name); return f && [f.home, f.bead ?? f.path, f.text]; };
  // The page's first job is the manifest's first, which is the file's second.
  assert.deepEqual(home('experience[0].role'), ['bead', 'job-1', 'Staff Engineer 1']);
  assert.deepEqual(home('experience[0].company'), ['bead', 'job-1', 'Fabrikam Labs']);
  assert.deepEqual(home('experience[0].period'), ['payload', 'experience[1].period', '2014 to 2016']);
  assert.deepEqual(home('experience[0].bullets[0]'), ['bead', 'rb-1-0', fx.stores.bead('rb-1-0').description]);
  assert.deepEqual(home('candidate.title'), ['bead', 'header-1', 'Software Engineer · Test Lead']);
  assert.deepEqual(home('candidate.github.url'), ['bead', 'header-1', 'https://github.com/alex-example']);
  assert.deepEqual(home('summary'), ['bead', 'summary-1', fx.payload.summary]);
  assert.deepEqual(home('skills[0].items[1]'), ['payload', 'skills[0].items[1]', 'Playwright']);
  assert.ok(all.every((f) => f.editable), 'nothing in this résumé is out of reach');

  // A bead-held field carries its bead's hash: one bead, one base, whichever of its fields is saved.
  const frame = hashOf(fx.stores.bead('job-1').description);
  assert.deepEqual(['role', 'company', 'location'].map((k) => all.find((f) => f.field === `experience[0].${k}`).hash), [frame, frame, frame]);
  assert.deepEqual(all.filter((f) => f.line !== undefined).map((f) => f.line), [0, 1, 2, 3, 4, 5, 6], 'the lines keep the numbers the page shows');
  assert.throws(() => findField(all, 'job-1'), /bead job-1 holds 3 fields \(experience\[0\]\.company, experience\[0\]\.role, experience\[0\]\.location\): name one/);
});

test('the page says where its reader is, and the tool reads it back as lines and fields with their hashes', async () => {
  assert.deepEqual(await get('/api/look'), { open: false, copies: 0, rev: 0, about: 'testing', selected: null, visible: [], fields: [] });
  assert.equal((await tell('desk', { selected: 'summary' }).then(() => post('/api/look', { page: 'x', look: {} }, {}))).status, 403, 'a report without the page token is refused');

  await tell('desk', {
    selected: 'experience[0].bullets[1]',
    draft: 'A wording still being typed.',
    marked: { ref: 'experience[0].bullets[0]', text: 'four-person team' },
    visible: [{ ref: 'candidate', page: 1 }, { ref: 'experience[0]#frame', page: 1 }, { ref: 'experience[0].bullets[0]', page: 1 }, { ref: 'experience[0].bullets[1]', page: 1 }],
  });
  const seen = await get('/api/look');
  assert.deepEqual(
    { open: seen.open, copies: seen.copies, view: seen.view, about: seen.about, zoom: seen.zoom, sheets: seen.sheets, marked: seen.marked },
    { open: true, copies: 1, view: 'paper', about: 'testing', zoom: 80, sheets: 1, marked: { ref: 'experience[0].bullets[0]', text: 'four-person team' } },
  );
  const text = fx.stores.bead('rb-1-1').description;
  assert.deepEqual(
    (({ line, field: name, bead, status, hash, editable, text: t, draft, about }) => ({ line, name, bead, status, hash, editable, t, draft, about }))(seen.selected),
    { line: 2, name: 'experience[0].bullets[1]', bead: 'rb-1-1', status: 'UNCONFIRMED', hash: hashOf(text), editable: true, t: text, draft: 'A wording still being typed.', about: true },
  );
  assert.deepEqual(seen.visible.map((f) => [f.line, f.field, f.page, f.bead]), [[1, 'experience[0].bullets[0]', 1, 'rb-1-0'], [2, 'experience[0].bullets[1]', 1, 'rb-1-1']]);
  // A tagged block that is not a line stands for the fields under it: the header's, and the job heading's without its bullets.
  assert.deepEqual(seen.fields.map((f) => f.field), [
    'candidate.name', 'candidate.title', 'candidate.email', 'candidate.location', 'candidate.github.url', 'candidate.github.display',
    'experience[0].company', 'experience[0].role', 'experience[0].location', 'experience[0].period',
  ]);

  // A second copy is open; the one a person last moved in is the one being read.
  await tell('phone', { selected: 'summary', view: 'versions', cards: ['v1', 'v2'] });
  const two = await get('/api/look');
  assert.deepEqual([two.copies, two.view, two.selected.field, two.cards], [2, 'versions', 'summary', ['v1', 'v2']]);
  await tell('phone', { selected: 'experience[1].bullets[0]' }, false);
  assert.equal((await get('/api/look')).selected.field, 'experience[1].bullets[0]', 'the same copy, repainted by a save');
  await tell('desk', { selected: 'experience[0].bullets[1]' }, false);
  assert.equal((await get('/api/look')).selected.field, 'experience[1].bullets[0]', 'a copy that only repainted does not take over');
  await tell('desk', { selected: 'experience[0].bullets[1]' });
  assert.equal((await get('/api/look')).selected.field, 'experience[0].bullets[1]');
});

test('a copy of the page that is no longer heard from is closed', async () => {
  const brief = bulletServer(fx.payloadPath, { resumeId: 'resume-1', keys: [], openMs: 150 });
  await new Promise((ok) => { brief.server.listen(0, '127.0.0.1', ok); });
  try {
    const at = `http://127.0.0.1:${brief.server.address().port}`;
    await fetch(`${at}/api/look`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lavish-token': brief.token }, body: JSON.stringify({ page: 'gone', user: true, look: { selected: 'summary' } }) });
    assert.equal((await (await fetch(`${at}/api/look`)).json()).open, true);
    await new Promise((ok) => { setTimeout(ok, 250); });
    assert.equal((await (await fetch(`${at}/api/look`)).json()).open, false);
  } finally {
    brief.stop();
    brief.server.close();
  }
});

test('a bullet set through the tool goes to its bead, and its confirmation is left to lapse', async () => {
  const was = await field('experience[1].bullets[0]');
  assert.deepEqual([was.bead, was.status], ['rb-0-0', 'CONFIRMED']);
  const labels = [...fx.stores.bead('rb-0-0').labels];
  const text = 'Built a contract test suite for the billing API, reworded through the tool.';
  const res = await set('experience[1].bullets[0]', text, { base: was.hash });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual(
    { saved: out.saved, field: out.field, home: out.home, bead: out.bead, lapsed: out.lapsed, status: out.now.status, hash: out.now.hash },
    { saved: true, field: 'experience[1].bullets[0]', home: 'bead', bead: 'rb-0-0', lapsed: true, status: 'STALE', hash: hashOf(text) },
  );
  assert.deepEqual(fx.stores.writes().at(-1), ['resume_bullets', 'update', 'rb-0-0', '-d', text]);
  assert.deepEqual(fx.stores.bead('rb-0-0').labels, labels);
});

test('a job heading set through the tool rewrites one line of the job\'s frame bead', async () => {
  const role = await field('experience[0].role');
  assert.equal(role.status, 'CONFIRMED');
  const out = await (await set('experience[0].role', 'Principal Engineer', { base: role.hash })).json();
  assert.deepEqual([out.saved, out.bead, out.lapsed, out.now.status], [true, 'job-1', true, 'STALE']);
  assert.equal(fx.stores.bead('job-1').description, 'workExperience:\n  - position: Principal Engineer\n    company: Fabrikam Labs\n    location: Remote\n');
  assert.equal(fx.stores.bead('job-0').description, 'workExperience:\n  - position: Staff Engineer 0\n    company: Northwind Tools\n    location: Remote\n', 'the other job is not touched');
  assert.equal((await field('experience[0].role')).text, 'Principal Engineer');

  // The bead moved on, so the hash read before that save no longer saves its other fields.
  const stale = await set('experience[0].company', 'Fabrikam', { base: role.hash });
  assert.equal(stale.status, 409);
  assert.deepEqual((await stale.json()).conflict, { hash: out.now.hash, text: 'Fabrikam Labs' });

  // A text YAML would read as something else is quoted, and still reads back as typed.
  const company = await (await set('experience[0].company', 'Fabrikam: Labs & Co', { base: out.now.hash })).json();
  assert.equal(company.saved, true);
  assert.match(fx.stores.bead('job-1').description, /^ {4}company: 'Fabrikam: Labs & Co'$/m);
  assert.equal((await field('experience[0].company')).text, 'Fabrikam: Labs & Co');
});

test('the header and a summary block are rewritten inside their beads, the rest of each bead kept', async () => {
  const title = await field('candidate.title');
  assert.equal((await (await set('candidate.title', 'Software Engineer · Quality Lead', { base: title.hash })).json()).saved, true);
  const email = await field('candidate.email');
  assert.notEqual(email.hash, title.hash, 'the header bead has a new hash after its first save');
  assert.equal((await (await set('candidate.email', 'alex@example.org', { base: email.hash })).json()).saved, true);
  const header = fx.stores.bead('header-1').description;
  assert.match(header, /^ {2}title:\n {4}- Software Engineer\n {4}- Quality Lead$/m);
  assert.match(header, /kind: email\n {6}label: alex@example\.org/);
  assert.match(header, /kind: github\n {6}label: github\.com\/alex-example\n {6}url: https:\/\/github\.com\/alex-example/, 'the contacts not named are as they were');
  assert.deepEqual([(await field('candidate.title')).text, (await field('candidate.email')).text], ['Software Engineer · Quality Lead', 'alex@example.org']);

  const summary = await field('summary');
  const text = 'Engineer who builds the tests a platform is released on.';
  const out = await (await set('summary', text, { base: summary.hash })).json();
  assert.deepEqual([out.saved, out.bead, out.flags], [true, 'summary-1', []]);
  assert.equal(fx.stores.bead('summary-1').description, `careerSummary:\n  - title: Experience\n    text: ${text}\n  - title: Focus\n    text: Test tooling\n`);
  assert.equal((await field('summary')).text, text);
});

test('a text only the payload file holds is saved to the file, at the place the page\'s order maps to', async () => {
  const before = readFileSync(fx.payloadPath, 'utf8');
  const period = await field('experience[0].period');
  const out = await (await set('experience[0].period', '2014 to 2017', { base: period.hash })).json();
  assert.deepEqual([out.saved, out.home, out.path], [true, 'payload', 'experience[1].period']);
  const disk = payloadOnDisk();
  assert.deepEqual(disk.experience.map((e) => e.period), ['2012 to 2014', '2014 to 2017'], 'the file\'s second job is the page\'s first');
  assert.deepEqual({ ...disk, experience: null }, { ...JSON.parse(before), experience: null });
  assert.equal(readFileSync(`${fx.payloadPath}.bak`, 'utf8'), before, 'the file as it was is kept beside it');
  assert.equal((await field('experience[0].period')).text, '2014 to 2017');

  const skill = await field('skills[0].items[1]');
  const refused = await set('skills[0].items[1]', 'Cypress', { base: period.hash });
  assert.equal(refused.status, 409);
  assert.equal(payloadOnDisk().skills[0].items[1], 'Playwright');
  assert.equal((await (await set('skills[0].items[1]', 'Cypress', { base: skill.hash })).json()).saved, true);
  assert.equal(payloadOnDisk().skills[0].items[1], 'Cypress');
});

test('a save over a field that changed since it was read is refused, whoever changed it, until the writer says so', async () => {
  const name = 'experience[1].bullets[2]';
  const read = await field(name);
  const theirs = 'Someone else reworded this line in the meantime.';
  fx.stores.rewrite('rb-0-2', theirs);
  const writes = fx.stores.writes().length;

  const refused = await set(name, 'My wording.', { base: read.hash });
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { saved: false, conflict: { hash: hashOf(theirs), text: theirs }, field: name });
  const noBase = await set(name, 'My wording.');
  assert.equal(noBase.status, 400);
  assert.match(await noBase.text(), /a save names the text it was made from/);
  assert.equal((await post('/api/set', { field: name, text: 'My wording.', base: read.hash, force: true }, {})).status, 403, 'and never without the page token');
  assert.equal(fx.stores.writes().length, writes);
  assert.equal(fx.stores.bead('rb-0-2').description, theirs);

  assert.equal((await (await set(name, 'My wording.', { base: read.hash, force: true })).json()).saved, true);
  assert.equal(fx.stores.bead('rb-0-2').description, 'My wording.');
  assert.deepEqual(await (await set(name, 'My wording.', { base: hashOf('My wording.') })).json(), { saved: false, same: true, field: name });
});

test('a save through the tool answers every open copy at once, and the paper takes the change without reloading', async () => {
  const paper = await (await fetch(`${base}/paper`)).text();
  const shown = /\/poll\?v=(\w+)&(?:amp;)?s=(\w+)/.exec(paper);
  const poll = () => fetch(`${base}/poll?v=${shown[1]}&s=${shown[2]}`);
  assert.equal((await poll()).status, 204, 'nothing has changed yet');
  // A copy's first pulse names no server, so it is answered at once with the one it reached.
  const { rev, boot } = await get('/api/pulse?page=desk');
  let answered = null;
  const held = fetch(`${base}/api/pulse?page=desk&rev=${rev}&boot=${boot}`).then(async (r) => { answered = await r.json(); });
  await new Promise((ok) => { setTimeout(ok, 150); });
  assert.equal(answered, null, 'with nothing saved, the pulse is held open');

  // A bullet: the tagged element comes back alone.
  const line = await field('experience[0].bullets[2]');
  const text = 'Replaced a nightly cron pipeline, reworded while the page was open.';
  const began = Date.now();
  assert.equal((await set('experience[0].bullets[2]', text, { base: line.hash })).status, 200);
  await held;
  assert.ok(Date.now() - began < 1000, 'the open copy hears of the save as it happens, not at its next timed poll');
  assert.deepEqual(answered, { rev: rev + 1, boot, about: 'testing' });
  const swap = await poll();
  assert.equal(swap.status, 200);
  assert.equal(swap.headers.get('hx-refresh'), null);
  const body = await swap.text();
  assert.match(body, /<li hx-swap-oob="outerHTML" id="it-experience-0-bullets-2"/);
  assert.ok(body.includes(text));

  // A job's dates sit outside every tagged element, so no tagged element changes with them: the paper was told
  // nothing, or to reload when a line changed too. Its sheets take the new body instead.
  const next = /\/poll\?v=(\w+)&(?:amp;)?s=(\w+)/.exec(body);
  const period = await field('experience[1].period');
  assert.equal((await set('experience[1].period', '2012 to 2015', { base: period.hash })).status, 200);
  const whole = await fetch(`${base}/poll?v=${next[1]}&s=${next[2]}`);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('hx-refresh'), null, 'no reload is asked for');
  const sheets = await whole.text();
  assert.match(sheets, /^<div id="bv-sheets" hx-swap-oob="innerHTML">/);
  assert.ok(sheets.includes('2012 to 2015') && sheets.includes(text) && sheets.includes('id="lv-poll"'), 'the new body, with the poller that asks for what comes next');
  assert.doesNotMatch(sheets, /<script|<html|<head/);
});

test('the About box is the page\'s own field: set through the tool, every open copy is told', async () => {
  const { rev, boot } = await get('/api/pulse?page=desk');
  const held = fetch(`${base}/api/pulse?page=desk&rev=${rev}&boot=${boot}`).then((r) => r.json());
  const out = await (await set('about', 'vitest, offline')).json();
  assert.deepEqual(out, { saved: true, field: 'about', home: 'page', was: { text: 'testing' }, now: { text: 'vitest, offline' } });
  assert.deepEqual(await held, { rev: rev + 1, boot, about: 'vitest, offline' });
  assert.equal((await get('/api/lines')).about, 'vitest, offline');
  assert.equal((await (await set('about', 'testing')).json()).saved, true);
});

test('the page command reads where the reader is and saves the selected line, through the running page', async () => {
  assert.equal(existsSync(pageFilePath(fx.payloadPath)), false);
  const none = await quiet(() => main(['page', fx.payloadPath]));
  assert.equal(none.code, 1);
  assert.match(none.out, /no page is being served for this payload/);

  writePageFile(fx.payloadPath, { port: server.address().port, token });
  await tell('desk', { selected: 'experience[0].bullets[0]', visible: [{ ref: 'experience[0]#frame', page: 1 }, { ref: 'experience[0].bullets[0]', page: 1 }] });
  const text = fx.stores.bead('rb-1-0').description;
  const look = await quiet(() => main(['page', fx.payloadPath]));
  assert.equal(look.code, 0);
  assert.match(look.out, /^open in 2 windows, heard from [\d.]+s ago · paper view, 1 sheet, zoom 80% · about "testing"$/m);
  assert.ok(look.out.includes(`selected:\n 1  experience[0].bullets[0]  hash ${hashOf(text)}  rb-1-0 UNCONFIRMED\n    ${text}`));
  assert.match(look.out, /^lines on screen \(1\):$/m);
  assert.match(look.out, /^other fields on screen \(4\):\n {4}experience\[0\]\.company {2}hash \w{12} {2}job-1 STALE {2}sheet 1$/m);
  const asJson = JSON.parse((await quiet(() => main(['page', fx.payloadPath, 'look', '--json']))).out);
  assert.deepEqual([asJson.selected.field, asJson.selected.hash], ['experience[0].bullets[0]', hashOf(text)]);

  const mine = 'Led a four-person team, reworded from the command line.';
  const noBase = await quiet(() => main(['page', fx.payloadPath, 'set', 'selected', mine]));
  assert.equal(noBase.code, 2);
  assert.match(noBase.out, /set needs --base=<hash>/);
  const stale = await quiet(() => main(['page', fx.payloadPath, 'set', 'selected', mine, '--base=000000000000']));
  assert.equal(stale.code, 3);
  assert.match(stale.out, /not saved: experience\[0\]\.bullets\[0\] changed since hash 000000000000 was read\./);
  assert.equal(fx.stores.bead('rb-1-0').description, text);

  const saved = await quiet(() => main(['page', fx.payloadPath, 'set', 'selected', mine, `--base=${asJson.selected.hash}`]));
  assert.equal(saved.code, 0);
  assert.match(saved.out, new RegExp(`^saved experience\\[0\\]\\.bullets\\[0\\] to bead rb-1-0 {2}hash ${hashOf(mine)} {2}UNCONFIRMED$`, 'm'));
  assert.equal(fx.stores.bead('rb-1-0').description, mine);

  const role = (await fields()).find((f) => f.field === 'experience[1].role');
  const byName = await quiet(() => main(['page', fx.payloadPath, 'set', 'experience[1].role', 'Lead Engineer', `--base=${role.hash}`]));
  assert.equal(byName.code, 0);
  assert.match(byName.out, /saved experience\[1\]\.role to bead job-0 .* STALE\n {2}was: Staff Engineer 0\n {2}now: Lead Engineer\n {2}its bead's confirmation was for the old wording/);
  const listed = JSON.parse((await quiet(() => main(['page', fx.payloadPath, 'fields', '--json']))).out);
  assert.equal(listed.fields.find((f) => f.field === 'experience[1].role').text, 'Lead Engineer');

  // The page file of a server that is gone sends nobody to a dead port quietly.
  writePageFile(fx.payloadPath, { port: 9, token });
  const dead = await quiet(() => main(['page', fx.payloadPath]).catch((e) => { console.error(e.message); return 1; }));
  assert.equal(dead.code, 1);
  assert.match(dead.out, /does not answer on port 9/);
});

test('no save made through the tool adds, moves or removes a label', () => {
  assert.ok(fx.stores.writes().length > 8, 'this suite did write');
  assert.deepEqual(fx.stores.calls.filter(([, cmd]) => cmd === 'label'), []);
  assert.ok(fx.stores.writes().every(([, cmd, , opt]) => cmd === 'update' && opt === '-d'), 'every write is a description');
});
