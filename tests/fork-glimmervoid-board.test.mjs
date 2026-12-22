// Run with: node --test tests/fork-glimmervoid-board.test.mjs
// Covers the fork-owned fork/glimmervoid-board.mjs (see fork/README.md). It sits in
// tests/ only because test-all.mjs discovers nothing elsewhere; upstream ships no
// file of this name, so an update leaves it alone.
//
// What it pins: each job in the frame of its stage, wires from points never from
// a job, only co- ids written, every other line kept unchanged, and a file
// byte-identical to Glimmervoid's encoder. The fixtures are invented data.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { BOARD_RELATIVE_PATH, buildBoard, elementLine, encodeDocument, nextStepOfNotes, payOfNotes, readData, writeBoard } from '../fork/glimmervoid-board.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const FIXTURE = join(root, 'fork', 'fixtures', 'root');
const FIXTURE_TRACKER = join(FIXTURE, 'data', 'applications.md');
const TODAY = '2027-03-31';

function freshData() {
  const dir = mkdtempSync(join(tmpdir(), 'glimmervoid-board-'));
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

const linesOf = (dir) => readFileSync(join(dir, BOARD_RELATIVE_PATH), 'utf8').split('\n').filter(Boolean);
const elementsOf = (dir) => linesOf(dir).slice(1).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
const byId = (elements, id) => elements.find((element) => element.id === id);
const framesOf = (elements) => Object.fromEntries(elements.filter((element) => element.kind === 'frame').map((frame) => [frame.id, frame.contains]));

test('each fixture job sits in the frame of its status', () => {
  const dir = freshData();
  try {
    writeBoard(dir, { today: TODAY });
    const frames = framesOf(elementsOf(dir));
    assert.deepEqual(frames['co-stage-scored'], ['co-job-9', 'co-job-11', 'co-job-10']); // Evaluated, best score first
    assert.deepEqual(frames['co-stage-applied'], ['co-job-2']);
    assert.deepEqual(frames['co-stage-heard'], ['co-job-5']);
    assert.deepEqual(frames['co-stage-interview'], ['co-job-6']);
    assert.deepEqual(frames['co-stage-offer'], ['co-job-7']);
    assert.deepEqual(frames['co-stage-hired'], ['co-job-8']);
    assert.deepEqual(frames['co-stage-discarded'], ['co-closed-discarded']);
    assert.deepEqual(frames['co-stage-rejected'], ['co-closed-rejected']);
    assert.deepEqual(frames['co-stage-skip'], ['co-closed-skip']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pending jobs fill one collapsed frame, ranked best first, unranked last, and only under ## Pending', () => {
  const { content } = buildBoard({ ...readData(FIXTURE_TRACKER), today: TODAY });
  const waiting = content.elements.find((element) => element.id === 'co-stage-waiting');
  assert.equal(waiting.collapsed, true);
  assert.equal(waiting.title, 'Waiting to score (4)');
  const titlesAndRoles = waiting.contains.map((id) => {
    const box = content.elements.find((element) => element.id === id);
    return `${box.title} / ${box.lines[0].text}`;
  });
  assert.deepEqual(titlesAndRoles, [
    'Fourth Coffee / Senior Solutions Engineer, Strategic Accounts', // 4.2
    'Woodgrove Bank / Senior Platform Engineer', // 2.3
    'Fourth Coffee / Research Engineer, Speech', // 1.5
    'Woodgrove Bank / Data Researcher', // no rank
  ]);
});

test('a stage with no job holds one borderless "No job here yet" box', () => {
  const { tracker, ...rest } = readData(FIXTURE_TRACKER);
  const { content } = buildBoard({ tracker: tracker.filter((row) => !['Responded', 'Interview', 'Offer', 'Hired', 'SKIP'].includes(row.status)), ...rest, today: TODAY });
  for (const key of ['heard', 'interview', 'offer', 'hired', 'skip']) {
    const frame = content.elements.find((element) => element.id === `co-stage-${key}`);
    assert.deepEqual(frame.contains, [`co-empty-${key}`]);
    const box = content.elements.find((element) => element.id === `co-empty-${key}`);
    assert.equal(box.title, 'No job here yet');
    assert.equal(box.borderless, true);
    assert.equal(box.lines.length, 0);
  }
});

test('a job box shows days in stage from the status log, else from the tracker date', () => {
  const { content } = buildBoard({ ...readData(FIXTURE_TRACKER), today: TODAY });
  const hereFor = (id) => content.elements.find((element) => element.id === id).lines.find((line) => line.key === 'Here for').text;
  assert.equal(hereFor('co-job-6'), '3 days'); // moved to Interview 2027-03-28
  assert.equal(hereFor('co-job-2'), '158 days'); // Applied 2026-10-24
  assert.equal(hereFor('co-job-9'), '41 days'); // no log row: tracker date 2027-02-18
  assert.equal(hereFor('co-job-11'), 'today');
});

test('pay and next step come from the notes, the newest pay winning', () => {
  assert.equal(payOfNotes('Apply; no pay listed. Rescored: pay $140K-$210K + equity'), '$140K-$210K');
  assert.equal(payOfNotes('send the form; $120-160K + equity'), '$120-160K');
  assert.equal(payOfNotes('pay unlisted (a board guess of 150K++ is unverified)'), null);
  assert.equal(nextStepOfNotes('Maybe: a reach. Contact Jordan Q.; take the intro call to confirm level and location.'), 'Next: take the intro call to confirm level and location');
  assert.equal(nextStepOfNotes('posted 2026-12-17; send the form, check the opening is live; $120-160K'), 'Next: send the form, check the opening is live');
  assert.equal(nextStepOfNotes('Next: Send the follow-up note. Apply later'), 'Next: send the follow-up note');
  assert.equal(nextStepOfNotes('Superseded by a live req'), null);
});

test('fail wires start from points and never from a job; flow wires are bold', () => {
  const { content } = buildBoard({ ...readData(FIXTURE_TRACKER), today: TODAY });
  const wires = content.elements.filter((element) => element.kind === 'wire');
  const fail = wires.filter((wire) => wire.id.startsWith('co-out-'));
  assert.equal(fail.length, 5);
  for (const wire of fail) {
    assert.equal(typeof wire.from, 'object', `${wire.id} starts at a point`);
    assert.equal(typeof wire.from.x, 'number');
    assert.equal(wire.dashed, true);
    assert.equal(wire.tone, 'fail');
    assert.match(wire.to, /^co-closed-/);
  }
  const flow = wires.filter((wire) => wire.id.startsWith('co-flow-'));
  assert.equal(flow.length, 7);
  assert.ok(flow.every((wire) => wire.width === 'bold' && typeof wire.from === 'string' && typeof wire.to === 'string'));
});

test('every element id starts with co- and a tracker row with an unknown status is shown in its own box and reported', () => {
  const { content, warnings } = buildBoard({ ...readData(FIXTURE_TRACKER), today: TODAY });
  assert.ok(content.elements.every((element) => element.id.startsWith('co-')));
  assert.equal(content.elements.some((element) => element.id === 'co-job-12'), false);
  const box = content.elements.find((element) => element.id === 'co-unplaced');
  assert.equal(box.title, '1 status not recognized');
  assert.deepEqual(box.lines.map((line) => line.text), ['Lucerne Publishing: Pending review']);
  assert.deepEqual(content.elements.find((element) => element.id === 'co-stage-unplaced').contains, ['co-unplaced']);
  assert.deepEqual(warnings, ['1 tracker row(s) have a status career-ops does not know: #12']);
  const clean = buildBoard({ ...readData(FIXTURE_TRACKER), tracker: readData(FIXTURE_TRACKER).tracker.filter((row) => row.num !== 12), today: TODAY });
  assert.equal(clean.content.elements.some((element) => element.id === 'co-unplaced'), false);
});

test('every box carries an explicit width and each fail wire bends into the top of its closed box', () => {
  const { content } = buildBoard({ ...readData(FIXTURE_TRACKER), today: TODAY });
  const boxes = content.elements.filter((element) => element.kind === 'box');
  assert.ok(boxes.every((box) => box.width === 280), 'width is written, since the default is 220');
  for (const wire of content.elements.filter((element) => element.id.startsWith('co-out-'))) {
    const target = boxes.find((box) => box.id === wire.to);
    assert.equal(wire.via.length, 1);
    assert.equal(wire.via[0].y, wire.from.y);
    assert.ok(wire.via[0].x > target.at.x && wire.via[0].x < target.at.x + target.width, `${wire.id} enters inside the box's x-range`);
    assert.equal(wire.toSide, undefined);
  }
  const rejected = content.elements.filter((element) => element.to === 'co-closed-rejected').map((wire) => wire.via[0].x);
  assert.equal(new Set(rejected).size, 3, 'three wires into Rejected do not share a line');
});

test('fail wires start below the deepest stage, so none crosses a neighbouring column\'s jobs', () => {
  const data = readData(FIXTURE_TRACKER);
  const extra = { num: 90, date: '2027-03-01', company: 'Extra Co', role: 'Engineer', score: '4.0/5', status: 'Responded', notes: '' };
  const { content } = buildBoard({ ...data, tracker: [...data.tracker, extra, { ...extra, num: 91, company: 'More Co' }], today: TODAY });
  const boxes = content.elements.filter((element) => element.kind === 'box' && !element.id.startsWith('co-closed-') && !element.id.startsWith('co-empty-') && element.id !== 'co-unplaced');
  // Glimmervoid's drawn height at width 280: body text wraps at 33 characters, 44 for the title plus 18 a drawn row.
  const rows = (line) => Math.max(1, Math.ceil((line.key ? `${line.key}  ${line.text}` : line.text).length / 33));
  const height = (box) => 44 + 18 * box.lines.reduce((sum, line) => sum + rows(line), 0);
  const deepest = Math.max(...boxes.map((box) => box.at.y + height(box)));
  for (const wire of content.elements.filter((element) => element.id.startsWith('co-out-'))) {
    assert.ok(wire.from.y >= deepest, `${wire.id} starts at ${wire.from.y}, below the deepest box bottom ${deepest}`);
  }
});

test('the header and element lines are Glimmervoid\'s sparse JSON, defaults left out', () => {
  const text = encodeDocument({ title: 'Job pipeline', caption: 'c', legend: [{ tone: 'plain', dashed: false, label: 'moves forward' }], elements: [] });
  assert.equal(text, '{"format":"glimmervoid-board","version":7,"title":"Job pipeline","caption":"c","legend":[{"tone":"plain","dashed":false,"label":"moves forward"}]}\n');
  assert.equal(
    elementLine({ kind: 'box', id: 'co-empty-hired', title: 'No job here yet', at: { x: 2870, y: 0 }, width: 280, lines: [], borderless: true, textSize: 'S' }),
    '{"kind":"box","id":"co-empty-hired","title":"No job here yet","place":{"at":{"x":2870,"y":0}},"width":280,"borderless":true,"textSize":"S"}',
  );
  assert.equal(
    elementLine({ kind: 'box', id: 'co-job-9', title: 'Alpine Ski House', at: { x: 820, y: 0 }, tone: 'yellow', lines: [{ text: 'Role' }, { text: '4.4/5', style: 'kv', key: 'Score' }, { text: 'Next: apply', muted: true }] }),
    '{"kind":"box","id":"co-job-9","title":"Alpine Ski House","place":{"at":{"x":820,"y":0}},"tone":"yellow","lines":[{"text":"Role"},{"text":"4.4/5","style":"kv","key":"Score"},{"text":"Next: apply","muted":true}]}',
  );
  assert.equal(
    elementLine({ kind: 'wire', id: 'co-out-1', from: { x: 960, y: 678 }, to: 'co-closed-discarded', dashed: true, tone: 'fail', label: 'you pass', via: [{ x: 960, y: 678 }] }),
    '{"kind":"wire","id":"co-out-1","from":{"x":960,"y":678},"to":"co-closed-discarded","dashed":true,"tone":"fail","label":"you pass","via":[{"x":960,"y":678}]}',
  );
  assert.equal(elementLine({ kind: 'frame', id: 'co-stage-waiting', title: 'Waiting', contains: ['a', 'b'], collapsed: true }), '{"kind":"frame","id":"co-stage-waiting","title":"Waiting","contains":["a","b"],"collapsed":true}');
});

const FOREIGN = [
  '{"kind":"box","id":"note-call-recruiter","title":"Call the recruiter Monday","place":{"at":{"x":820,"y":-200}},"shape":"note","tone":"green","stack":"V"}',
  '{"kind":"stroke","id":"pen-1","points":[10,10,200,40,300,90],"stack":"V"}',
  '{"kind":"wire","id":"my-arrow","from":"note-call-recruiter","to":"co-job-9","stack":"V"}',
  'not json, left exactly as typed',
];

test('every line that is not co- survives a rewrite unchanged, through a job changing stage', () => {
  const dir = freshData();
  try {
    const target = join(dir, BOARD_RELATIVE_PATH);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, ['{"format":"glimmervoid-board","version":7,"title":"Job pipeline","caption":"old","legend":[]}', ...FOREIGN, '{"kind":"box","id":"co-job-9","title":"stale line of ours","place":{"at":{"x":0,"y":0}}}'].join('\n').concat('\n'));

    writeBoard(dir, { today: TODAY });
    const first = linesOf(dir);
    for (const line of FOREIGN) assert.ok(first.includes(line), `kept: ${line}`);
    assert.equal(first.some((line) => line.includes('stale line of ours')), false);
    assert.equal(byId(elementsOf(dir), 'co-job-9').title, 'Alpine Ski House');

    // the Contoso Cloud job (#2) hears back: the box must move, the foreign lines must not.
    const trackerPath = join(dir, 'data', 'applications.md');
    writeFileSync(trackerPath, readFileSync(trackerPath, 'utf8').replace('| Applied |', '| Responded |'));
    writeBoard(dir, { today: TODAY });
    const second = linesOf(dir);
    for (const line of FOREIGN) assert.ok(second.includes(line), `kept after a stage change: ${line}`);
    assert.deepEqual(framesOf(elementsOf(dir))['co-stage-applied'], ['co-empty-applied']);
    assert.deepEqual(framesOf(elementsOf(dir))['co-stage-heard'], ['co-job-2', 'co-job-5']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a second run on unchanged data writes the same bytes and does not touch the file', () => {
  const dir = freshData();
  try {
    const first = writeBoard(dir, { today: TODAY });
    assert.equal(first.changed, true);
    const before = readFileSync(first.target, 'utf8');
    const longAgo = new Date('2026-04-11T00:00:00Z');
    utimesSync(first.target, longAgo, longAgo); // a watcher redraws on a new mtime, so an untouched file must keep this one
    const second = writeBoard(dir, { today: TODAY });
    assert.equal(second.changed, false);
    assert.equal(readFileSync(first.target, 'utf8'), before);
    assert.equal(statSync(first.target).mtimeMs, longAgo.getTime());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('our stack keys rise above a foreign key of the same kind and never repeat within a kind', () => {
  const dir = freshData();
  try {
    const target = join(dir, BOARD_RELATIVE_PATH);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `{"format":"glimmervoid-board","version":7,"title":"x","caption":null,"legend":[]}\n{"kind":"box","id":"note-1","title":"n","place":{"at":{"x":0,"y":0}},"stack":"zz"}\n`);
    writeBoard(dir, { today: TODAY });
    const elements = elementsOf(dir);
    for (const kind of ['box', 'frame', 'wire']) {
      const keys = elements.filter((element) => element.kind === kind && element.id.startsWith('co-')).map((element) => element.stack);
      assert.equal(new Set(keys).size, keys.length, `${kind} keys are unique`);
      assert.ok(keys.every((key) => /^[0-9A-Za-z]{0,999}[1-9A-Za-z]$/.test(key)));
      if (kind === 'box') assert.ok(keys.every((key) => key > 'zz'), 'above the foreign note\'s key');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the command line finds the data root from CAREER_OPS_ROOT and writes boards/pipeline/board.jsonl', () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'glimmervoid-board-root-'));
  try {
    cpSync(FIXTURE, dataRoot, { recursive: true });
    const env = { ...process.env, CAREER_OPS_ROOT: dataRoot };
    delete env.CAREER_OPS_TRACKER;
    const out = execFileSync(process.execPath, [join(root, 'fork', 'glimmervoid-board.mjs'), '--today', TODAY], { env, encoding: 'utf8' });
    assert.equal(JSON.parse(out).changed, true);
    assert.ok(existsSync(join(dataRoot, BOARD_RELATIVE_PATH)));
    assert.equal(existsSync(join(dataRoot, 'data', BOARD_RELATIVE_PATH)), false, 'under the root, not under data/');
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

// Needs a Glimmervoid source checkout whose dependencies resolve (zod), so it
// only runs when GLIMMERVOID_SRC points at one. It is the check that "the board
// never rewrites the file back": Glimmervoid's own encoder must reproduce our
// bytes from what it decodes, and its layout must report no warnings.
test('Glimmervoid\'s own encoder reproduces the written file byte for byte', async (t) => {
  const source = process.env.GLIMMERVOID_SRC;
  if (!source) return t.skip('set GLIMMERVOID_SRC to a Glimmervoid checkout to run this');
  const { decodeBoardDocument, encodeBoardDocument, boardDocumentOf } = await import(join(source, 'server/core/board-document-core.ts'));
  const { layoutBoard } = await import(join(source, 'shared/whiteboard-layout-core.ts'));
  const { Board } = await import(join(source, 'shared/contracts/whiteboard.ts'));
  const dir = freshData();
  try {
    writeBoard(dir, { today: TODAY });
    const text = readFileSync(join(dir, BOARD_RELATIVE_PATH), 'utf8');
    const decoded = decodeBoardDocument(text);
    assert.equal(decoded.ok, true, decoded.ok ? '' : decoded.error);
    assert.equal(encodeBoardDocument(boardDocumentOf(decoded.content, decoded.document.stackKeyById)), text);
    const { content } = decoded;
    const board = Board.parse({ id: 'career-ops-pipeline', title: content.title, version: 1, caption: content.caption, legend: content.legend, codeSessionId: null, project: null, link: 'boards/pipeline', elements: Object.fromEntries(content.elements.map((element) => [element.id, element])), createdAt: 1, updatedAt: 1 });
    assert.deepEqual(layoutBoard(board).warnings, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
