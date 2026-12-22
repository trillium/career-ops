#!/usr/bin/env node

/**
 * fork/glimmervoid-board.mjs — draw the job pipeline as a Glimmervoid linked
 * board. Fork-owned: see fork/README.md and config/local-paths.txt.
 *
 * Reads the tracker, the Pending rows of pipeline.md, status-log.tsv and the
 * last row of scan-runs.tsv, and writes boards/pipeline/board.jsonl under the
 * data root. No AI, no network, no new dependency.
 *
 *   node fork/glimmervoid-board.mjs [--root <dir>] [--today YYYY-MM-DD] [--dry-run]
 *
 * The data root is resolved like every other career-ops script
 * (CAREER_OPS_ROOT, CAREER_OPS_TRACKER, .career-ops-data).
 *
 * Ownership: this script owns exactly the elements whose id starts with "co-".
 * Every other line of an existing board.jsonl (notes, pen marks) is carried
 * over byte for byte.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../lib/local-today.mjs';
import { isMainModule } from '../lib/is-main-module.mjs';
import { getCareerOpsRoot, resolveTrackerPath } from '../path-resolver.mjs';
import { parseTrackerRow, resolveColumns } from '../tracker-parse.mjs';

export const OWNED_PREFIX = 'co-';
export const BOARD_RELATIVE_PATH = 'boards/pipeline/board.jsonl';

// Glimmervoid's linked-board document version (BOARD_FILE_VERSION 6, plus one
// for the stack-keyed line format).
const DOCUMENT_FORMAT = 'glimmervoid-board';
const DOCUMENT_VERSION = 7;

// Glimmervoid's own limits (shared/whiteboard-constants.ts WHITEBOARD_LIMITS).
const TITLE_MAX = 80;
const LINE_MAX = 120;
const LINES_PER_BOX_MAX = 12;
const WIRE_LABEL_MAX = 40;
const CAPTION_MAX = 400;

const STATUSES = ['Evaluated', 'Applied', 'Responded', 'Interview', 'Offer', 'Hired', 'Rejected', 'Discarded', 'SKIP'];
const STATUS_BY_LOWERCASE = new Map(STATUSES.map((status) => [status.toLowerCase(), status]));

// Columns of the flow, left to right.
const FLOW = [
  { key: 'found', title: 'Found by this morning\u2019s scan' },
  { key: 'waiting', title: 'Waiting to score' },
  { key: 'scored', title: 'Scored, your call', status: 'Evaluated', tone: 'yellow' },
  { key: 'applied', title: 'Applied', status: 'Applied', tone: 'blue' },
  { key: 'heard', title: 'Heard back', status: 'Responded' },
  { key: 'interview', title: 'Interview', status: 'Interview' },
  { key: 'offer', title: 'Offer', status: 'Offer' },
  { key: 'hired', title: 'Hired', status: 'Hired' },
];
// The closed lane sits below the flow; column is the flow column it sits under.
const CLOSED = [
  { key: 'discarded', title: 'Discarded', status: 'Discarded', column: 2, noun: 'set aside' },
  { key: 'rejected', title: 'Rejected', status: 'Rejected', column: 4, noun: 'rejected', tone: 'pink' },
  { key: 'skip', title: 'SKIP', status: 'SKIP', column: 1, noun: 'skipped' },
];
// Where a job leaves the pipeline: [from stage, closed stage, wire label].
// The wire starts at a point `startOffset` into the stage's column and bends once
// at `endOffset` into the closed box, so it enters through that box's top edge
// instead of running across its text.
const FAIL_WIRES = [
  ['scored', 'discarded', 'you pass', 140, 140],
  ['scored', 'skip', 'doesn\u2019t fit', 60, 140],
  ['applied', 'rejected', 'no', 140, 70],
  ['heard', 'rejected', 'no', 140, 140],
  ['interview', 'rejected', 'no', 140, 210],
];
const FLOW_LABELS = {
  'found>waiting': null, // filled with the new-today count
  'waiting>scored': 'scoring',
  'scored>applied': 'you apply',
  'applied>heard': 'reply',
  'heard>interview': null,
  'interview>offer': null,
  'offer>hired': null,
};

// Written on every box: Glimmervoid's default is 220, which would wrap the text
// more than the estimate below allows for.
const BOX_WIDTH = 280;
const COLUMN_GAP = 130;
const BOX_GAP = 40;
const EMPTY_BOX_HEIGHT = 40;
// Below the lowest stage, before the closed lane starts.
const CLOSED_LANE_DROP = 220;
// A fail wire starts this far under the deepest stage, on empty canvas.
const FAIL_POINT_DROP = 70;
const columnX = (column) => column * (BOX_WIDTH + COLUMN_GAP);

// ---------------------------------------------------------------- text helpers

function clip(text, max) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  let cut = flat.slice(0, max - 1);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}\u2026`;
}

// Glimmervoid sizes a box's height from its text. This estimate (about 27
// characters a line at BOX_WIDTH, 18 units a line, 50 for the title) only has to
// err on the safe side, so stacked boxes and the points under a stage do not
// collide. Glimmervoid's layout warns about overlapping boxes, not about wires.
const CHARS_PER_LINE = 27;
const LINE_HEIGHT = 18;
const BOX_CHROME = 50;
const estimatedHeight = (lines) => BOX_CHROME + LINE_HEIGHT * lines.reduce((total, line) => total + Math.max(1, Math.ceil(((line.key ? line.key.length + 1 : 0) + line.text.length) / CHARS_PER_LINE)), 0);

const thousands = (value) => String(Math.trunc(Number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const prettyDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;

const isIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');
const dayNumber = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
const daysBetween = (fromIso, toIso) => Math.max(0, dayNumber(toIso) - dayNumber(fromIso));
const daysText = (days) => (days === 0 ? 'today' : days === 1 ? '1 day' : `${days} days`);

// ---------------------------------------------------------------- input readers

/** Tracker rows through career-ops' own header-aware reader, so every layout it tolerates works here. */
export function parseTracker(text) {
  const lines = String(text).split('\n');
  const columns = resolveColumns(lines);
  return lines.map((line) => parseTrackerRow(line, columns)).filter(Boolean);
}

/** Pending rows of pipeline.md: `- [ ] url | company | role | ... | pay | posted: | rank: x/5 — why`. */
export function parsePending(text) {
  const jobs = [];
  const seen = new Set();
  let inPending = false;
  for (const line of String(text).split('\n')) {
    if (/^##\s+/.test(line)) inPending = /^##\s+pending\b/i.test(line);
    if (!inPending) continue;
    const match = /^- \[ \]\s+(.*)$/.exec(line);
    if (!match) continue;
    const [url, company = '', role = '', ...rest] = match[1].split(' | ').map((field) => field.trim());
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const job = { url, company: company || 'Unknown company', role, pay: null, rank: null, rankNote: null };
    for (const field of rest) {
      const rank = /^rank:\s*(\d+(?:\.\d+)?)\s*\/\s*5\s*(?:[\u2014-]\s*(.*))?$/i.exec(field);
      if (rank) {
        job.rank = Number(rank[1]);
        job.rankNote = rank[2]?.trim() || null;
      } else if (/^\d[\d,]*\s*-\s*\d[\d,]*\s+USD$/i.test(field) || /^\d[\d,]*\s+USD$/i.test(field)) {
        job.pay = payFromSalaryRange(field);
      }
    }
    jobs.push(job);
  }
  return jobs;
}

function payFromSalaryRange(field) {
  const numbers = field.match(/\d[\d,]*/g).map((value) => Number(value.replace(/,/g, '')));
  const thousandsOf = (value) => Math.round(value / 1000);
  return numbers.length > 1 ? `$${thousandsOf(numbers[0])}-${thousandsOf(numbers[1])}K` : `$${thousandsOf(numbers[0])}K`;
}

/** Status-log rows: `#\tdate\tfrom\tto\tsource\tnote`. */
export function parseStatusLog(text) {
  return String(text).split('\n').filter((line) => line.trim() !== '').map((line) => line.split('\t'))
    .filter(([num, date]) => /^\d+$/.test(num) && isIsoDate(date))
    .map(([num, date, from, to]) => ({ num: Number(num), date, from, to }));
}

/** The last row of scan-runs.tsv, keyed by its header. */
export function parseLastScan(text) {
  const lines = String(text).split('\n').filter((line) => line.trim() !== '');
  if (lines.length < 2) return null;
  const header = lines[0].split('\t');
  const values = lines.at(-1).split('\t');
  return Object.fromEntries(header.map((name, at) => [name, values[at] ?? '']));
}

// ---------------------------------------------------------------- job facts

/** The last dollar figure in the notes, because a re-evaluation appends its newer pay. */
export function payOfNotes(notes) {
  const matches = [...String(notes).matchAll(/\$\s?\d[\d,.]*\s?[Kk]?(?:\s?[-\u2013]\s?\$?\s?\d[\d,.]*\s?[Kk]?)?/g)].map((match) => match[0].replace(/\s+/g, ''));
  const plausible = matches.filter((figure) => /[Kk]$/.test(figure) || /\d{3},\d{3}/.test(figure));
  return plausible.at(-1) ?? null;
}

const NEXT_STEP_TIERS = [
  /^next:\s*(.+)$/i,
  /^((?:apply|take|follow[- ]?up|send|schedule|reply|prep|prepare|confirm|ask)\b.*)$/i,
  /^(consider\b.*)$/i,
];

/** The first action phrase in the notes, preferring an explicit "Next:" over a bare verb. */
export function nextStepOfNotes(notes) {
  const segments = String(notes).split(';').map((segment) => segment.split(/\.\s/)[0].replace(/^\s+|[.\s]+$/g, '')).filter(Boolean);
  for (const tier of NEXT_STEP_TIERS) {
    for (const segment of segments) {
      const match = tier.exec(segment);
      if (match) return `Next: ${match[1].charAt(0).toLowerCase()}${match[1].slice(1)}`;
    }
  }
  return null;
}

/** The nine labels, case-insensitively: the fallback when templates/states.yml cannot be read. */
export function builtinStatusResolver(status) {
  return STATUS_BY_LOWERCASE.get(String(status).replace(/\*\*/g, '').trim().toLowerCase()) ?? null;
}

/** career-ops' own state resolver (labels, ids and the aliases in templates/states.yml), else the built-in nine. */
export async function loadStatusResolver() {
  try {
    const { loadCanonicalStates, resolveCanonicalState } = await import('../tracker-utils.mjs');
    const states = loadCanonicalStates(join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'states.yml'));
    return (status) => resolveCanonicalState(status, states);
  } catch {
    return builtinStatusResolver;
  }
}

function enteredStageOn(row, statusLog, resolveStatus) {
  const moves = statusLog.filter((entry) => entry.num === row.num && resolveStatus(entry.to) === resolveStatus(row.status)).map((entry) => entry.date).sort();
  return moves.at(-1) ?? (isIsoDate(row.date) ? row.date : null);
}

// ---------------------------------------------------------------- the board

const kv = (key, text) => ({ text: clip(text, LINE_MAX), style: 'kv', key: clip(key, 40) });
const muted = (text) => ({ text: clip(text, LINE_MAX), muted: true });
const plain = (text) => ({ text: clip(text, LINE_MAX) });
const item = (text, isMuted = false) => ({ text: clip(text, LINE_MAX), style: 'item', ...(isMuted ? { muted: true } : {}) });

function jobBox(row, enteredOn, today, column, y, tone) {
  const lines = [plain(row.role || 'Role not recorded')];
  const score = /^\d+(?:\.\d+)?\/5$/.test(row.score) ? row.score : null;
  if (score) lines.push(kv('Score', score));
  const pay = payOfNotes(row.notes);
  if (pay) lines.push(kv('Pay', pay));
  else if (row.status === 'Evaluated') lines.push(kv('Pay', 'not posted'));
  if (enteredOn) lines.push(kv('Here for', daysText(daysBetween(enteredOn, today))));
  const next = nextStepOfNotes(row.notes) ?? (row.status === 'Evaluated' ? 'Next: your call' : row.status === 'Applied' ? 'No reply recorded' : null);
  if (next) lines.push(muted(next));
  return { kind: 'box', id: `co-job-${row.num}`, title: clip(row.company, TITLE_MAX), at: { x: columnX(column), y }, width: BOX_WIDTH, lines, tone: tone ?? null };
}

/** Every co- element of the board, in the order their stack keys will follow. */
export function buildBoard({ tracker, pending, statusLog = [], scan = null, today, resolveStatus = builtinStatusResolver }) {
  const warnings = [];
  const boxes = [];
  const frames = [];
  const wires = [];
  const firstBoxOf = {};
  const stageBottom = {};

  // Found
  const scanLines = scan
    ? [
      ...(isIsoDate(scan.timestamp?.slice(0, 10)) ? [kv('Scanned', scan.timestamp.slice(0, 10))] : []),
      kv('Companies', thousands(scan.companies)),
      kv('Off-title', thousands(scan.filtered_title)),
      kv('Wrong place', thousands(scan.filtered_location)),
      kv('Seen before', thousands(scan.dupes)),
      kv('New today', thousands(scan.new_added)),
    ]
    : [muted('No scan recorded yet')];
  boxes.push({ kind: 'box', id: 'co-found', title: scan ? `${thousands(scan.found)} postings` : 'No scan yet', at: { x: columnX(0), y: 0 }, width: BOX_WIDTH, lines: scanLines, icon: 'search' });
  frames.push({ kind: 'frame', id: 'co-stage-found', title: FLOW[0].title, contains: ['co-found'] });
  firstBoxOf.found = 'co-found';
  stageBottom.found = estimatedHeight(scanLines);

  // Waiting, best rank first; unranked after, in file order.
  const ranked = pending.map((job, at) => ({ job, at })).sort((first, second) => (second.job.rank ?? -1) - (first.job.rank ?? -1) || first.at - second.at).map(({ job }) => job);
  const waitingIds = [];
  for (const job of ranked) {
    const id = `co-wait-${createHash('sha1').update(job.url).digest('hex').slice(0, 10)}`;
    waitingIds.push(id);
    boxes.push({
      kind: 'box', id, title: clip(job.company, TITLE_MAX), at: { x: columnX(1), y: 0 }, width: BOX_WIDTH,
      lines: [plain(job.role || 'Role not recorded'), ...(job.pay ? [kv('Pay', job.pay)] : []), ...(job.rank === null ? [muted('Not ranked yet')] : [kv('Rank', `${job.rank}/5`), ...(job.rankNote ? [muted(job.rankNote)] : [])])],
    });
  }
  const waitingTop = boxes.find((box) => box.id === waitingIds[0]);
  if (waitingIds.length === 0) {
    boxes.push(emptyBox('waiting', 1, 0));
    waitingIds.push('co-empty-waiting');
  }
  frames.push({ kind: 'frame', id: 'co-stage-waiting', title: `${FLOW[1].title} (${thousands(pending.length)})`, contains: waitingIds, collapsed: waitingIds.length > 1 });
  firstBoxOf.waiting = waitingIds[0];
  stageBottom.waiting = waitingTop ? estimatedHeight(waitingTop.lines) : EMPTY_BOX_HEIGHT;

  // Tracker stages
  const rowsByStatus = new Map(STATUSES.map((status) => [status, []]));
  const unplaced = [];
  for (const row of tracker) {
    const status = resolveStatus(row.status);
    if (status && rowsByStatus.has(status)) rowsByStatus.get(status).push({ ...row, status });
    else unplaced.push(row);
  }
  rowsByStatus.get('Evaluated').sort((first, second) => (parseFloat(second.score) || 0) - (parseFloat(first.score) || 0) || first.num - second.num);

  FLOW.forEach((stage, column) => {
    if (!stage.status) return;
    const rows = rowsByStatus.get(stage.status);
    const ids = [];
    let y = 0;
    for (const row of rows) {
      const box = jobBox(row, enteredStageOn(row, statusLog, resolveStatus), today, column, y, stage.tone);
      boxes.push(box);
      ids.push(box.id);
      y += estimatedHeight(box.lines) + BOX_GAP;
    }
    if (rows.length === 0) {
      boxes.push(emptyBox(stage.key, column, 0));
      ids.push(`co-empty-${stage.key}`);
      y = EMPTY_BOX_HEIGHT + BOX_GAP;
    }
    frames.push({ kind: 'frame', id: `co-stage-${stage.key}`, title: `${stage.title} (${rows.length})`, contains: ids });
    firstBoxOf[stage.key] = ids[0];
    stageBottom[stage.key] = y - BOX_GAP;
  });

  // Closed lane
  const deepestBottom = Math.max(...Object.values(stageBottom));
  const closedY = deepestBottom + CLOSED_LANE_DROP;
  const closedBoxId = {};
  for (const lane of CLOSED) {
    const rows = rowsByStatus.get(lane.status);
    const shown = rows.slice(0, LINES_PER_BOX_MAX - (rows.length > LINES_PER_BOX_MAX ? 1 : 0));
    let id;
    if (rows.length === 0) {
      boxes.push(emptyBox(lane.key, lane.column, closedY));
      id = `co-empty-${lane.key}`;
    } else {
      id = `co-closed-${lane.key}`;
      const lines = shown.map((row) => item(lane.status === 'Rejected' || lane.status === 'SKIP' ? `${row.company}, ${row.role}` : row.company, lane.status === 'Discarded'));
      if (rows.length > shown.length) lines.push(muted(`+${rows.length - shown.length} more in the tracker`));
      boxes.push({ kind: 'box', id, title: `${rows.length} ${lane.noun}`, at: { x: columnX(lane.column), y: closedY }, width: BOX_WIDTH, lines, tone: lane.tone ?? null });
    }
    closedBoxId[lane.key] = id;
    frames.push({ kind: 'frame', id: `co-stage-${lane.key}`, title: `${lane.title} (${rows.length})`, contains: [id] });
  }

  // Rows whose status is none of the nine: shown, never dropped.
  if (unplaced.length > 0) {
    const shown = unplaced.slice(0, LINES_PER_BOX_MAX - (unplaced.length > LINES_PER_BOX_MAX ? 1 : 0));
    const lines = shown.map((row) => item(`${row.company}: ${row.status || 'no status'}`));
    if (unplaced.length > shown.length) lines.push(muted(`+${unplaced.length - shown.length} more in the tracker`));
    boxes.push({ kind: 'box', id: 'co-unplaced', title: `${unplaced.length} status not recognized`, at: { x: columnX(6), y: closedY }, width: BOX_WIDTH, lines, tone: 'violet' });
    frames.push({ kind: 'frame', id: 'co-stage-unplaced', title: `Status not recognized (${unplaced.length})`, contains: ['co-unplaced'] });
    warnings.push(`${unplaced.length} tracker row(s) have a status career-ops does not know: ${unplaced.map((row) => `#${row.num}`).join(', ')}`);
  }

  // Wires: bold along the flow, dashed fail wires from points below a stage.
  const newToday = scan ? `${thousands(scan.new_added)} new today` : null;
  FLOW.slice(0, -1).forEach((stage, at) => {
    const next = FLOW[at + 1];
    const label = stage.key === 'found' ? newToday : FLOW_LABELS[`${stage.key}>${next.key}`];
    wires.push({ kind: 'wire', id: `co-flow-${at + 1}`, from: firstBoxOf[stage.key], to: firstBoxOf[next.key], label: label ? clip(label, WIRE_LABEL_MAX) : null, width: 'bold' });
  });
  FAIL_WIRES.forEach(([from, to, label, offset, endOffset], at) => {
    const column = FLOW.findIndex((stage) => stage.key === from);
    // Below the deepest stage, so neither the leg nor the drop crosses a neighbour's boxes.
    const start = { x: columnX(column) + offset, y: deepestBottom + FAIL_POINT_DROP };
    const lane = CLOSED.find((entry) => entry.key === to);
    wires.push({
      kind: 'wire', id: `co-out-${at + 1}`, from: start, to: closedBoxId[to],
      label: clip(label, WIRE_LABEL_MAX), dashed: true, tone: 'fail', via: [{ x: columnX(lane.column) + endOffset, y: start.y }],
    });
  });

  return {
    warnings,
    content: {
      title: 'Job pipeline',
      caption: clip(`career-ops, ${prettyDate(today)}: each job sits in the column of its stage`, CAPTION_MAX),
      legend: [{ tone: 'plain', dashed: false, label: 'moves forward' }, { tone: 'fail', dashed: true, label: 'leaves the pipeline' }],
      elements: [...boxes, ...frames, ...wires],
    },
  };
}

function emptyBox(key, column, y) {
  return { kind: 'box', id: `co-empty-${key}`, title: 'No job here yet', at: { x: columnX(column), y }, width: BOX_WIDTH, lines: [], borderless: true, textSize: 'S' };
}

// ---------------------------------------------------------------- Glimmervoid's line format

/**
 * One element as the sparse JSON line Glimmervoid's encoder writes: fields in
 * its schema order, every field still at its default left out.
 */
export function elementLine(element) {
  if (element.kind === 'frame') {
    return JSON.stringify({ kind: 'frame', id: element.id, title: element.title, contains: element.contains, ...(element.collapsed ? { collapsed: true } : {}) });
  }
  if (element.kind === 'wire') {
    return JSON.stringify({
      kind: 'wire', id: element.id, from: element.from, to: element.to,
      ...(element.dashed ? { dashed: true } : {}),
      ...(element.tone && element.tone !== 'plain' ? { tone: element.tone } : {}),
      ...(element.width && element.width !== 'thin' ? { width: element.width } : {}),
      ...(element.label ? { label: element.label } : {}),
      ...(element.via ? { via: element.via } : {}),
      ...(element.fromSide ? { fromSide: element.fromSide } : {}),
      ...(element.toSide ? { toSide: element.toSide } : {}),
    });
  }
  return JSON.stringify({
    kind: 'box', id: element.id, title: element.title,
    ...(element.icon ? { icon: element.icon } : {}),
    place: { at: element.at },
    ...(element.width && element.width !== 220 ? { width: element.width } : {}),
    ...(element.borderless === true || element.borderless === false ? { borderless: element.borderless } : {}),
    ...(element.tone ? { tone: element.tone } : {}),
    ...(element.textSize && element.textSize !== 'M' ? { textSize: element.textSize } : {}),
    ...(element.lines.length > 0 ? { lines: element.lines.map(sparseLine) } : {}),
  });
}

function sparseLine(line) {
  return {
    text: line.text,
    ...(line.muted ? { muted: true } : {}),
    ...(line.style && line.style !== 'text' ? { style: line.style } : {}),
    ...(line.key ? { key: line.key } : {}),
  };
}

// Stack keys: Glimmervoid orders the elements of one kind by a base-62 key and
// keeps a key it reads as long as the keys of its kind rise along the file, so
// a file whose keys already rise is a fixed point of its encoder.
// This is board-document-core.ts's key arithmetic, ported unchanged.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const MIDDLE_KEY = 'V';
const MAX_MADE_KEY_LENGTH = 64;
const digitAt = (key, at) => DIGITS.indexOf(key[at] ?? '0');

function midpointKey(lower, upper) {
  if (upper !== null) {
    let shared = 0;
    while (shared < upper.length && (lower[shared] ?? '0') === upper[shared]) shared += 1;
    if (shared > 0) return upper.slice(0, shared) + midpointKey(lower.slice(shared), upper.slice(shared));
  }
  const lowerDigit = digitAt(lower, 0);
  const upperDigit = upper === null ? DIGITS.length : digitAt(upper, 0);
  if (upperDigit - lowerDigit > 1) return DIGITS[Math.round((lowerDigit + upperDigit) / 2)];
  if (upper !== null && upper.length > 1) return upper.slice(0, 1);
  return DIGITS[lowerDigit] + midpointKey(lower.slice(1), null);
}

function keyAfter(lower) {
  const raisable = [...lower].findIndex((character) => character !== 'z');
  if (raisable === -1) return `${lower}1`;
  return lower.slice(0, raisable) + DIGITS[digitAt(lower, raisable) + 1];
}

const keyBetween = (lower, upper) => (upper === null ? (lower === null ? MIDDLE_KEY : keyAfter(lower)) : midpointKey(lower ?? '', upper));

function keysBetween(lower, upper, count) {
  if (count === 0) return [];
  const middle = keyBetween(lower, upper);
  const lowerCount = Math.floor((count - 1) / 2);
  return [...keysBetween(lower, middle, lowerCount), middle, ...keysBetween(middle, upper, count - 1 - lowerCount)];
}

// ---------------------------------------------------------------- the document

function parseForeignLine(line) {
  try {
    const json = JSON.parse(line);
    if (json && typeof json === 'object' && typeof json.id === 'string') return { line, id: json.id, kind: json.kind, stack: typeof json.stack === 'string' ? json.stack : null };
  } catch {
    // kept verbatim below
  }
  return { line, id: null, kind: null, stack: null };
}

/** Lines of an existing document that this script does not own, in file order. */
export function foreignLinesOf(existingText) {
  if (!existingText) return [];
  const [, ...rest] = existingText.split('\n').filter((line) => line.trim() !== '');
  return rest.map(parseForeignLine).filter((entry) => entry.id === null || !entry.id.startsWith(OWNED_PREFIX));
}

/**
 * The whole board.jsonl: header, then every line sorted by id, ours given a
 * stack key above every foreign key of the same kind, foreign lines verbatim.
 */
export function encodeDocument(content, existingText = '') {
  const foreign = foreignLinesOf(existingText);
  const header = JSON.stringify({ format: DOCUMENT_FORMAT, version: DOCUMENT_VERSION, title: content.title, caption: content.caption, legend: content.legend });

  const ownedByKind = new Map();
  for (const element of content.elements) {
    if (!element.id.startsWith(OWNED_PREFIX)) throw new Error(`element ${element.id} does not start with ${OWNED_PREFIX}`);
    ownedByKind.set(element.kind, [...(ownedByKind.get(element.kind) ?? []), element]);
  }
  const lineById = new Map();
  for (const [kind, elements] of ownedByKind) {
    const foreignKeys = foreign.filter((entry) => entry.kind === kind && entry.stack !== null).map((entry) => entry.stack).sort();
    const keys = keysBetween(foreignKeys.at(-1) ?? null, null, elements.length);
    if (keys.some((key) => key.length > MAX_MADE_KEY_LENGTH)) throw new Error(`stack keys for ${kind} elements grew past ${MAX_MADE_KEY_LENGTH} characters`);
    elements.forEach((element, at) => {
      const line = elementLine(element);
      lineById.set(element.id, `${line.slice(0, -1)},"stack":${JSON.stringify(keys[at])}}`);
    });
  }
  const sortableForeign = foreign.filter((entry) => entry.id !== null);
  for (const entry of sortableForeign) lineById.set(entry.id, entry.line);
  const sortedIds = [...lineById.keys()].sort();
  const unreadable = foreign.filter((entry) => entry.id === null).map((entry) => entry.line);
  return [header, ...sortedIds.map((id) => lineById.get(id)), ...unreadable].join('\n').concat('\n');
}

// ---------------------------------------------------------------- reading the data folder

const readIfPresent = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

export function readData(trackerPath) {
  if (!existsSync(trackerPath)) throw new Error(`no tracker at ${trackerPath}`);
  const siblings = dirname(trackerPath);
  return {
    tracker: parseTracker(readFileSync(trackerPath, 'utf8')),
    pending: parsePending(readIfPresent(join(siblings, 'pipeline.md'))),
    statusLog: parseStatusLog(readIfPresent(join(siblings, 'status-log.tsv'))),
    scan: parseLastScan(readIfPresent(join(siblings, 'scan-runs.tsv'))),
  };
}

/**
 * Write the board under a data root (boards/pipeline/board.jsonl); leaves the
 * file untouched when nothing changed. The tracker and its sibling files are
 * found the way career-ops finds them, unless trackerPath says otherwise.
 */
export function writeBoard(root, { today = localToday(), dryRun = false, trackerPath = resolveTrackerPath(root), resolveStatus = builtinStatusResolver } = {}) {
  const { content, warnings } = buildBoard({ ...readData(trackerPath), today, resolveStatus });
  const target = join(root, BOARD_RELATIVE_PATH);
  const existing = readIfPresent(target);
  const text = encodeDocument(content, existing);
  const changed = text !== existing;
  if (changed && !dryRun) {
    mkdirSync(dirname(target), { recursive: true });
    const scratch = `${target}.${process.pid}.tmp`;
    writeFileSync(scratch, text);
    renameSync(scratch, target);
  }
  return { target, changed, warnings, elements: content.elements.length, text };
}

// ---------------------------------------------------------------- CLI

async function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const today = option('--today');
  if (today !== undefined && !isIsoDate(today)) throw new Error('--today takes YYYY-MM-DD');
  const root = option('--root') ?? getCareerOpsRoot();
  const dryRun = argv.includes('--dry-run');
  const result = writeBoard(root, { today, dryRun, resolveStatus: await loadStatusResolver() });
  for (const warning of result.warnings) console.error(`warning: ${warning}`);
  console.log(JSON.stringify({ board: result.target, elements: result.elements, changed: result.changed, dryRun }));
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`glimmervoid-board: ${error.message}`);
    process.exit(1);
  });
}
