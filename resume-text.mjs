#!/usr/bin/env node
/**
 * resume-text.mjs — the exact text of a generated résumé PDF, looked up by ID.
 *
 *   node resume-text.mjs <id>             print that résumé's text
 *   node resume-text.mjs add <file.pdf>   save the PDF's text and print its ID
 *
 * The ID is r- plus the first 12 hex digits of the PDF's SHA-256, so it names one
 * build of one résumé: a rebuilt PDF gets a new ID and the old ID keeps the old
 * text. The text is read from the PDF itself (pdftotext, or macOS PDFKit when
 * poppler is missing), never from the payload, which can be edited afterwards.
 *
 * Records live in <data>/output/resume-text/<id>.json and travel with the data.
 * Exit: 0 ok · 2 usage · 3 unknown ID or unreadable PDF.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { getCareerOpsRoot } from './path-resolver.mjs';

const USAGE = 'usage: node resume-text.mjs <id> | add <file.pdf>';
const fail = (code, message) => { console.error(message); process.exit(code); };
const idFor = bytes => `r-${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}`;
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const PDFKIT = `ObjC.import('Quartz');
function run(argv) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (doc.isNil()) throw new Error('not a readable PDF');
  return ObjC.unwrap(doc.string);
}`;

function pdfText(pdf) {
  const tools = process.env.PDFTOTEXT ? [process.env.PDFTOTEXT] : ['pdftotext', '/opt/homebrew/bin/pdftotext'];
  for (const tool of tools) {
    try { return run(tool, ['-enc', 'UTF-8', pdf, '-']); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  if (process.platform === 'darwin') return run('osascript', ['-l', 'JavaScript', '-e', PDFKIT, pdf]);
  throw new Error('pdftotext not found (install poppler or set PDFTOTEXT)');
}

const args = process.argv.slice(2);
const output = join(getCareerOpsRoot(), 'output');
const store = join(output, 'resume-text');
const recordPath = id => join(store, `${id}.json`);

if (args.length === 2 && args[0] === 'add') {
  const pdf = resolve(args[1]);
  let id, text;
  try {
    id = idFor(readFileSync(pdf));
    if (!existsSync(recordPath(id))) text = pdfText(pdf).replace(/\f/g, '').trim();
  } catch (err) { fail(3, `cannot read ${pdf}: ${err.message}`); }
  if (text !== undefined) {
    if (!text) fail(3, `no text found in ${pdf}`);
    mkdirSync(store, { recursive: true });
    writeFileSync(recordPath(id), `${JSON.stringify({ version: 1, id, pdf: basename(pdf), text }, null, 2)}\n`);
  }
  console.log(id);
} else if (args.length === 1 && args[0] !== 'add') {
  const [id] = args;
  if (!/^r-[0-9a-f]{12}$/.test(id)) fail(2, `not a résumé ID: ${id}\n${USAGE}`);
  if (!existsSync(recordPath(id))) fail(3, `no résumé saved under ${id}; if it is new, pull the data repo first`);
  const record = JSON.parse(readFileSync(recordPath(id), 'utf8'));
  const current = join(output, record.pdf);
  if (existsSync(current) && idFor(readFileSync(current)) !== id) {
    console.error(`note: ${record.pdf} has been rebuilt since; this is the text of the earlier PDF ${id}`);
  }
  console.log(record.text);
} else {
  fail(2, USAGE);
}
