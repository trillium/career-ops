/**
 * resume-layout.mjs — where each line of a payload landed on the rendered PDF.
 *
 * Reads `pdftotext -bbox-layout` output (poppler) and matches items on letters
 * and digits only, so hyphenation, ligatures, dash normalisation and
 * upper-casing do not break the match.
 */
import { execFileSync } from 'node:child_process';

// Same threshold as resume-docx layout-check: a tail of 1-4 words.
export const SHORT_TAIL_MAX_WORDS = 4;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? m;
  return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
});
// generate-pdf.mjs prints these symbols as words, so match them the same way.
const SPELLED = { '\u2192': 'to', '\u2190': 'from', '\u20AC': 'EUR', '\u00A3': 'GBP' };
const key = s => s.replace(/[\u2192\u2190\u20AC\u00A3]/g, c => SPELLED[c])
  .normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function readWords(xml) {
  const out = [];
  let page = 0;
  let height = 0;
  let line = 0;
  const re = /<page [^>]*height="([\d.]+)"|<line\b[^>]*>|<word [^>]*yMin="([\d.]+)"[^>]*>([^<]*)<\/word>/g;
  for (const m of xml.matchAll(re)) {
    if (m[1]) { page++; height = Number(m[1]); continue; }
    if (m[3] === undefined) { line++; continue; }
    const k = key(decode(m[3]));
    if (k) out.push({ key: k, page, line, y: Number(m[2]) / height });
  }
  return out;
}

export function extractWords(pdfPath, bin = process.env.PDFTOTEXT || 'pdftotext') {
  return readWords(execFileSync(bin, ['-bbox-layout', pdfPath, '-'], { encoding: 'utf8', maxBuffer: 32e6 }));
}

const third = y => (y < 1 / 3 ? 'top' : y < 2 / 3 ? 'middle' : 'bottom');

/** Returns items with a `layout` field: null when the text is not on the page. */
export function locate(items, words) {
  let stream = '';
  const owner = [];
  words.forEach((w, i) => {
    stream += w.key;
    for (let c = 0; c < w.key.length; c++) owner.push(i);
  });
  const used = [];
  const free = (a, b) => used.every(([x, y]) => b <= x || a >= y);

  // Longest first, so a short line cannot claim text inside a longer one.
  const order = items.map((item, i) => [key(item.find ?? item.text), i]).sort((a, b) => b[0].length - a[0].length);
  const layout = new Array(items.length).fill(null);
  for (const [needle, i] of order) {
    if (!needle) continue;
    let at = stream.indexOf(needle);
    while (at !== -1 && !free(at, at + needle.length)) at = stream.indexOf(needle, at + 1);
    if (at === -1) continue;
    used.push([at, at + needle.length]);
    const hit = words.slice(owner[at], owner[at + needle.length - 1] + 1);
    const lines = [...new Set(hit.map(w => w.line))];
    const lastLineWords = hit.filter(w => w.line === lines.at(-1)).length;
    layout[i] = {
      page: hit[0].page,
      where: third(hit[0].y),
      lines: lines.length,
      lastLineWords,
      shortTail: lines.length > 1 && lastLineWords <= SHORT_TAIL_MAX_WORDS,
      splitAcrossPages: hit[0].page !== hit.at(-1).page,
    };
  }
  return items.map((item, i) => ({ ...item, layout: layout[i] }));
}
