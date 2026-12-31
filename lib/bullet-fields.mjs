/**
 * bullet-fields.mjs — every text the live résumé page shows, by name, and saving one where it lives.
 *
 * lib/bullet-live.mjs knows the lines a reader steps through: the summary and
 * each bullet. The page shows more than lines: a job's title, company and
 * place, the name and contacts at the top, dates, skills, education. A field
 * is any one of those texts, named by its place in the résumé as the page
 * shows it:
 *
 *   summary, experience[1].bullets[0]          a line
 *   experience[1].role | .company | .location  a job's heading
 *   candidate.name | .title | .email ...       the heading of the résumé
 *   experience[1].period, skills[0].items[2]   any other text
 *
 * Each field has one home, the place the page reads it from, and a save goes
 * there and nowhere else:
 *
 *   a line                 its bead's description (saveLine), or the
 *                          Experience item of a `careerSummary:` block
 *   role/company/location  the `position:` / `company:` / `location:` line of
 *                          the job's frame bead, as resume-yaml.mjs writes it
 *   candidate.*            the header bead's `header:` block
 *   anything else          the payload file (a .bak of it is kept)
 *
 * The page shows jobs and bullets in the order the résumé bead's manifest
 * gives, which need not be the payload file's order. So a field of the page is
 * traced to its place in the file, never assumed to sit at the same index:
 * the caller resolves a copy of the file whose every text is replaced by its
 * own path (pathMarked) and each field reads off the path that landed in its
 * place. A text that did not come through that way is one a bead supplied.
 *
 * The rules of a line's save hold for every field. A save names the hash the
 * field had when it was read (`base`) and is refused when its home has moved
 * on since, and nothing here adds a `confirmed:<hash>` label. A confirmation
 * covers a bead's whole description, so saving one field of a frame or header
 * bead lapses that bead's confirmation, and the hash of a bead-held field is
 * the hash of its bead's description.
 */

import * as yaml from 'js-yaml';
import { copyFileSync, readFileSync } from 'fs';
import { checkBead } from '../bead-typecheck.mjs';
import { frameFields, summaryTextOf, withHeaderBead, writeJsonAtomic } from '../payload-beads.mjs';
import { classifyBead, hashOf, writeBeadText } from '../resume-beads.mjs';
import { lineFlags, oneLine, saveLine } from './bullet-live.mjs';

// Never part of a résumé's text, so a marked text cannot be taken for a real one.
const MARK = '\u0001';
const FRAME_KEYS = { role: 'position', company: 'company', location: 'location' };
const HEADER_PARTS = /^candidate\.(name|title|email|location|(?:linkedin|github|portfolio)\.(?:url|display))$/;

const keysOf = (path) => path.match(/[^.[\]]+/g) || [];
const at = (value, path) => keysOf(path).reduce((v, key) => (v == null ? undefined : v[key]), value);

function texts(value, path = '', out = []) {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => texts(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) texts(v, path ? `${path}.${k}` : k, out);
  return out;
}

/** A copy of a payload in which every text is its own path, marked. */
export function pathMarked(payload, path = '') {
  if (typeof payload === 'string') return MARK + path;
  if (Array.isArray(payload)) return payload.map((v, i) => pathMarked(v, `${path}[${i}]`));
  if (payload && typeof payload === 'object') return Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, pathMarked(v, path ? `${path}.${k}` : k)]));
  return payload;
}

/** The header texts a header bead supplies, read the way the page reads them. */
const headerText = (description, part) => at(withHeaderBead({}, { description }).candidate, part);

/**
 * Every field of a resolved résumé, in the order the payload lists them.
 *
 *   live     { payload, side, idx } from lavish-live's resolveLive or renderLive
 *   lines    liveLines() of the same résumé
 *   marked   the payload resolveLive gives for pathMarked(<the payload file>)
 *            with the same beads
 *
 * A field: { field, text, hash, home: 'bead' | 'payload' | null, editable },
 * plus `line` (its number), `flags` and `about` for a line, `bead`, `store` and
 * `status` when a bead is behind it, `path` (its place in the payload file)
 * when the file holds it, and `why` when it cannot be saved here.
 */
export function pageFields({ payload, side, idx }, { lines, marked }) {
  const lineByRef = new Map(lines.map((l) => [l.ref, l]));
  const sourceOf = (path) => { const v = at(marked, path); return typeof v === 'string' && v.startsWith(MARK) ? v.slice(1) : null; };
  const inFile = (path, text, more = {}) => ({ field: path, text, hash: hashOf(text), home: 'payload', path: sourceOf(path), editable: true, ...more });
  const inBead = (path, text, hit, more) => ({ field: path, text, hash: hashOf(hit.bead.description), home: 'bead', bead: hit.bead.id, store: hit.store, status: hit.status, editable: true, ...more });
  const header = idx.get(side.bindings.candidate?.bead) ?? null;
  const out = [];
  const done = new Set();

  for (const [path, text] of texts(payload)) {
    const ref = path === 'summary' ? path : /^(experience\[\d+\]\.bullets\[\d+\])(?:\.text)?$/.exec(path)?.[1];
    const line = ref ? lineByRef.get(ref) : null;
    if (line) {
      if (done.has(ref)) continue;
      done.add(ref);
      const hit = line.bead ? idx.get(line.bead) : null;
      const block = ref === 'summary' && hit && /^\s*careerSummary:/.test(hit.bead.description ?? '') ? summaryTextOf(hit.bead.description) : null;
      const more = { line: line.n, flags: line.flags, about: line.about };
      if (line.editable) out.push(inBead(ref, line.text, hit, { ...more, kind: 'line' }));
      else if (block) out.push(inBead(ref, block, hit, { ...more, kind: 'summary-block' }));
      else if (sourceOf(path)) out.push(inFile(path, text, { ...more, field: ref }));
      else out.push({ field: ref, ...more, text: line.text, hash: line.hash, home: null, bead: line.bead, editable: false, why: line.why });
      continue;
    }
    if (sourceOf(path)) { out.push(inFile(path, text)); continue; }
    const job = /^experience\[(\d+)\]\.(role|company|location)$/.exec(path);
    const frame = job ? idx.get(side.bindings[`experience[${job[1]}]#frame`]?.bead) : null;
    if (frame && frameFields(frame.bead.description)[job[2]] === text) { out.push(inBead(path, text, frame, { kind: 'frame', part: job[2] })); continue; }
    const part = HEADER_PARTS.exec(path)?.[1];
    if (part && header && headerText(header.bead.description, part) === text) { out.push(inBead(path, text, header, { kind: 'header', part })); continue; }
    out.push({ field: path, text, hash: hashOf(text), home: null, editable: false, why: 'a bead supplies this text in a shape this tool does not write (an award, or a block it cannot read back); edit that bead' });
  }
  return out;
}

/**
 * One field, by its name, a line's number, the id of a bead that holds exactly
 * one field, or `selected` (the line selected on the open page).
 */
export function findField(fields, key, { selected = null } = {}) {
  let k = String(key ?? '').trim();
  if (/^(selected|here)$/i.test(k)) {
    if (!selected) throw new Error('no page is open, so no line is selected: name the field');
    k = selected;
  }
  if (/^\d+$/.test(k)) {
    const line = fields.find((f) => f.line === +k);
    if (!line) throw new Error(`no line ${k}`);
    return line;
  }
  const named = fields.find((f) => f.field === k);
  if (named) return named;
  const held = fields.filter((f) => f.bead === k);
  if (held.length === 1) return held[0];
  if (held.length) throw new Error(`bead ${k} holds ${held.length} fields (${held.map((f) => f.field).join(', ')}): name one`);
  throw new Error(`no field ${JSON.stringify(key)}: give a field's name (experience[0].role), a line's number, a bead that holds one field, or "selected"`);
}

/** A bead's description with one field of it reworded, by the field's kind. */
function reworded(field, description, next) {
  if (field.kind === 'summary-block') {
    const doc = yaml.load(description);
    doc.careerSummary.find((i) => /^experience$/i.test(String(i?.title ?? '').trim())).text = next;
    return yaml.dump(doc, { lineWidth: -1 });
  }
  if (field.kind === 'frame') {
    const line = new RegExp(`^(\\s*[•*-]?\\s*${FRAME_KEYS[field.part]}:\\s*).+$`, 'm');
    // Plain when YAML reads it back as the same text, quoted when it would not (a colon, a leading mark).
    for (const scalar of [next, yaml.dump(next, { lineWidth: -1 }).trimEnd(), JSON.stringify(next)]) {
      const out = description.replace(line, (m, lead) => `${lead}${scalar}`);
      if (frameFields(out)[field.part] === next && !checkBead('frame', { description: out }).some((p) => /does not parse/.test(p))) return out;
    }
    throw new Error(`${field.field}: this text cannot be written on one "${FRAME_KEYS[field.part]}:" line`);
  }
  const doc = yaml.load(description);
  const h = doc.header;
  const [kind, side] = field.part.split('.');
  if (kind === 'name') h.name = next;
  else if (kind === 'title') h.title = Array.isArray(h.title) ? next.split(/\s*·\s*/).filter(Boolean) : next;
  else {
    // The page shows the last contact of a kind, so that is the one to reword.
    const contact = h.contacts.findLast((c) => c?.kind === kind);
    contact[side === 'url' ? 'url' : 'label'] = next;
  }
  return yaml.dump(doc, { lineWidth: -1 });
}

const READ_BACK = {
  'summary-block': (description) => summaryTextOf(description),
  frame: (description, field) => frameFields(description)[field.part],
  header: (description, field) => headerText(description, field.part),
};
const ROLE = { 'summary-block': 'summary', frame: 'frame', header: 'header' };

/**
 * Save `text` to the home of `field` (a pageFields() record read just now).
 *
 *   live, lines   what pageFields() was given
 *   payloadPath   the payload file, for a field it holds
 *
 * @returns {{saved: true, field: string, home: string, bead?: string, store?: string, was: object, now: object, lapsed: boolean, flags: object[]}
 *   | {saved: false, conflict: {hash: string, text: string}}
 *   | {saved: false, same: true}}
 */
export function saveField(field, text, { live, lines, payloadPath, base = null, force = false, source = null }) {
  if (!field.editable) throw new Error(`${field.field}: ${field.why}`);
  if (field.kind === 'line') {
    const out = saveLine(lines.find((l) => l.ref === field.field), text, { base, force, source });
    return out.saved ? { ...out, field: field.field, home: 'bead' } : out;
  }
  const next = oneLine(text);
  if (!next) throw new Error('empty text');
  if (!force && !base) throw new Error('a save names the text it was made from: pass base (the hash this field had when you read it), or force');
  if (!force && base !== field.hash) return { saved: false, conflict: { hash: field.hash, text: field.text } };
  if (next === field.text) return { saved: false, same: true };

  if (field.home === 'payload') {
    const disk = JSON.parse(readFileSync(payloadPath, 'utf8'));
    const keys = keysOf(field.path);
    const last = keys.pop();
    const holder = keys.reduce((v, key) => (v == null ? undefined : v[key]), disk);
    if (typeof holder?.[last] !== 'string') throw new Error(`${field.field}: the payload file no longer has a text at ${field.path}`);
    if (!force && holder[last] !== field.text) return { saved: false, conflict: { hash: hashOf(holder[last]), text: holder[last] } };
    copyFileSync(payloadPath, `${payloadPath}.bak`);
    holder[last] = next;
    writeJsonAtomic(payloadPath, disk);
    return { saved: true, field: field.field, home: 'payload', path: field.path, was: { hash: field.hash, text: field.text }, now: { hash: hashOf(next), text: next }, lapsed: false, flags: [] };
  }

  const hit = live.idx.get(field.bead);
  const description = reworded(field, hit.bead.description, next);
  if (READ_BACK[field.kind](description, field) !== next) throw new Error(`${field.field}: the bead would not read back as this text, so nothing was saved`);
  const problems = (d) => checkBead(ROLE[field.kind], { description: d });
  const before = problems(hit.bead.description);
  const broke = problems(description).filter((p) => !before.includes(p));
  if (broke.length) throw new Error(`${field.field}: not saved, bead ${field.bead} would no longer pass its shape check (${broke.join('; ')})`);
  writeBeadText(field.store, field.bead, description);
  const now = classifyBead({ description, labels: hit.bead.labels });
  return {
    saved: true,
    field: field.field,
    home: 'bead',
    bead: field.bead,
    store: field.store,
    was: { hash: field.hash, text: field.text, status: field.status },
    now: { hash: now.currentHash, text: next, status: now.status },
    lapsed: field.status === 'CONFIRMED' && now.status !== 'CONFIRMED',
    flags: field.kind === 'summary-block' ? lineFlags('summary', next, { source }) : problems(description).map((problem) => ({ check: 'shape', problem })),
  };
}
