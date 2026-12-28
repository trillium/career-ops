#!/usr/bin/env node
/**
 * resume-show.mjs — what is on this résumé: headings, bullets, bold, layout.
 *
 *   node resume-show.mjs <payload.json> [--pdf <file.pdf>] [--json] [--out <file>] [--no-write]
 *
 * Reads the payload build-cv-html.mjs renders. With --pdf it also reports page,
 * third of the page, line count and short last lines (needs poppler's
 * pdftotext; set PDFTOTEXT to point at it).
 *
 * Line ids are remembered in <payload>.ids.json so they survive reordering and
 * editing; --no-write leaves no file behind. The payload and cv.md are never
 * changed. Bead ids come from <payload>.beads.json when payload-beads.mjs wrote
 * one. Approval state is resume-beads.mjs's job.
 *
 * Exit: 0 ok · 2 usage · 3 unreadable input.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { listItems, assignIds } from './lib/resume-data.mjs';
import { extractWords, locate } from './lib/resume-layout.mjs';

const USAGE = 'usage: node resume-show.mjs <payload.json> [--pdf <file.pdf>] [--json] [--out <file>] [--no-write]';

const fail = (code, message) => { console.error(message); process.exit(code); };
const readJson = path => {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (err) { return fail(3, `cannot read ${path}: ${err.message}`); }
};

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      pdf: { type: 'string' }, json: { type: 'boolean' }, out: { type: 'string' },
      'no-write': { type: 'boolean' }, help: { type: 'boolean' },
    },
  });
} catch (err) { fail(2, `${err.message}\n${USAGE}`); }
const { values, positionals } = args;
if (values.help) { console.log(USAGE); process.exit(0); }
if (positionals.length !== 1) fail(2, USAGE);

const payloadPath = resolve(positionals[0]);
const stem = payloadPath.replace(/\.json$/i, '');
const idsPath = `${stem}.ids.json`;
const beadsPath = `${stem}.beads.json`;
const inputs = [payloadPath, idsPath, beadsPath, values.pdf && resolve(values.pdf)];
if (values.out && inputs.includes(resolve(values.out))) fail(2, '--out would overwrite an input file');

const payload = readJson(payloadPath);
const { items: raw, notRendered } = listItems(payload);
const { items: withIds, memory } = assignIds(raw, existsSync(idsPath) ? readJson(idsPath).items : []);
const bindings = existsSync(beadsPath) ? readJson(beadsPath).bindings ?? {} : {};

let items = withIds;
let pdfNote = values.pdf ? null : 'no --pdf given, so layout is not reported';
if (values.pdf) {
  try {
    if (!existsSync(values.pdf)) throw new Error(`no such file: ${values.pdf}`);
    items = locate(items, extractWords(resolve(values.pdf)));
  } catch (err) {
    pdfNote = `layout not reported: ${err.code === 'ENOENT' ? 'pdftotext not found' : err.message}`;
  }
}

const lines = items.map(({ group, find, ...item }, i) => ({
  n: i + 1, ...item, bead: bindings[item.ref]?.bead ?? null,
}));
const bullets = lines.filter(l => l.kind === 'bullet');
const data = {
  version: 1,
  payload: basename(payloadPath),
  pdf: values.pdf && !pdfNote ? basename(values.pdf) : null,
  note: pdfNote,
  lines,
  emphasis: {
    boldPhrases: lines.flatMap(l => l.bold.map(phrase => ({
      phrase, id: l.id, page: l.layout?.page ?? null, where: l.layout?.where ?? null,
    }))),
    bullets: bullets.length,
    bulletsWithoutBold: bullets.filter(l => !l.bold.length).length,
  },
  notOnPage: lines.filter(l => l.layout === null).map(l => l.id),
  notRendered,
};

if (!values['no-write']) writeFileSync(idsPath, `${JSON.stringify({ version: 1, items: memory }, null, 2)}\n`);
if (values.out) writeFileSync(values.out, `${JSON.stringify(data, null, 2)}\n`);
if (values.json) console.log(JSON.stringify(data));
else print(data);

function print(d) {
  if (d.note) console.log(`(${d.note})`);
  let section = null;
  for (const l of d.lines) {
    if (l.section !== section) console.log(`\n${(section = l.section).toUpperCase()}`);
    let at = l.layout === null ? 'NOT FOUND ON PAGE' : '';
    if (l.layout) {
      const tail = l.layout.shortTail ? `, short last line (${l.layout.lastLineWords} words)` : '';
      at = `page ${l.layout.page} ${l.layout.where}, ${l.layout.lines} line(s)${tail}`;
    }
    const extra = [at, l.bold.length ? `bold: ${l.bold.join(' | ')}` : ''].filter(Boolean).join(' · ');
    const dates = l.dates ? ` (${l.dates})` : '';
    console.log(`${l.kind === 'bullet' ? '    ' : '  '}[${l.id}] ${l.text}${dates}${extra ? `\n        ${extra}` : ''}`);
  }
  const e = d.emphasis;
  console.log(`\n${e.boldPhrases.length} bold phrase(s); ${e.bulletsWithoutBold} of ${e.bullets} bullets have none.`);
  if (d.notRendered.length) console.log(`In the payload but never printed: ${d.notRendered.join(', ')}`);
}
