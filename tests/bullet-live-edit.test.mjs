// tests/bullet-live-edit.test.mjs — one edit, followed from the page to the bead and back.
//
// bullet-versions.mjs serves a résumé whose lines come from beads and lets a
// person, or an agent on the command line, reword a line. These tests follow a
// reword the whole way: the request the page sends, the write the store
// receives, and what the page is told when it next asks what changed.
//
// The stores are tests/helpers/fake-bead-store.mjs, in memory. Nothing here
// reaches a real bead store, and the résumé is made up.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { bulletServer, loadSidecar, main } from '../bullet-versions.mjs';
import { STORES, beadIndex } from '../payload-beads.mjs';
import { corpusRow, hashOf, loadCorpus, useStoreRunner } from '../resume-beads.mjs';
import { fixtureResume } from './helpers/fake-bead-store.mjs';

const fx = fixtureResume();
// Pinned so the template, profile and cv.md lookups stay inside the fixture folder.
process.env.CAREER_OPS_ROOT = fx.dir;
useStoreRunner(fx.stores.run);

const FIRST = 'experience[0].bullets[0]';
let base;
let token;
let server;

before(async () => {
  ({ server, token } = bulletServer(fx.payloadPath, { about: 'testing', keys: [] }));
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  useStoreRunner();
  rmSync(fx.dir, { recursive: true, force: true });
});

const get = (path) => fetch(base + path);
const post = (path, body, headers = { 'x-lavish-token': token }) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const lines = async (query = '') => (await (await get(`/api/lines${query}`)).json()).lines;
const lineAt = async (ref) => (await lines()).find((l) => l.ref === ref);
/** The version and structure the paper last showed, as its poller will send them back. */
const shownBy = (paperHtml) => { const m = /\/poll\?v=(\w+)&(?:amp;)?s=(\w+)/.exec(paperHtml); return `/poll?v=${m[1]}&s=${m[2]}`; };
async function quiet(fn) {
  const out = [];
  const real = { log: console.log, error: console.error };
  console.log = (...a) => out.push(a.join(' '));
  console.error = (...a) => out.push(a.join(' '));
  try { return { code: await fn(), out: out.join('\n') }; } finally { Object.assign(console, real); }
}

test('the page carries the token, frames the paper, and grades nothing', async () => {
  const html = await (await get('/')).text();
  assert.ok(html.includes(`"token":"${token}"`));
  assert.match(html, /<iframe id="paper" src="\/paper"/);
  assert.doesNotMatch(html.replace(/<style[\s\S]*?<\/style>/, ''), /\bscore|\brank|\bbest\b|recommend/i);
});

test('the paper is the template at paper size, read as the printer reads it', async () => {
  const paper = await (await get('/paper')).text();
  assert.match(paper, /--bv-pw: 8\.5in; --bv-ph: 11in;/);
  assert.match(paper, /<div id="bv-sheets">/);
  assert.match(paper, /@page \{ size: Letter; margin: var\(--page-margin/);
  assert.doesNotMatch(paper, /@media\s+(print|screen)/);
  assert.match(paper, new RegExp(`<li id="it-experience-0-bullets-0"[^>]*data-ref="${FIRST.replace(/[[\].]/g, '\\$&')}"[^>]*data-bead="rb-0-0"[^>]*data-status="CONFIRMED"`));
  assert.ok(paper.includes(fx.payload.experience[0].bullets[0]));
});

test('lines are read from the beads, with their state and the hash a save must name', async () => {
  const all = await lines();
  assert.equal(all.length, 7);
  const first = all[1];
  assert.deepEqual(
    { ref: first.ref, bead: first.bead, status: first.status, hash: first.hash, editable: first.editable, flags: first.flags },
    { ref: FIRST, bead: 'rb-0-0', status: 'CONFIRMED', hash: hashOf(fx.payload.experience[0].bullets[0]), editable: true, flags: [] },
  );
  assert.equal(all[2].status, 'UNCONFIRMED');
  assert.equal(all[0].editable, false);
  assert.match(all[0].why, /no bead is bound/);
});

test('--about puts the lines on a subject forward and hides none', async () => {
  assert.deepEqual((await lines()).map((l) => l.about), [true, true, false, true, false, true, false]);
  assert.deepEqual((await lines('?about=')).map((l) => l.about), Array(7).fill(true));
  const vitest = await lines('?about=vitest');
  assert.equal(vitest.length, 7);
  assert.deepEqual(vitest.filter((l) => l.about).map((l) => l.n), [3, 5]);
  assert.deepEqual((await lines('?about=offline,%20vitest')).filter((l) => l.about).map((l) => l.n), [2, 3, 4, 5], 'a comma starts an alternative');
});

test('a write without the page token is refused, and so is a request not addressed to loopback', async () => {
  const before = fx.stores.writes().length;
  const line = await lineAt(FIRST);
  for (const headers of [{}, { 'x-lavish-token': 'not-the-token' }]) {
    const res = await post('/api/edit', { ref: FIRST, text: 'Rewritten without the token.', base: line.hash }, headers);
    assert.equal(res.status, 403);
  }
  assert.equal((await post('/api/accept', { ref: FIRST, id: 'v1' }, {})).status, 403);
  assert.equal(fx.stores.writes().length, before);

  const status = await new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path: '/', headers: { host: 'résumé.example.test' } }, (res) => { res.resume(); ok(res.statusCode); });
    req.on('error', fail);
    req.end();
  });
  assert.equal(status, 403);
});

test('an edit saves to the bead, its confirmation lapses, and the open page is told', async () => {
  const shown = shownBy(await (await get('/paper')).text());
  assert.equal((await get(shown)).status, 204, 'nothing has changed yet');

  const line = await lineAt(FIRST);
  const labels = [...fx.stores.bead('rb-0-0').labels];
  const text = 'Built a contract test suite for the billing API that stopped 14 schema regressions.';
  const res = await post('/api/edit', { ref: FIRST, text, base: line.hash });
  assert.equal(res.status, 200);
  const saved = await res.json();
  assert.deepEqual(
    { saved: saved.saved, bead: saved.bead, lapsed: saved.lapsed, status: saved.now.status, hash: saved.now.hash, flags: saved.flags },
    { saved: true, bead: 'rb-0-0', lapsed: true, status: 'STALE', hash: hashOf(text), flags: [] },
  );

  // Save: the store got the text, and no label was touched or added.
  assert.equal(fx.stores.bead('rb-0-0').description, text);
  assert.deepEqual(fx.stores.bead('rb-0-0').labels, labels);
  assert.deepEqual(fx.stores.writes().at(-1), ['resume_bullets', 'update', 'rb-0-0', '-d', text]);
  assert.ok(!fx.stores.calls.some(([, cmd]) => cmd === 'label'), 'no label command reaches the store');

  // Reload: the poller that held the old version gets the line, repainted.
  const poll = await get(shown);
  assert.equal(poll.status, 200);
  const swap = await poll.text();
  assert.match(swap, /<li hx-swap-oob="outerHTML" id="it-experience-0-bullets-0"[^>]*data-status="STALE"/);
  assert.ok(swap.includes(text));
  assert.deepEqual(
    (({ text: t, status, hash }) => ({ t, status, hash }))(await lineAt(FIRST)),
    { t: text, status: 'STALE', hash: hashOf(text) },
  );
  assert.ok((await (await get('/paper')).text()).includes(text));
});

test('each save runs the bullet checks and flags what fails without blocking the save', async () => {
  const ref = 'experience[0].bullets[1]';
  const line = await lineAt(ref);
  const text = 'Leveraged Vitest \u2014 cut the test stage by [N] minutes';
  const saved = await (await post('/api/edit', { ref, text, base: line.hash })).json();
  assert.equal(saved.saved, true);
  assert.equal(fx.stores.bead('rb-0-1').description, text);
  assert.deepEqual(saved.flags, [
    { check: 'shape', problem: 'bullet contains an em dash or en dash; reword without one' },
    { check: 'shape', problem: 'bullet does not end with a period' },
    { check: 'voice', problem: 'stock phrase "leveraged"' },
    { check: 'placeholder', problem: 'has an [N] placeholder: fill in the number or drop it' },
  ]);
  assert.deepEqual((await lineAt(ref)).flags, saved.flags);
});

test('a save over a bead that changed since it was loaded is refused until the writer says so', async () => {
  const ref = 'experience[0].bullets[2]';
  const loaded = await lineAt(ref);
  const theirs = 'Someone else reworded this line in the meantime.';
  fx.stores.rewrite('rb-0-2', theirs);

  const refused = await post('/api/edit', { ref, text: 'My wording.', base: loaded.hash });
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { saved: false, conflict: { hash: hashOf(theirs), text: theirs } });
  assert.equal(fx.stores.bead('rb-0-2').description, theirs);

  assert.equal((await post('/api/edit', { ref, text: 'My wording.' })).status, 400, 'a save that names no base is not a save over nothing');
  assert.equal(fx.stores.bead('rb-0-2').description, theirs);

  const forced = await post('/api/edit', { ref, text: 'My wording.', base: loaded.hash, force: true });
  assert.equal(forced.status, 200);
  assert.equal(fx.stores.bead('rb-0-2').description, 'My wording.');
});

test('a line no bullet bead holds cannot be saved', async () => {
  const before = fx.stores.writes().length;
  const res = await post('/api/edit', { ref: 'summary', text: 'A new summary.', force: true });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /no bead is bound/);
  assert.equal(fx.stores.writes().length, before);
});

test('the command line reads the same lines and edits the same beads, and the page follows', async () => {
  const listed = await quiet(() => main(['lines', fx.payloadPath, '--about=testing', '--json']));
  assert.equal(listed.code, 0);
  const about = JSON.parse(listed.out);
  assert.ok(about.length > 0 && about.every((l) => /test/i.test(l.text)));
  const target = about.find((l) => l.bead === 'rb-1-1');
  const shown = shownBy(await (await get('/paper')).text());
  const text = 'Moved 220 Jest suites to Vitest, a wording an agent wrote.';

  const noBase = await quiet(() => main(['edit', fx.payloadPath, String(target.n), text]));
  assert.equal(noBase.code, 2);
  assert.match(noBase.out, /--base=<hash>/);
  const stale = await quiet(() => main(['edit', fx.payloadPath, String(target.n), text, '--base=000000000000']));
  assert.equal(stale.code, 3);
  assert.match(stale.out, /not saved: rb-1-1 changed since hash 000000000000 was read/);
  assert.notEqual(fx.stores.bead('rb-1-1').description, text);

  const saved = await quiet(() => main(['edit', fx.payloadPath, 'rb-1-1', text, `--base=${target.hash}`]));
  assert.equal(saved.code, 0);
  assert.match(saved.out, new RegExp(`saved rb-1-1 {2}experience\\[1\\]\\.bullets\\[1\\] {2}hash ${hashOf(text)}`));
  assert.equal(fx.stores.bead('rb-1-1').description, text);

  // The server caches a read of the stores for a moment; wait it out as an open page would.
  await new Promise((ok) => { setTimeout(ok, 1600); });
  assert.ok((await (await get(shown)).text()).includes(text));
});

test('choices can be recorded from the command line, and a wording kept as a version from the page', async () => {
  const blob = join(fx.dir, 'blob.json');
  writeFileSync(blob, JSON.stringify({ lines: { [FIRST]: { versions: [{ angle: 'short', text: 'Caught 14 schema regressions with contract tests.' }] } } }));
  assert.equal((await quiet(() => main(['add', fx.payloadPath, blob]))).code, 0);
  writeFileSync(blob, JSON.stringify({ line: 1, $set: { v1: 'kept' } }));
  assert.equal((await quiet(() => main(['update', fx.payloadPath, blob, `--embed=${fx.dir}`]))).code, 0);
  assert.deepEqual(loadSidecar(fx.payloadPath).lines[1].accepted, ['v1']);

  assert.equal((await post('/api/own', { ref: FIRST, text: 'A wording typed into the editor.' })).status, 200);
  const line = loadSidecar(fx.payloadPath).lines[1];
  assert.deepEqual(line.versions.map((v) => v.angle), ['short', 'yours']);
  assert.ok(!fx.stores.calls.some(([, cmd]) => cmd === 'label'), 'keeping or picking a version confirms nothing');
});

test('serve does not leave 127.0.0.1', async () => {
  await assert.rejects(() => main(['serve', fx.payloadPath, '--host=0.0.0.0']), /stays on 127\.0\.0\.1/);
});

test('render --paper writes a static copy of the paper view', async () => {
  const out = join(fx.dir, 'paper.html');
  assert.equal((await quiet(() => main(['render', fx.payloadPath, '--paper', `--out=${out}`]))).code, 0);
  assert.ok(existsSync(out));
  const html = readFileSync(out, 'utf8');
  assert.match(html, /<div id="bv-sheets">/);
  assert.doesNotMatch(html, /<script src="htmx|id="lv-poll"/, 'a static copy polls nothing');
  assert.ok(html.includes(fx.stores.bead('rb-1-2').description));
});

test('a slow store is read once for the requests that follow its read', async () => {
  const clock = new Int32Array(new SharedArrayBuffer(4));
  let reads = 0;
  const fast = useStoreRunner((store, args, opts) => {
    if (store === 'resume_bullets' && args[0] === 'list') {
      reads += 1;
      // Longer than the shortest time a read is held, so only a hold counted from the read's end covers the next request.
      Atomics.wait(clock, 0, 0, 1700);
    }
    return fx.stores.run(store, args, opts);
  });
  const slow = bulletServer(fx.payloadPath, { keys: [] }).server;
  await new Promise((ok) => { slow.listen(0, '127.0.0.1', ok); });
  try {
    const at = `http://127.0.0.1:${slow.address().port}`;
    assert.equal((await fetch(`${at}/api/lines`)).status, 200);
    const first = reads;
    assert.equal(first, 1, 'one request lists a store once');
    assert.equal((await fetch(`${at}/api/lines`)).status, 200);
    assert.equal(reads, first, 'the next request was answered from that read');
  } finally {
    slow.close();
    useStoreRunner(fast);
  }
});

test('a refresh matches lines against the same rows a separate read of the stores gives', () => {
  const fromIndex = [...beadIndex().values()].map(({ store, bead }) => corpusRow(store, bead));
  assert.ok(fromIndex.length > 0);
  assert.deepEqual(fromIndex, loadCorpus(STORES).corpus);
});
