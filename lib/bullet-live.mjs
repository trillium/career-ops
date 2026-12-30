/**
 * bullet-live.mjs — the lines of a live résumé, and saving an edit to a line's bead.
 *
 * A line here is what bullet-versions.mjs calls a line (the summary and each
 * experience bullet, by ref), read from the résumé as lavish-live.mjs resolves
 * it: bound lines show their bead's current text.
 *
 * Saving writes the bead's description and nothing else. A
 * `confirmed:<hash>` label is bound to the old wording, so it lapses by
 * itself and the bead reads STALE; no code path here adds a confirmation.
 *
 * Two writers can meet on one bead (a person on the page, an agent on the
 * command line), so a save names the text it was made from: `base`, the hash
 * the line had when it was read. A bead that has moved on since is not
 * overwritten unless the caller says so with `force`.
 *
 * Flags are the checks the repo already runs on a bullet, reported and never
 * blocking: bead-typecheck.mjs's shape rules for the line's role and
 * cv-voice.mjs's wording rules (the list modes/_writing.md points to), plus
 * the [N] placeholder bullet-versions.mjs refuses to apply. Nothing here
 * scores, orders or recommends a wording.
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { checkBead, roleOfRef } from '../bead-typecheck.mjs';
import { candidateOwnWords, voiceIssues } from '../cv-voice.mjs';
import { getCareerOpsRoot } from '../path-resolver.mjs';
import { itemsFor } from '../payload-beads.mjs';
import { classifyBead, hashOf, writeBeadText } from '../resume-beads.mjs';

/**
 * A test for "is this line about <subject>", over the line's text, its bead's
 * title and its labels. Words match as word starts: "testing" matches "tests",
 * "tested" and "ApprovalTests" but not "latest". Words separated by spaces must
 * all be there; a comma starts an alternative ("testing, vitest, QA"). An empty
 * subject matches every line.
 */
export function aboutMatcher(about) {
  const stem = (w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
  const wordStart = (w) => new RegExp(`(^|[^a-z0-9])${stem(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  const alternatives = String(about ?? '').toLowerCase().split(',')
    .map((part) => part.split(/\s+/).filter(Boolean).map(wordStart))
    .filter((words) => words.length);
  if (!alternatives.length) return () => true;
  return (...parts) => {
    const hay = parts.flat().filter(Boolean).join(' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return alternatives.some((words) => words.every((w) => w.test(hay)));
  };
}

/** The candidate's own writing the voice check compares against, or null with no cv.md. */
export function voiceSource(root = getCareerOpsRoot()) {
  const cv = join(root, 'cv.md');
  if (!existsSync(cv)) return null;
  return `${readFileSync(cv, 'utf8')}\n${candidateOwnWords(root)}`;
}

/**
 * The existing checks, run on one line's text. `source` is voiceSource(); with
 * none, numbers cannot be traced to cv.md and are not checked.
 * @returns {{check: 'shape'|'voice'|'placeholder', problem: string}[]}
 */
export function lineFlags(ref, text, { source = null } = {}) {
  const flags = checkBead(roleOfRef(ref), { description: text }).map((problem) => ({ check: 'shape', problem }));
  const dashFlagged = flags.some((f) => /dash/.test(f.problem));
  for (const issue of voiceIssues(text, source ?? '')) {
    if (issue.kind === 'em-dash' && dashFlagged) continue;
    if (issue.kind === 'invented-number' && source === null) continue;
    flags.push({
      check: 'voice',
      problem: issue.kind === 'banned-phrase' ? `stock phrase "${issue.value}"`
        : issue.kind === 'invented-number' ? `number ${issue.value} is not in cv.md`
          : `contains an ${issue.value}`,
    });
  }
  if (/\[N\]/.test(text)) flags.push({ check: 'placeholder', problem: 'has an [N] placeholder: fill in the number or drop it' });
  return flags;
}

/**
 * Every line of a resolved résumé ({ payload, side, idx } from lavish-live's
 * resolveLive or renderLive), in résumé order.
 *
 *   text      what the editor loads: the bead's description when the line is
 *             editable, else what the résumé shows
 *   hash      the bead text's hash, the `base` a save must name
 *   editable  the bead holds this line's text as one plain line
 */
export function liveLines({ payload, side, idx }, { lines, about = '', source = null } = {}) {
  const items = new Map(itemsFor(payload, side, idx).map((it) => [it.ref, it]));
  const matches = aboutMatcher(about);
  return lines.map((pl, n) => {
    const it = items.get(pl.ref);
    const hit = it?.beadId ? idx.get(it.beadId) : null;
    const yamlSummary = pl.ref === 'summary' && /^\s*careerSummary:/.test(hit?.bead.description ?? '');
    const editable = !!it?.pullable && !yamlSummary;
    const why = editable ? null
      : !it?.beadId ? 'no bead is bound to this line'
        : it.missing ? `bead ${it.beadId} no longer exists`
          : yamlSummary ? 'the summary bead is a careerSummary block; edit it with resume-yaml.mjs'
            : 'the bead does not hold this line as one plain line of text';
    const text = editable ? hit.bead.description : pl.source;
    return {
      n,
      ref: pl.ref,
      where: pl.where,
      text,
      shown: pl.source,
      bead: it?.beadId ?? null,
      store: hit?.store ?? null,
      status: it?.status ?? 'UNMAPPED',
      hash: hit ? hashOf(hit.bead.description) : null,
      labels: hit?.bead.labels ?? [],
      editable,
      ...(why ? { why } : {}),
      flags: lineFlags(pl.ref, text, { source }),
      about: matches(text, hit?.bead.title, hit?.bead.labels),
    };
  });
}

export function findLine(lines, key) {
  const k = String(key ?? '').trim();
  const line = /^\d+$/.test(k) ? lines[+k] : lines.find((l) => l.ref === k || l.bead === k || (k.toLowerCase() === 'summary' && l.ref === 'summary'));
  if (!line) throw new Error(`no line ${JSON.stringify(key)} (0 to ${lines.length - 1}, a ref, or a bead id)`);
  return line;
}

/** One line of prose: a pasted line break is a space, not a second paragraph. */
export const oneLine = (text) => String(text ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();

/**
 * Save `text` to the bead behind `line` (a liveLines() record read just now).
 *
 * @returns {{saved: true, bead: string, store: string, was: object, now: object, lapsed: boolean, flags: object[]}
 *   | {saved: false, conflict: {hash: string, text: string}}
 *   | {saved: false, same: true}}
 * `lapsed` is true when the save took a CONFIRMED bead out of that state.
 */
export function saveLine(line, text, { base = null, force = false, source = null } = {}) {
  if (!line.editable) throw new Error(`${line.ref}: ${line.why}`);
  const next = oneLine(text);
  if (!next) throw new Error('empty text');
  if (!force && !base) throw new Error('a save names the text it was made from: pass base (the hash this line had when you read it), or force');
  if (!force && base !== line.hash) return { saved: false, conflict: { hash: line.hash, text: line.text } };
  if (next === line.text) return { saved: false, same: true };
  writeBeadText(line.store, line.bead, next);
  const now = classifyBead({ description: next, labels: line.labels });
  return {
    saved: true,
    bead: line.bead,
    store: line.store,
    was: { hash: line.hash, text: line.text, status: line.status },
    now: { hash: now.currentHash, text: next, status: now.status },
    lapsed: line.status === 'CONFIRMED' && now.status !== 'CONFIRMED',
    flags: lineFlags(line.ref, next, { source }),
  };
}
