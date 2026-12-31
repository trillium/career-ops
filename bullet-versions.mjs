#!/usr/bin/env node

/**
 * bullet-versions.mjs — many versions of each résumé line, read and picked by a human.
 *
 * The bullet-review step in modes/_custom.md writes ONE rewrite per weak bullet
 * and judges it by rule. That leaves the candidate reviewing a single guess.
 * This tool holds a SPREAD instead: for every line of a tailored-CV payload (the
 * summary and each experience bullet) it keeps the line as it stands, the facts
 * the line leans on, and any number of versions written from different angles
 * (outcome-first, problem-first, plain-English, short ...). The candidate reads
 * them and accepts the ones they want. Nothing here scores, ranks, orders by
 * merit or recommends a version: the only judgment recorded is the human's pick.
 *
 * Two views of one file:
 *
 *   output/payload-X.json            the tailored payload (unchanged by default)
 *   output/payload-X.versions.json   the spread: lines, claims, versions, picks
 *
 *   - an agent reads `show` (compact JSON) and writes with `add` (a JSON blob);
 *   - a human reads `serve` (a local web page with Accept buttons) or `render`
 *     (a static copy of the same page).
 *
 * The served page is live. It shows the résumé itself, built by the résumé
 * template and laid out as the sheets it prints on (lib/bullet-paper.mjs: paper
 * size, page margins, page breaks where the PDF breaks), and repaints a line
 * within a few seconds of its bead changing, whoever changed it (the page, an
 * agent's `edit`, any other bead tool). lavish-live.mjs does the reading and
 * the repainting; this page adds no second copy of either.
 *
 * Layout: the paper is a portrait page, and menus above it with an editor
 * below take a third of a wide window's height from it. On a window much
 * wider than it is tall they sit in one column beside the paper instead, which
 * then has the whole height (`Side panels`, or S; a choice made there is kept,
 * and until one is made the layout follows the window). `Page` zoom fits a
 * whole sheet in the pane.
 *
 * Editing: one editor, under the paper or beside it. It loads the selected line's bead
 * text; Save writes that bead (lib/bullet-live.mjs) and Add keeps the wording
 * as one more version instead. A save never confirms: the bead's
 * `confirmed:<hash>` label is for the old wording, so the line reads STALE
 * until a person confirms it the usual way. If the bead changed after the
 * editor loaded it, the page says so and shows the new text before anything is
 * overwritten. Agents edit with `lines` (read, with each line's hash) and
 * `edit --base=<hash>` (write); the same rule refuses a stale base.
 *
 * Each save runs the checks the repo already has for a bullet (bead-typecheck's
 * shape rules, cv-voice's wording rules) and shows what fails. They flag; they
 * do not block, and they do not grade a wording against another.
 *
 * `--about=<subject>` (or the About box) puts the lines on a subject forward,
 * e.g. `--about=testing` or `--about="testing, vitest, QA"`: other lines dim
 * and line stepping skips them.
 *
 * The page's own tool: an agent working beside the reader asks the page where
 * the reader is, and saves through it. Each open copy of the page tells the
 * server what it shows (the selected line, the texts inside the pane, the
 * editor's unsaved wording, any highlighted text), and `page` reads that back
 * with each line's hash:
 *
 *   node bullet-versions.mjs page <payload.json>
 *   node bullet-versions.mjs page <payload.json> set selected "New wording." --base=<hash>
 *   node bullet-versions.mjs page <payload.json> set experience[1].role "Staff Engineer" --base=<hash>
 *
 * `set` saves any text the page shows (a field, lib/bullet-fields.mjs) to the
 * place the page reads it from: a line to its bead, a job's title, company or
 * place to its frame bead, the name and contacts to the header bead, anything
 * else to the payload file. It keeps a line's rules: a stale `--base` is
 * refused and nothing is ever confirmed. `page` talks to the running server
 * (found through <payload>.page.json, written by `serve`), so a line number
 * means what it means on the page, and the save is on every open copy at once:
 * each copy holds a request open that the server answers when something is
 * saved through it, and the paper takes the changed texts in place. Nothing
 * reloads, so the reader keeps their place, their selected line and their
 * unsaved wording. The one reload left is the page's own: a copy that finds
 * `serve` was restarted (its token is the old server's) loads the new page,
 * unless that would lose unsaved wording, in which case it says so and waits.
 *
 * The server binds 127.0.0.1 only, answers only requests addressed to a
 * loopback name, and takes a POST only with the page's token (the same
 * X-Lavish-Token guard lavish-live.mjs uses). `lines` and `edit` need no
 * token: they write the sidecar and the beads directly and the open page
 * follows at its next poll.
 *
 * Refs are the ones payload-beads.mjs and resume-beads.mjs use: `summary` and
 * `experience[i].bullets[j]`, so a line here, its bead binding and its approval
 * state all share one name.
 *
 * Cursorless: the page uses @cursorless/lib-embed, installed from the release
 * tag on the user's Cursorless fork that package.json pins. --embed=<dist dir>,
 * $CURSORLESS_EMBED or $CURSORLESS_ROOT use another build instead. `serve`
 * hands those files to the page as they are, and the page runs the real
 * Cursorless engine on the cards on screen (one card per line of one
 * in-memory document) and draws its hats, so a word can be named aloud
 * ("blue air"). Without the build the page works the same, without hats.
 *
 * Card keys: each card wears a key from a swappable key set: lib-embed's
 * hatShapes() by default (lib/hat-keys-embed.mjs), lib/hat-keys.mjs (reads a
 * Cursorless checkout) when there is no build, or any module passed with
 * --keys that exports loadKeys(). Shapes render as inline SVG; a spoken name
 * works anywhere a v-number does.
 *
 * Beads: `sync` keeps one review bead per payload (default store `brain`,
 * labels project:career-ops + bullet-review) whose description lists every line
 * with its pick, so the work can be picked up from Beads without this file. The
 * bead id is saved in the sidecar; `serve --sync` refreshes it after each pick.
 * Picks never add a `confirmed:<hash>` label to a bullet bead: confirming stays
 * the existing explicit step (modes/_custom.md, bullet review step 5).
 *
 * Facts: a version may only restate facts already in an in-scope file (AGENTS.md
 * "Source-of-Truth Boundary"). An unknown number is written as [N] and the page
 * highlights it; claims carry a `basis` saying where they come from, and
 * anything not traced to cv.md is shown as "check".
 *
 * Usage:
 *   node bullet-versions.mjs init   <payload.json>              create/extend the sidecar
 *   node bullet-versions.mjs add    <payload.json> <blob.json|->  merge versions/claims (see ADD FORMAT)
 *   node bullet-versions.mjs show   <payload.json> [--full]     compact JSON for agents
 *   node bullet-versions.mjs accept <payload.json> <ref> <id>   record the human's pick
 *   node bullet-versions.mjs unaccept <payload.json> <ref> <id>
 *   node bullet-versions.mjs own    <payload.json> <ref> <text> add the human's own wording, accepted
 *   node bullet-versions.mjs update <payload.json> <blob.json|->  record choices (see applyUpdate)
 *   node bullet-versions.mjs lines  <payload.json> [--resume=<id>] [--about=testing] [--json]   the lines as the beads have them now
 *   node bullet-versions.mjs edit   <payload.json> <line|ref|bead> <text|-> --base=<hash> [--force] [--resume=<id>]   save a line's text to its bead
 *   node bullet-versions.mjs page   <payload.json> [look] [--json]                           where the reader of the open page is: selected line, lines and fields on screen
 *   node bullet-versions.mjs page   <payload.json> fields [--json]                           every field of the page with its hash and home
 *   node bullet-versions.mjs page   <payload.json> set <field|line|bead|selected> <text|-> --base=<hash> [--force] [--json]   save a field through the open page (`set about <subject>` needs no base)
 *   node bullet-versions.mjs render <payload.json> [--out=file.html]
 *   node bullet-versions.mjs render <payload.json> --paper [--resume=<id>] [--format=letter|a4] [--out=file.html]   a static copy of the paper view
 *   node bullet-versions.mjs serve  <payload.json> [--port=4390] [--resume=<id>] [--about=testing] [--format=letter|a4] [--sync] [--embed=cursorless/packages/lib-embed/dist] [--cursorless=~/code/cursorless] [--keys=other-keyset.mjs]
 *   node bullet-versions.mjs sync   <payload.json> [--store=brain]
 *   node bullet-versions.mjs apply  <payload.json> <ref>        write the single accepted text into the payload (keeps a .bak)
 *   node bullet-versions.mjs --self-test
 *
 * ADD FORMAT (what an agent writes):
 *   { "lines": { "<ref>": {
 *       "claims":   [ { "text": "2,000+ users", "basis": "cv.md", "q": "optional question" } ],
 *       "versions": [ { "angle": "outcome-first", "text": "..." } ] } } }
 *   Versions with identical text are skipped; ids (v1, v2 ...) are assigned per line.
 *
 * `--resume=<id>` names the résumé bead whose manifest owns the order of jobs
 * and bullets, as in lavish-live.mjs.
 */

import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'http';
import { homedir } from 'os';
import { basename, dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { pollAnswer, renderLive, resolveLive } from './lavish-live.mjs';
import { findField, pageFields, pathMarked, saveField } from './lib/bullet-fields.mjs';
import { findLine, liveLines, saveLine, voiceSource } from './lib/bullet-live.mjs';
import { paperDoc, printReady } from './lib/bullet-paper.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { loadKeys as loadCursorlessKeys } from './lib/hat-keys.mjs';
import { defaultEmbedDir, hasEmbed, loadKeys as loadEmbedKeys } from './lib/hat-keys-embed.mjs';
import { resolvePageFormat } from './lib/page-format.mjs';
import { getProfilePath } from './path-resolver.mjs';
import { bindPayload, loadSidecar as loadBindings } from './payload-beads.mjs';

const HTMX_SRC = join(dirname(fileURLToPath(import.meta.url)), 'lib', 'vendor', 'htmx-2.0.4.min.js');

export const ANGLES = [
  'outcome-first', 'problem-first', 'user-first', 'scale-first', 'how-first',
  'story-hook', 'short', 'plain-english', 'jd-keywords', 'yours',
];

export const sidecarPath = (payloadPath) => payloadPath.replace(/\.json$/, '') + '.versions.json';

const now = () => new Date().toISOString();

function writeJsonAtomic(path, value) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, path);
}

/** The lines of a payload, in résumé order. */
export function payloadLines(payload) {
  const out = [];
  if (typeof payload.summary === 'string' && payload.summary.trim()) {
    out.push({ ref: 'summary', where: 'Summary', source: payload.summary });
  }
  (payload.experience || []).forEach((e, i) => {
    (e.bullets || []).forEach((b, j) => {
      const text = typeof b === 'string' ? b : b?.text;
      if (!text) return;
      out.push({ ref: `experience[${i}].bullets[${j}]`, where: [e.company, e.role].filter(Boolean).join(' — '), source: text });
    });
  });
  return out;
}

export function emptySidecar(payloadPath) {
  return { version: 1, payload: basename(payloadPath), review_bead: null, updated: now(), lines: [] };
}

export function loadSidecar(payloadPath) {
  const p = sidecarPath(payloadPath);
  if (!existsSync(p)) return null;
  const s = JSON.parse(readFileSync(p, 'utf8'));
  if (!Array.isArray(s.lines)) throw new Error(`${p}: no lines array`);
  return s;
}

/** Add missing lines; refresh `source` and flag drift when the payload changed. Never drops versions or picks. */
export function initSidecar(side, payload) {
  const byRef = new Map(side.lines.map((l) => [l.ref, l]));
  const added = [];
  for (const pl of payloadLines(payload)) {
    const cur = byRef.get(pl.ref);
    if (!cur) {
      const line = { ref: pl.ref, where: pl.where, source: pl.source, claims: [], versions: [], accepted: [] };
      side.lines.push(line);
      byRef.set(pl.ref, line);
      added.push(pl.ref);
    } else if (cur.source !== pl.source) {
      cur.previous_source = cur.source;
      cur.source = pl.source;
    }
  }
  const order = payloadLines(payload).map((l) => l.ref);
  side.lines.sort((a, b) => (order.indexOf(a.ref) + 1 || 1e9) - (order.indexOf(b.ref) + 1 || 1e9));
  return added;
}

function nextId(line) {
  let n = 0;
  for (const v of line.versions) {
    const m = /^v(\d+)$/.exec(v.id);
    if (m) n = Math.max(n, +m[1]);
  }
  return `v${n + 1}`;
}

/** Merge an agent's blob. Returns counts. */
export function addBlob(side, blob) {
  const lines = blob?.lines;
  if (!lines || typeof lines !== 'object') throw new Error('blob must be { "lines": { "<ref>": { versions, claims } } }');
  let versions = 0;
  let claims = 0;
  for (const [ref, body] of Object.entries(lines)) {
    const line = side.lines.find((l) => l.ref === ref);
    if (!line) throw new Error(`unknown ref ${ref} (run init first)`);
    for (const c of body.claims || []) {
      if (!c?.text) continue;
      const hit = line.claims.find((x) => x.text === c.text);
      if (hit) Object.assign(hit, c);
      else { line.claims.push({ text: c.text, basis: c.basis || 'check', ...(c.q ? { q: c.q } : {}) }); claims += 1; }
    }
    for (const v of body.versions || []) {
      const text = String(v?.text || '').trim();
      if (!text || line.versions.some((x) => x.text === text)) continue;
      const angle = ANGLES.includes(v.angle) ? v.angle : String(v.angle || 'other');
      line.versions.push({ id: nextId(line), angle, text, added: now() });
      versions += 1;
    }
  }
  side.updated = now();
  return { versions, claims };
}

function lineOf(side, ref) {
  const line = side.lines.find((l) => l.ref === ref);
  if (!line) throw new Error(`unknown ref ${ref}`);
  return line;
}

export function setAccepted(side, ref, id, on = true) {
  const line = lineOf(side, ref);
  if (!line.versions.some((v) => v.id === id)) throw new Error(`${ref}: no version ${id}`);
  line.accepted = (line.accepted || []).filter((x) => x !== id);
  if (on) line.accepted.push(id);
  line.picked_at = now();
  side.updated = now();
  return line;
}

/** Liked = still in the running. A narrowing set, separate from the final pick. */
export function setLiked(side, ref, id, on = true) {
  const line = lineOf(side, ref);
  if (!line.versions.some((v) => v.id === id)) throw new Error(`${ref}: no version ${id}`);
  line.liked = (line.liked || []).filter((x) => x !== id);
  if (on) line.liked.push(id);
  side.updated = now();
  return line;
}

/**
 * A MongoDB-style update, so choices said aloud ("I like v3 on line 2") can be
 * posted as one JSON blob. `line` is the line's number as the page shows it
 * (0 = summary), or its ref. Forms (one blob, or an array of them):
 *   { "line": 2, "$set": { "v3": "liked", "v5": "passed", "v1": "kept", "v2": "unkept" } }
 *   { "line": 2, "$addToSet": { "liked": ["v3"], "kept": ["v1"] }, "$pull": { "liked": ["v4"] } }
 * liked = still in the running; kept = the pick (also liked); passed = neither;
 * unkept = drop the pick, keep the like.
 * A version can be named by id ("v3", "3") or by the Cursorless shape its card
 * wears ("bolt", "curve" ...). { "line": 2, "shape": "bolt" } (or "focus")
 * highlights that card on the open page without changing any choice.
 */
export function applyUpdate(side, blob, { keys = [] } = {}) {
  const list = Array.isArray(blob) ? blob : [blob];
  const touched = [];
  for (const u of list) {
    const ln = u?.line;
    const line = typeof ln === 'number' || /^\d+$/.test(String(ln)) ? side.lines[+ln]
      : side.lines.find((l) => l.ref === ln || (String(ln).toLowerCase() === 'summary' && l.ref === 'summary'));
    if (!line) throw new Error(`no line ${JSON.stringify(ln)} (0 to ${side.lines.length - 1}, or a ref)`);
    const ref = line.ref;
    const vid = (x) => { const word = String(x).toLowerCase(); const si = keys.findIndex((k) => k.spoken === word || k.id === word); if (si >= 0) { if (!line.versions[si]) throw new Error(`line ${side.lines.indexOf(line)}: no card wears ${x}`); return line.versions[si].id; } const id = /^v?\d+$/i.test(String(x)) ? `v${String(x).replace(/^v/i, '')}` : String(x); if (!line.versions.some((v) => v.id === id)) throw new Error(`line ${side.lines.indexOf(line)}: no version ${x}`); return id; };
    for (const f of [u.shape, u.focus].filter((x) => x != null)) side.focus = { line: side.lines.indexOf(line), id: vid(f), at: now() };
    for (const [k, state] of Object.entries(u.$set || {})) {
      const id = vid(k);
      if (state === 'liked') setLiked(side, ref, id, true);
      else if (state === 'kept') { setLiked(side, ref, id, true); setAccepted(side, ref, id, true); }
      else if (state === 'unkept') setAccepted(side, ref, id, false);
      else if (state === 'passed' || state === 'none' || state === null) { setLiked(side, ref, id, false); setAccepted(side, ref, id, false); }
      else throw new Error(`unknown state ${JSON.stringify(state)} (liked, kept, unkept, passed)`);
    }
    for (const [op, on] of [['$addToSet', true], ['$push', true], ['$pull', false]]) {
      for (const [field, ids] of Object.entries(u[op] || {})) {
        for (const x of [].concat(ids)) {
          const id = vid(x);
          if (field === 'liked') setLiked(side, ref, id, on);
          else if (field === 'kept' || field === 'accepted') { if (on) setLiked(side, ref, id, true); setAccepted(side, ref, id, on); }
          else throw new Error(`unknown field ${field} (liked, kept)`);
        }
      }
    }
    touched.push(side.lines.indexOf(line));
  }
  side.last_update = { lines: touched, at: now() };
  side.updated = now();
  return touched;
}

export function addOwn(side, ref, text, { pick = 'accept' } = {}) {
  const line = lineOf(side, ref);
  const t = String(text || '').trim();
  if (!t) throw new Error('empty text');
  let v = line.versions.find((x) => x.text === t);
  if (!v) {
    v = { id: nextId(line), angle: 'yours', text: t, added: now() };
    line.versions.push(v);
  }
  return pick === 'like' ? setLiked(side, ref, v.id, true) : setAccepted(side, ref, v.id, true);
}

/** Compact view for an agent: everything needed to continue, nothing decorative. */
export function compact(side, { full = false } = {}) {
  return {
    payload: side.payload,
    review_bead: side.review_bead,
    picked: side.lines.filter((l) => l.accepted?.length).length,
    total: side.lines.length,
    lines: side.lines.map((l) => {
      const acc = (l.accepted || []).map((id) => l.versions.find((v) => v.id === id)).filter(Boolean);
      const base = { ref: l.ref, src: l.source, n: l.versions.length, acc: acc.map((v) => ({ id: v.id, a: v.angle, t: v.text })) };
      if (l.liked?.length) base.lk = l.liked;
      if (l.claims?.length) base.claims = l.claims.map((c) => `${c.text} [${c.basis}]${c.q ? ` ? ${c.q}` : ''}`);
      if (l.previous_source) base.drift = true;
      if (full) base.v = l.versions.map((v) => ({ id: v.id, a: v.angle, t: v.text }));
      return base;
    }),
  };
}

// ── HTML ────────────────────────────────────────────────────────────────────

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const marks = (s) => esc(s).replace(/\[N\]/g, '<mark title="Unknown number: fill in or drop">[N]</mark>');

export function renderHtml(side, { live = false } = {}) {
  const picked = side.lines.filter((l) => l.accepted?.length).length;
  const cards = side.lines.map((l, i) => {
    const acc = new Set(l.accepted || []);
    const claims = (l.claims || []).map((c) => `<li><span class="basis ${c.basis === 'cv.md' ? 'ok' : 'check'}">${c.basis === 'cv.md' ? 'in cv.md' : esc(c.basis)}</span> ${esc(c.text)}${c.q ? ` <span class="q">${esc(c.q)}</span>` : ''}</li>`).join('');
    const versions = l.versions.map((v) => `
      <li class="v${acc.has(v.id) ? ' on' : ''}" data-ref="${esc(l.ref)}" data-id="${esc(v.id)}">
        <div class="vt">${marks(v.text)}</div>
        <div class="vm"><span class="angle">${esc(v.angle)}</span><span class="len">${v.text.length} chars</span>
          ${live ? `<button class="acc">${acc.has(v.id) ? 'Accepted ✓' : 'Accept'}</button>` : (acc.has(v.id) ? '<span class="pick">accepted</span>' : '')}</div>
      </li>`).join('');
    return `
    <section class="line" id="l${i}">
      <div class="where">${esc(l.where)} <code>${esc(l.ref)}</code></div>
      <div class="now"><span class="lbl">On the résumé now</span>${marks(l.source)}</div>
      ${l.previous_source ? '<div class="drift">The payload text changed since these versions were written.</div>' : ''}
      ${claims ? `<details class="claims" open><summary>Facts this line leans on</summary><ul>${claims}</ul></details>` : ''}
      <ol class="vs">${versions || '<li class="none">No versions yet.</li>'}</ol>
      ${live ? `<form class="own" data-ref="${esc(l.ref)}"><textarea placeholder="Or write your own wording, then Accept it"></textarea><button>Accept my wording</button></form>` : ''}
    </section>`;
  }).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bullet versions — ${esc(side.payload)}</title>
<style>
:root{--bg:#faf9f6;--card:#fff;--ink:#1d1d1b;--mute:#6b6a65;--line:#e4e2dc;--acc:#1f6f4a;--accbg:#e8f4ee;--warn:#8a5a00;--warnbg:#fff4d6}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--card:#1f1f1d;--ink:#ecebe7;--mute:#9b9a94;--line:#33322f;--acc:#6fd3a0;--accbg:#173326;--warn:#f0c060;--warnbg:#3a2e10}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:14px 24px;z-index:2;display:flex;gap:16px;align-items:baseline;flex-wrap:wrap}
header h1{font-size:18px;margin:0}header .meta{color:var(--mute);font-size:14px}
main{max-width:980px;margin:0 auto;padding:16px 24px 80px}
.line{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:18px 0}
.where{font-size:13px;color:var(--mute);margin-bottom:6px}.where code{font-size:11px;margin-left:6px}
.now{border-left:3px solid var(--line);padding:4px 12px;color:var(--mute);margin-bottom:10px}
.lbl{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin-bottom:2px}
.drift{background:var(--warnbg);color:var(--warn);padding:6px 10px;border-radius:6px;font-size:14px;margin-bottom:8px}
.claims{font-size:14px;margin:6px 0 12px}.claims summary{cursor:pointer;color:var(--mute)}.claims ul{margin:6px 0 0;padding-left:18px}
.basis{font-size:11px;padding:1px 6px;border-radius:4px;margin-right:4px}.basis.ok{background:var(--accbg);color:var(--acc)}.basis.check{background:var(--warnbg);color:var(--warn)}
.q{color:var(--mute);font-style:italic}
.vs{list-style:none;padding:0;margin:0;display:grid;gap:8px}
.v{border:1px solid var(--line);border-radius:8px;padding:10px 12px}.v.on{border-color:var(--acc);background:var(--accbg)}
.vt{font-size:16px}.vm{display:flex;gap:10px;align-items:center;margin-top:6px;font-size:12px;color:var(--mute)}
.angle{border:1px solid var(--line);border-radius:999px;padding:0 8px}.len{flex:1}
button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:6px;padding:4px 12px;cursor:pointer}
.v.on button{border-color:var(--acc);color:var(--acc);font-weight:600}
.pick{color:var(--acc);font-weight:600}
mark{background:var(--warnbg);color:var(--warn);padding:0 3px;border-radius:3px}
.own{display:flex;gap:8px;margin-top:10px}.own textarea{flex:1;font:inherit;font-size:15px;min-height:42px;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
nav{font-size:13px;color:var(--mute)}nav a{color:var(--mute);margin-right:8px}
</style></head><body>
<header><h1>Bullet versions</h1><span class="meta">${esc(side.payload)} · <span id="picked">${picked}</span> of ${side.lines.length} lines picked${side.review_bead ? ` · bead ${esc(side.review_bead)}` : ''}${live ? '' : ' · static copy (run <code>serve</code> to accept)'}</span>
<nav>${side.lines.map((l, i) => `<a href="#l${i}">${i === 0 && l.ref === 'summary' ? 'Summary' : i}</a>`).join('')}</nav></header>
<main>${cards}</main>
${live ? `<script>
async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});if(!r.ok)alert(await r.text());return r.ok}
document.addEventListener('click',async e=>{const b=e.target.closest('button.acc');if(!b)return;const li=b.closest('li.v');const on=!li.classList.contains('on');
if(await post('/api/accept',{ref:li.dataset.ref,id:li.dataset.id,on})){li.classList.toggle('on',on);b.textContent=on?'Accepted ✓':'Accept';
document.getElementById('picked').textContent=document.querySelectorAll('section.line').length-[...document.querySelectorAll('section.line')].filter(s=>!s.querySelector('li.v.on')).length}});
document.addEventListener('submit',async e=>{e.preventDefault();const f=e.target;const t=f.querySelector('textarea').value.trim();if(!t)return;if(await post('/api/own',{ref:f.dataset.ref,text:t}))location.reload()});
</script>` : ''}
</body></html>
`;
}

/**
 * Runs in the served page: the paper pane, the editor under it, and the lines
 * as the beads have them now. `app` is the page's own state and functions.
 * Kept as a function (serialised into the page) so it is parsed and linted as
 * code, unlike the rest of the page script.
 */
function liveShell(app) {
  const { S, st, L, $, esc, post, LIVE } = app;
  const STATUS = { CONFIRMED: 'confirmed', STALE: 'edited since it was confirmed', UNCONFIRMED: 'not confirmed', UNMAPPED: 'no bead' };
  const frame = $('#paper');
  const wrap = $('#paperwrap');
  const zoomBox = $('#paperzoom');
  const ta = $('#ed-text');
  const paper = () => { try { return frame.contentWindow.BVPaper || null; } catch { return null; } };
  let lines = {};
  // ref -> { text, base }: unsaved wording, and the hash of the bead text it was started from.
  const drafts = {};
  let conflict = null;
  let size = null;
  let about = LIVE.about || '';
  let marksOn = localStorage.bvMarks !== 'off';
  let zoom = localStorage.bvZoom || 'fit';
  let view = localStorage.bvView === 'versions' ? 'versions' : 'paper';
  let shownRef = null;
  let note = null;
  let loading = null;
  // This copy of the page, to the server: several can be open and each says what it shows.
  const PAGE = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  let rev = LIVE.rev || 0;
  let told = '';
  let toldAt = 0;
  let acted = true;
  let telling = null;
  const cur = () => lines[L().ref] || null;
  const inFocus = (l) => !about || !lines[l.ref] || lines[l.ref].about;

  function scale() {
    if (!size) return 1;
    const across = (wrap.clientWidth - 2) / (size.sheet.w + 48);
    if (zoom === 'fit') return Math.max(0.3, Math.min(2, across));
    // The whole sheet, with the caption under it: nothing of the page is below the pane.
    if (zoom === 'page') return Math.max(0.3, Math.min(2, across, (wrap.clientHeight - 2) / size.h));
    return +zoom || 1;
  }
  // The panels sit beside the paper once the reader says so, and until they have, whenever the window is wide
  // enough to spare the width: a portrait page loses nothing to a column at its side and a third of a wide
  // window's height to panels above and below it.
  const sideOn = () => (localStorage.bvSide ? localStorage.bvSide === 'on' : window.innerWidth >= 1200 && window.innerWidth >= window.innerHeight * 1.3);
  function place() {
    const on = sideOn();
    document.body.classList.toggle('side', on);
    $('#side').textContent = on ? 'Side panels on' : 'Side panels off';
  }
  function fitZoom() {
    if (!size) return;
    const z = scale();
    frame.style.width = `${size.w}px`;
    frame.style.height = `${size.h}px`;
    frame.style.transform = `scale(${z})`;
    zoomBox.style.width = `${size.w * z}px`;
    zoomBox.style.height = `${size.h * z}px`;
    $('#zoom').textContent = `${Math.round(z * 100)}%`;
  }
  function setZoom(next) {
    zoom = next;
    localStorage.bvZoom = String(next);
    fitZoom();
    reveal();
  }
  /** Scroll the pane so the selected line's sheet and the line itself are in view. */
  function reveal() {
    const p = paper();
    const r = p && view === 'paper' && size ? p.rectOf(L().ref) : null;
    if (!r) return;
    const z = scale();
    const top = r.top * z;
    if (top < wrap.scrollTop + 20 || (r.top + r.height) * z > wrap.scrollTop + wrap.clientHeight - 20) wrap.scrollTop = Math.max(0, top - wrap.clientHeight / 3);
    const pitch = size.sheet.w + 24;
    const sheetLeft = Math.floor(Math.max(0, r.left - 24) / pitch) * pitch * z;
    if (sheetLeft < wrap.scrollLeft || (r.left + r.width) * z > wrap.scrollLeft + wrap.clientWidth) wrap.scrollLeft = sheetLeft;
  }
  /** What this copy shows now: the selected line, what of the paper is inside the pane, the editor's unsaved wording. */
  function look() {
    const p = paper();
    const z = scale();
    const onPaper = view === 'paper' && p && size;
    const l = L();
    const inPane = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth; };
    return {
      view,
      selected: l.ref,
      visible: onPaper ? p.visible({ left: wrap.scrollLeft / z, top: wrap.scrollTop / z, right: (wrap.scrollLeft + wrap.clientWidth) / z, bottom: (wrap.scrollTop + wrap.clientHeight) / z }) : [],
      sheets: size ? size.pages : null,
      zoom: Math.round(z * 100),
      about,
      draft: drafts[l.ref] ? drafts[l.ref].text : null,
      marked: onPaper ? p.marked() : null,
      cards: view === 'versions' ? [...document.querySelectorAll('[data-vcard]')].filter(inPane).map((c) => c.dataset.vcard) : null,
    };
  }
  /**
   * Tell the server what this copy shows, once things settle. `user` marks a
   * report a person caused (a click, a scroll), which is how the server knows
   * which of several open copies is the one being read.
   */
  function tell(user) {
    acted = acted || !!user;
    clearTimeout(telling);
    telling = setTimeout(async () => {
      const now = look();
      const body = JSON.stringify(now);
      // Unchanged, a report is worth sending again only to say a person is still here.
      if (body === told && !(acted && Date.now() - toldAt > 3000)) return;
      const user = acted;
      acted = false;
      told = body;
      toldAt = Date.now();
      try {
        const r = await fetch('/api/look', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lavish-token': LIVE.token }, body: JSON.stringify({ page: PAGE, user, look: now }) });
        if (!r.ok) told = '';
      } catch { told = ''; }
    }, 200);
  }
  /** Held open by the server and answered when something was saved through it: the paper then takes the change in place. */
  async function pulse() {
    for (;;) {
      try {
        const r = await fetch(`/api/pulse?page=${PAGE}&rev=${rev}&boot=${LIVE.boot}`);
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        if (j.boot !== LIVE.boot) {
          // The server was restarted: this copy's token and script are the old one's. Unsaved wording would be lost to a reload, so it waits for the reader.
          if (!Object.keys(drafts).length) return location.reload();
          note = { text: 'The page was restarted. Copy your unsaved wording, then reload.', kind: 'err' };
          return sync();
        }
        if (j.rev !== rev) {
          rev = j.rev;
          if (j.about !== about) { about = j.about; $('#about').value = about; }
          const p = paper();
          if (p) p.pollNow();
          loadLines();
        }
      } catch { await new Promise((ok) => { setTimeout(ok, 2000); }); }
    }
  }
  function setView(next) {
    view = next === 'versions' ? 'versions' : 'paper';
    localStorage.bvView = view;
    document.body.classList.toggle('paper', view === 'paper');
    for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('sel', b.dataset.view === view);
    app.draw();
    // The paper has no layout while its pane is hidden; it measures again once shown.
    const p = paper();
    if (p && view === 'paper') p.refresh();
    reveal();
  }
  function pushMarks() {
    const p = paper();
    if (!p) return;
    const m = {};
    for (const l of Object.values(lines)) m[l.ref] = { about: l.about, flagged: l.flags.length > 0 };
    p.setMarks(m, { dim: !!about, show: marksOn });
    p.select(L().ref);
  }
  function loadLines() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const r = await fetch(`/api/lines?about=${encodeURIComponent(about)}`);
        const j = await r.json();
        if (!r.ok) { note = { text: j.error || 'The bead stores could not be read.', kind: 'err' }; return; }
        lines = Object.fromEntries(j.lines.map((l) => [l.ref, l]));
        const n = j.lines.filter((l) => l.about).length;
        $('#aboutn').textContent = about ? `${n} of ${j.lines.length} lines` : '';
        // Marks need only the lines; the next request can wait behind a slow store read.
        pushMarks();
        const raw = await fetch('/api/raw');
        if (raw.ok) Object.assign(S, await raw.json());
      } catch (e) {
        note = { text: `Lines did not load: ${e.message}`, kind: 'err' };
      } finally {
        loading = null;
        app.draw();
      }
    })();
    return loading;
  }

  function sync() {
    const l = L();
    const v = cur();
    const d = drafts[l.ref];
    $('#dk-id').textContent = `Line ${st.line}${l.ref === 'summary' ? ' · Summary' : ''}`;
    $('#dk-where').textContent = l.where || '';
    const chip = $('#dk-bead');
    chip.className = `beadchip ${v ? v.status : ''}`;
    chip.textContent = !v ? '' : v.bead ? `${v.bead} · ${STATUS[v.status]}` : 'no bead';
    const want = d ? d.text : v ? v.text : l.source;
    if (ta.value !== want) ta.value = want;
    $('#ed-save').disabled = !(v && v.editable && d);
    $('#ed-reset').disabled = !d;
    $('#dk-versions').textContent = `Versions (${l.versions.length})`;
    const moved = d && v && v.hash !== d.base ? { hash: v.hash, text: v.text } : null;
    const c = conflict && conflict.ref === l.ref ? conflict : moved;
    $('#dk-warn').innerHTML = c ? `<b>This bead changed since you loaded it.</b> It now reads: <q>${esc(c.text)}</q> <button type="button" id="cf-over">Save mine over it</button> <button type="button" id="cf-theirs">Use theirs</button>` : '';
    $('#dk-flags').innerHTML = !v ? ''
      : (v.flags.length ? v.flags.map((f) => `<span class="flag" title="${esc(f.check)} check on the saved text">${esc(f.problem)}</span>`).join('') : '<span class="okflag">Checks pass</span>')
        + (v.editable ? '' : `<span class="why">Not editable here: ${esc(v.why)}</span>`);
    const msg = $('#dk-msg');
    msg.textContent = note ? note.text : '';
    msg.className = note ? note.kind : '';
    const p = paper();
    if (p) p.select(l.ref);
    if (shownRef !== l.ref) { shownRef = l.ref; reveal(); }
    tell(false);
  }

  async function save(force) {
    const l = L();
    const v = cur();
    const d = drafts[l.ref];
    if (!v || !v.editable || !d) return;
    const r = await fetch('/api/edit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-lavish-token': LIVE.token },
      body: JSON.stringify({ ref: l.ref, text: d.text, base: d.base, force: !!force }),
    });
    if (r.status === 409) { conflict = { ref: l.ref, ...(await r.json()).conflict }; note = null; sync(); return; }
    if (!r.ok) { note = { text: await r.text(), kind: 'err' }; sync(); return; }
    const j = await r.json();
    delete drafts[l.ref];
    conflict = null;
    if (j.same) note = { text: 'Nothing to save: the bead already reads this.', kind: 'ok' };
    else {
      lines[l.ref] = { ...v, text: j.now.text, hash: j.now.hash, status: j.now.status, flags: j.flags };
      note = { text: `Saved to ${j.bead}.${j.lapsed ? ' Its confirmation was for the old wording and no longer applies.' : ''}`, kind: 'ok' };
      const p = paper();
      if (p) p.pollNow();
    }
    app.draw();
  }

  ta.addEventListener('input', () => {
    const l = L();
    const v = cur();
    if (v && ta.value === v.text && !(conflict && conflict.ref === l.ref)) delete drafts[l.ref];
    else drafts[l.ref] = { text: ta.value, base: drafts[l.ref] ? drafts[l.ref].base : v ? v.hash : null };
    note = null;
    sync();
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ta.blur();
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(false); }
  });
  $('#ed').addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); save(false); });
  $('#dock').addEventListener('click', async (e) => {
    const id = e.target.id;
    const l = L();
    if (id === 'cf-over') save(true);
    else if (id === 'cf-theirs' || id === 'ed-reset') { delete drafts[l.ref]; conflict = null; note = null; if (id === 'cf-theirs') loadLines(); else sync(); }
    else if (id === 'ed-add') {
      if (ta.value.trim() && await post('/api/own', { ref: l.ref, text: ta.value })) { const r = await fetch('/api/raw'); Object.assign(S, await r.json()); note = { text: 'Kept as a version of this line.', kind: 'ok' }; app.draw(); }
    } else if (id === 'dk-versions') { st.mode = 'cards'; setView('versions'); }
  });
  $('#about').value = about;
  $('#about').addEventListener('change', (e) => { about = e.target.value.trim(); loadLines(); });
  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
  for (const b of document.querySelectorAll('[data-zoom]')) {
    b.addEventListener('click', () => {
      const z = b.dataset.zoom;
      setZoom(z === 'fit' || z === 'page' ? z : z === '1' ? 1 : Math.max(0.3, Math.min(3, Math.round((scale() + +z) * 10) / 10)));
    });
  }
  $('#marks').addEventListener('click', () => { marksOn = !marksOn; localStorage.bvMarks = marksOn ? 'on' : 'off'; $('#marks').textContent = marksOn ? 'Marks on' : 'Marks off'; pushMarks(); });
  $('#marks').textContent = marksOn ? 'Marks on' : 'Marks off';
  const flipSide = () => { localStorage.bvSide = sideOn() ? 'off' : 'on'; place(); fitZoom(); reveal(); tell(false); };
  $('#side').addEventListener('click', flipSide);
  place();
  window.addEventListener('resize', () => { place(); fitZoom(); tell(false); });
  // Scrolls do not bubble, so they are caught on the way down: the paper's pane, or the cards.
  for (const type of ['pointerdown', 'keydown', 'scroll']) document.addEventListener(type, () => tell(true), true);

  window.BV = {
    pick(ref) {
      const i = S.lines.findIndex((l) => l.ref === ref);
      if (i >= 0 && i !== st.line) app.go(i);
    },
    paperChanged(s) {
      const first = !size;
      size = s;
      $('#pages').textContent = ` · ${s.pages} ${s.pages === 1 ? 'page' : 'pages'}`;
      fitZoom();
      if (first) reveal();
      loadLines();
      tell(false);
    },
    looked: () => tell(true),
  };
  document.body.classList.toggle('paper', view === 'paper');
  for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('sel', b.dataset.view === view);
  loadLines();
  pulse();

  return {
    sync,
    view: () => view,
    hats(on) { const p = paper(); if (p) p.setHats(on); },
    chip: (l) => `${lines[l.ref] && lines[l.ref].flags.length ? ' flag' : ''}${inFocus(l) ? '' : ' dim'}${drafts[l.ref] ? ' draft' : ''}`,
    step(dir) {
      const n = S.lines.length;
      let i = st.line;
      for (let k = 0; k < n; k += 1) { i = (i + dir + n) % n; if (inFocus(S.lines[i])) break; }
      app.go(i);
    },
    editFrom(id) {
      const l = L();
      const v = cur();
      const version = l.versions.find((x) => x.id === id);
      if (!version) return;
      drafts[l.ref] = { text: version.text, base: drafts[l.ref] ? drafts[l.ref].base : v ? v.hash : null };
      sync();
      ta.focus();
    },
    key(e, k) {
      if (k === 'p') { setView(view === 'paper' ? 'versions' : 'paper'); return true; }
      if (k === 'e') { e.preventDefault(); ta.focus(); return true; }
      if (k === 'm') { $('#marks').click(); return true; }
      if (k === 's') { flipSide(); return true; }
      if (view !== 'paper') return false;
      if (k === '+' || k === '=') { setZoom(Math.min(3, Math.round((scale() + 0.1) * 10) / 10)); return true; }
      if (k === '-') { setZoom(Math.max(0.3, Math.round((scale() - 0.1) * 10) / 10)); return true; }
      if (k === '0') { setZoom('fit'); return true; }
      return /^[1-9c]$/.test(k);
    },
  };
}

/**
 * The live page. Paper view: the résumé as its printed sheets (an iframe on
 * /paper), with the editor for the selected line under it. Versions view: one
 * line at a time, its versions as cards (Like / Keep), then a compare view
 * that shows up to 4 liked versions side by side to narrow them down and Keep
 * the one(s) to use. Full screen button; the header folds away to a thin
 * strip. Order is the order versions were written or liked, never a judgment.
 */
export function renderCards(side, { keys = [], token = '', about = '', rev = 0, boot = '' } = {}) {
  const data = JSON.stringify(side).replace(/</g, '\\u003c');
  const liveData = JSON.stringify({ token, about, rev, boot }).replace(/</g, '\\u003c');
  const shapeData = JSON.stringify(keys.map((k) => ({ spoken: k.spoken, svg: k.svg }))).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bullet versions — ${esc(side.payload)}</title>
<style>
:root{--bg:#faf9f6;--card:#fff;--ink:#1d1d1b;--mute:#6b6a65;--line:#e4e2dc;--acc:#1f6f4a;--accbg:#e8f4ee;--like:#9a3b6a;--likebg:#f8e9f1;--warn:#8a5a00;--warnbg:#fff4d6}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--card:#1f1f1d;--ink:#ecebe7;--mute:#9b9a94;--line:#33322f;--acc:#6fd3a0;--accbg:#173326;--like:#f19ac4;--likebg:#3a1d2c;--warn:#f0c060;--warnbg:#3a2e10}}
*{box-sizing:border-box}html,body{height:100%}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-direction:column}
button{font:inherit;font-size:14px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:6px 14px;cursor:pointer}
button:hover{border-color:var(--mute)}button.on{border-color:var(--like);color:var(--like);background:var(--likebg);font-weight:600}button.kept{border-color:var(--acc);color:var(--acc);background:var(--accbg);font-weight:600}
header{border-bottom:1px solid var(--line);padding:10px 20px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}
header h1{font-size:16px;margin:0}.meta{color:var(--mute);font-size:13px}.chips{display:flex;gap:4px;flex-wrap:wrap;flex:1}
.chip{min-width:30px;padding:2px 8px;font-size:12px;border-radius:999px}.chip.cur{outline:2px solid var(--ink)}.chip.has-like{border-color:var(--like)}.chip.has-keep{background:var(--accbg);border-color:var(--acc);color:var(--acc)}
body.folded header{display:none}.float{display:none;position:absolute;top:10px;right:14px;z-index:10;box-shadow:0 2px 8px rgba(0,0,0,.12)}body.folded .float{display:block}
.tools{display:flex;gap:6px;margin-left:auto;align-items:center;flex-wrap:wrap}
.chips{order:5;flex:1 1 100%}body:not(.paper) #dk-versions{display:none}
body.paper main{display:none}#paperpane{display:none;flex:1;min-height:0}body.paper #paperpane{display:flex}
#paperwrap{flex:1;overflow:auto;background:#6f737a}#paperzoom{overflow:hidden}#paper{border:0;display:block;transform-origin:0 0;background:#6f737a}
.seg{display:inline-flex}.seg button{border-radius:0}.seg button:first-child{border-radius:8px 0 0 8px}.seg button:last-child{border-radius:0 8px 8px 0;border-left:0}.seg button.sel{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.about{font-size:13px;color:var(--mute);display:inline-flex;gap:6px;align-items:center}.about input{font:inherit;padding:4px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
.zoomer{display:none;gap:4px;align-items:center;font-size:13px;color:var(--mute)}body.paper .zoomer{display:inline-flex}body:not(.paper) #marks{display:none}
.chip.flag{border-style:dashed;border-color:var(--warn)}.chip.dim{opacity:.35}.chip.draft::after{content:' •'}
#dock{border-top:1px solid var(--line);padding:10px 20px 12px;background:var(--bg)}
.dk-head{display:flex;gap:10px;align-items:center;margin-bottom:8px}.dk-head .sp{flex:1}.dk-id{font-weight:800;font-size:18px}body:not(.paper) .dk-head [data-line]{display:none}
.beadchip{font:12px/1.6 ui-monospace,Menlo,monospace;border:1px solid var(--line);border-radius:999px;padding:0 10px;color:var(--mute)}.beadchip:empty{display:none}.beadchip.CONFIRMED{color:var(--acc);border-color:var(--acc)}.beadchip.STALE,.beadchip.UNCONFIRMED{color:var(--warn);border-color:var(--warn)}
#ed{display:flex;gap:10px;align-items:flex-start}#ed textarea{flex:1;font:inherit;font-size:17px;line-height:1.45;min-height:60px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);resize:vertical}
.ed-btns{display:flex;flex-direction:column;gap:6px}button:disabled{opacity:.45;cursor:default}
.warn:not(:empty){background:var(--warnbg);color:var(--warn);padding:8px 12px;border-radius:8px;margin-top:8px;font-size:14px}.warn q{color:var(--ink)}
#dk-flags{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;font-size:13px}.flag{background:var(--warnbg);color:var(--warn);border-radius:6px;padding:1px 8px}.okflag{color:var(--acc)}.why{color:var(--mute)}
#dk-msg{font-size:13px;margin-top:6px;color:var(--mute)}#dk-msg.ok{color:var(--acc)}#dk-msg.err{color:var(--warn)}#dk-msg:empty{display:none}
main{flex:1;display:flex;flex-direction:column;max-width:1280px;width:100%;margin:0 auto;padding:14px 24px 20px;min-height:0}
.ctx{display:flex;gap:10px;align-items:flex-start}.ctx .w{flex:1;min-width:0}.where{font-size:13px;color:var(--mute)}
.now{color:var(--mute);border-left:3px solid var(--line);padding:2px 12px;margin:4px 0}.lbl{font-size:11px;text-transform:uppercase;letter-spacing:.06em;display:block}
details{font-size:14px;color:var(--mute);margin:2px 0 8px}details ul{margin:4px 0;padding-left:18px}
.basis{font-size:11px;padding:1px 6px;border-radius:4px;margin-right:4px;background:var(--warnbg);color:var(--warn)}.basis.ok{background:var(--accbg);color:var(--acc)}.q{font-style:italic}
.tabs{display:flex;gap:6px;margin:6px 0 10px}.tabs button.sel{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.stage{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;min-height:0}
.big{width:100%;max-width:980px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:40px 48px;box-shadow:0 2px 10px rgba(0,0,0,.05);min-height:240px;display:flex;flex-direction:column;justify-content:center}
.big.liked{border-color:var(--like);background:var(--likebg)}.big .text{font-size:26px;line-height:1.4}
.cardmeta{display:flex;gap:10px;font-size:13px;color:var(--mute);margin-bottom:16px}.angle{border:1px solid var(--line);border-radius:999px;padding:0 10px}
.ctl{display:flex;gap:10px;margin-top:18px;align-items:center}.ctl button{font-size:16px;padding:10px 22px}
.dots{display:flex;gap:6px;margin-top:14px}.dot{width:12px;height:12px;border-radius:50%;border:1px solid var(--mute);cursor:pointer}.dot.cur{outline:2px solid var(--ink);outline-offset:2px}.dot.l{background:var(--like);border-color:var(--like)}.dot.k{background:var(--acc);border-color:var(--acc)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:14px;width:100%;align-content:start;overflow:auto}
.cc.l{border-color:var(--like);background:var(--likebg)}.cc{position:relative}.shape{position:absolute;top:8px;right:12px;display:flex;flex-direction:column;align-items:center;color:var(--ink);font-size:11px;line-height:1.1}.shape svg{width:34px;height:26px}.cc .row:first-child{padding-right:56px}.cc.focus{outline:4px solid var(--ink);outline-offset:3px}.grid.all{grid-template-columns:repeat(auto-fill,minmax(340px,1fr));flex:1}.grid.all .cc .text{font-size:18px}.cc{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;display:flex;flex-direction:column;gap:12px}.cc.k{border-color:var(--acc);background:var(--accbg)}.cc .text{font-size:20px;line-height:1.4;flex:1}
.cc .row{display:flex;gap:8px;align-items:center;font-size:13px;color:var(--mute)}.cc .row .sp{flex:1}
.note{color:var(--mute);font-size:14px;margin:6px 0}body.hats .cc .text{line-height:1.85}.vid{font-weight:700;color:var(--ink);font-size:15px}.lid{font-weight:800;color:var(--ink);margin-right:8px;font-size:26px;vertical-align:middle}.cc .vid{font-size:18px}
mark{background:var(--warnbg);color:var(--warn);padding:0 3px;border-radius:3px}
.keys{font-size:12px;color:var(--mute);text-align:center;margin-top:8px}kbd{border:1px solid var(--line);border-radius:4px;padding:0 5px;font-size:11px}
body.side{--side:clamp(340px,26vw,440px);display:grid;grid-template-columns:minmax(0,1fr) var(--side);grid-template-rows:auto minmax(0,1fr)}
body.side #paperpane,body.side main{grid-column:1;grid-row:1/3}body.side main{max-width:none}
body.side header{grid-column:2;grid-row:1;border-left:1px solid var(--line);padding:10px 14px;max-height:50vh;overflow:auto}body.side .tools{margin-left:0}
body.side #dock{grid-column:2;grid-row:2;border-top:0;border-left:1px solid var(--line);padding:10px 14px 12px;display:flex;flex-direction:column;min-height:0;overflow:auto}
body.side .dk-head{flex-wrap:wrap}body.side .dk-head .sp{display:none}body.side .dk-head [data-line="-1"]{order:1}body.side .dk-id{order:2;flex:1;text-align:center}body.side .dk-head [data-line="1"]{order:3}body.side .dk-head .where{order:4;flex:1 1 100%}body.side .beadchip{order:5}body.side #dk-versions{order:6;margin-left:auto}
body.side #ed{flex-direction:column;align-items:stretch;flex:1;min-height:160px}body.side #ed textarea{flex:1;min-height:120px;resize:none}body.side .ed-btns{flex-direction:row;flex-wrap:wrap}
body.side .float{right:calc(var(--side) + 14px)}
</style></head><body>
<header><div class="full"><h1>Bullet versions</h1><span class="meta">${esc(side.payload)}${side.review_bead ? ` · bead ${esc(side.review_bead)}` : ''}</span></div>
<span class="meta"><span id="kept"></span><span id="pages"></span></span><div class="chips full" id="chips"></div>
<div class="tools"><span class="seg"><button data-view="paper" title="The résumé at paper size (P)">Paper</button><button data-view="versions" title="The versions of one line (P)">Versions</button></span>
<label class="about" title="Put the lines on a subject forward: other lines dim and line stepping skips them">About <input id="about" size="10" placeholder="e.g. testing"> <span id="aboutn"></span></label>
<span class="zoomer"><button data-zoom="-0.1" title="Smaller (-)">−</button><span id="zoom">100%</span><button data-zoom="0.1" title="Larger (+)">+</button><button data-zoom="fit" title="Fit the sheet to the pane (0)">Fit</button><button data-zoom="page" title="The whole sheet in the pane">Page</button><button data-zoom="1" title="Paper size">100%</button></span>
<button id="side" title="Tabloid (wide window) layout: the menus and the editor beside the paper, not above and below it (S)">Side panels off</button><button id="marks" title="Status dots beside each line (M)">Marks on</button><button id="fold" title="Fold the header (H)">Fold header</button><button id="hats" title="Cursorless hats on the words (T)">Hats</button><button id="fs" title="Full screen (F)">Full screen</button></div></header>
<button id="unfold" class="float" title="Show the header (H)">☰ Header</button>
<section id="paperpane"><div id="paperwrap"><div id="paperzoom"><iframe id="paper" src="/paper" title="The résumé at paper size"></iframe></div></div></section>
<main id="app"></main>
<section id="dock">
<div class="dk-head"><button data-line="-1" title="Previous line (K)">‹ Line</button><span class="dk-id" id="dk-id"></span><span class="where" id="dk-where"></span><span id="dk-bead" class="beadchip"></span><span class="sp"></span><button type="button" id="dk-versions" title="The versions of this line (P)">Versions</button><button data-line="1" title="Next line (J)">Line ›</button></div>
<form id="ed"><textarea id="ed-text" rows="2" spellcheck="true" aria-label="The text of this line (E)"></textarea><div class="ed-btns"><button id="ed-save" type="submit" title="Write this text to the bead behind the line (Ctrl or Cmd + Enter)">Save to bead</button><button id="ed-add" type="button" title="Keep this wording as one more version; the bead is not changed">Add as a version</button><button id="ed-reset" type="button" title="Drop your unsaved wording">Reset</button></div></form>
<div id="dk-warn" class="warn"></div><div id="dk-flags"></div><div id="dk-msg"></div>
</section>
<script>
const S=${data};const SH=${shapeData};const LIVE=${liveData};
const st={line:Math.max(0,Math.min(S.lines.length-1,+(location.hash.slice(1))||0)),v:0,mode:'cards',page:0};
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mk=s=>esc(s).replace(/\\[N\\]/g,'<mark title="Unknown number: fill in or drop">[N]</mark>');
const L=()=>S.lines[st.line];
const liked=l=>l.liked||[];const kept=l=>l.accepted||[];
async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json','x-lavish-token':LIVE.token},body:JSON.stringify(b)});if(!r.ok){alert(await r.text());return false}return true}
async function toggleLike(id){const l=L();const on=!liked(l).includes(id);if(await post('/api/like',{ref:l.ref,id,on})){l.liked=liked(l).filter(x=>x!==id);if(on)l.liked.push(id);draw()}return on}
async function toggleKeep(id){const l=L();const on=!kept(l).includes(id);if(await post('/api/accept',{ref:l.ref,id,on})){l.accepted=kept(l).filter(x=>x!==id);if(on)l.accepted.push(id);draw()}}
function go(i){st.line=(i+S.lines.length)%S.lines.length;st.v=0;st.page=0;st.mode='cards';location.hash=st.line;draw()}
function chips(){$('#chips').innerHTML=S.lines.map((l,i)=>'<button class="chip'+(i===st.line?' cur':'')+(liked(l).length?' has-like':'')+(kept(l).length?' has-keep':'')+LV.chip(l)+'" data-go="'+i+'">'+(l.ref==='summary'?'0 Summary':i)+'</button>').join('');
 $('#kept').textContent=S.lines.filter(l=>kept(l).length).length+' of '+S.lines.length+' lines kept · on line '+st.line+' (0 to '+(S.lines.length-1)+')'}
function ctx(l){const c=(l.claims||[]).map(c=>'<li><span class="basis'+(c.basis==='cv.md'?' ok':'')+'">'+(c.basis==='cv.md'?'in cv.md':esc(c.basis))+'</span>'+esc(c.text)+(c.q?' <span class="q">'+esc(c.q)+'</span>':'')+'</li>').join('');
 return '<div class="ctx"><button data-line="-1" title="Previous line (K)">‹ Line</button><div class="w"><div class="where"><span class="lid">Line '+st.line+(l.ref==='summary'?' · Summary':'')+'</span> '+esc(l.where)+'</div><div class="now"><span class="lbl">On the résumé now</span>'+mk(l.source)+'</div>'+(c?'<details><summary>Facts this line leans on</summary><ul>'+c+'</ul></details>':'')+'</div><button data-line="1" title="Next line (J)">Line ›</button></div>'
 +'<div class="tabs"><button data-mode="cards" class="'+(st.mode==='cards'?'sel':'')+'">All versions ('+l.versions.length+')</button><button data-mode="compare" class="'+(st.mode==='compare'?'sel':'')+'">Compare liked ('+liked(l).length+')</button></div>'}
function cards(l){if(!l.versions.length)return '<div class="stage"><p class="note">No versions yet for this line.</p></div>';
 return '<div class="grid all">'+l.versions.map(v=>{const on=liked(l).includes(v.id),k=kept(l).includes(v.id);
  return '<div class="cc'+(k?' k':on?' l':'')+foc(v.id)+'" data-vcard="'+v.id+'">'+shp(l,v.id)+'<div class="row"><span class="vid">'+v.id+'</span><span class="angle">'+esc(v.angle)+'</span><span class="sp">'+v.text.length+' chars</span></div><div class="text" data-raw="'+esc(v.text)+'">'+mk(v.text)+'</div><div class="row"><span class="sp"></span><button data-like="'+v.id+'" class="'+(on?'on':'')+'">'+(on?'♥ Liked':'♡ Like')+'</button><button data-keep="'+v.id+'" class="'+(k?'kept':'')+'">'+(k?'Kept ✓':'Keep')+'</button><button data-edit="'+v.id+'" title="Load this wording into the editor below">Edit from this</button></div></div>'}).join('')+'</div>'
 +'<div class="keys"><kbd>1</kbd>–<kbd>9</kbd> like that version · <kbd>C</kbd> compare liked · <kbd>J</kbd>/<kbd>K</kbd> next/previous line · <kbd>P</kbd> paper · <kbd>E</kbd> edit · <kbd>S</kbd> side panels · <kbd>F</kbd> full screen · <kbd>H</kbd> fold header</div>'}
function shp(l,id){const k=SH[l.versions.findIndex(v=>v.id===id)];if(!k)return '';return '<span class="shape" title="Say: '+esc(k.spoken)+'">'+k.svg+'<span>'+esc(k.spoken)+'</span></span>'}
function foc(id){return S.focus&&S.focus.line===st.line&&S.focus.id===id?' focus':''}
function compare(l){const ids=liked(l);if(!ids.length)return '<div class="stage"><p class="note">Nothing liked on this line yet. Go through the cards and Like the ones worth a second look.</p><button data-mode="cards">Back to cards</button></div>';
 const pages=Math.ceil(ids.length/4);st.page=Math.min(st.page,pages-1);const shown=ids.slice(st.page*4,st.page*4+4).map(id=>l.versions.find(v=>v.id===id)).filter(Boolean);
 return '<p class="note">'+ids.length+' liked. Drop the ones you don\\'t want, Keep the one to use.'+(pages>1?' Showing '+(st.page*4+1)+' to '+(st.page*4+shown.length)+'. <button data-page="-1">‹</button> <button data-page="1">›</button>':'')+'</p><div class="grid">'+shown.map(v=>{const k=kept(l).includes(v.id);
  return '<div class="cc'+(k?' k':'')+foc(v.id)+'" data-vcard="'+v.id+'">'+shp(l,v.id)+'<div class="text" data-raw="'+esc(v.text)+'">'+mk(v.text)+'</div><div class="row"><span class="vid">'+v.id+'</span><span class="angle">'+esc(v.angle)+'</span><span class="sp">'+v.text.length+' chars</span><button data-drop="'+v.id+'">Drop</button><button data-keep="'+v.id+'" class="'+(k?'kept':'')+'">'+(k?'Kept ✓':'Keep')+'</button></div></div>'}).join('')+'</div>'}
function draw0(){const l=L();chips();$('#app').innerHTML=LV.view()==='paper'?'':ctx(l)+(st.mode==='compare'?compare(l):cards(l))}
let E=null,D=null,hatsOn=localStorage.bvHats!=='off',hatSeq=0;
Promise.all([import('/vendor/lib-embed/index.js'),import('/vendor/lib-embed/dom.js')]).then(([e,d])=>{E=e;D=d;const st=document.createElement('style');st.textContent=E.hatCss();document.head.append(st);draw()}).catch(()=>{});
function markN(el){const ch=[...el.querySelectorAll('.cl-ch')];for(let i=0;i+2<ch.length;i++){if(ch[i].textContent==='['&&ch[i+1].textContent==='N'&&ch[i+2].textContent===']'){const m=document.createElement('mark');m.title='Unknown number: fill in or drop';ch[i].before(m);m.append(ch[i],ch[i+1],ch[i+2]);i+=2}}}
function hatify(){document.body.classList.toggle('hats',hatsOn&&!!E);const b=$('#hats');if(b){b.style.display=E?'':'none';b.textContent=hatsOn?'Hats on':'Hats off'}
 if(!hatsOn||!E)return;const els=[...document.querySelectorAll('.cc .text')].filter(el=>el.dataset.raw!=null);if(!els.length)return;
 const seq=++hatSeq;const lines=els.map(el=>el.dataset.raw.replace(/\\s+/g,' '));
 E.createSession(lines.join('\\n')).then(s=>{if(seq!==hatSeq)return;const by=E.hatsByLine(s.state().hats);els.forEach((el,i)=>{D.renderLine(el,lines[i],by.get(i));markN(el)})}).catch(e=>console.warn(e))}
function draw(){draw0();hatify();LV.sync();const f=document.querySelector('.cc.focus');if(f&&f.scrollIntoView)f.scrollIntoView({block:'nearest',behavior:'smooth'})}
document.addEventListener('click',async e=>{const t=e.target.closest('button,.dot');if(!t)return;const d=t.dataset;
 if(d.go!==undefined)return go(+d.go);if(d.line)return LV.step(+d.line);if(d.edit)return LV.editFrom(d.edit);if(d.mode){st.mode=d.mode;return draw()}
 if(d.v!==undefined){st.v=+d.v;return draw()}if(d.pass!==undefined){st.v++;return draw()}
 if(d.like)return toggleLike(d.like);
 if(d.keep)return toggleKeep(d.keep);if(d.drop)return toggleLike(d.drop);if(d.page){st.page=Math.max(0,st.page+ +d.page);return draw()}});
function fs(){if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen().catch(()=>{})}
function fold(){document.body.classList.toggle('folded');localStorage.bvFold=document.body.classList.contains('folded')?'1':''}
$('#fs').onclick=fs;const flipHats=()=>{hatsOn=!hatsOn;localStorage.bvHats=hatsOn?'on':'off';LV.hats(hatsOn);draw()};$('#hats').onclick=flipHats;$('#fold').onclick=fold;$('#unfold').onclick=fold;if(localStorage.bvFold)document.body.classList.add('folded');
document.addEventListener('fullscreenchange',()=>{$('#fs').textContent=document.fullscreenElement?'Exit full screen':'Full screen'});
document.addEventListener('keydown',e=>{if(e.target.closest&&e.target.closest('textarea,input'))return;if(e.metaKey||e.ctrlKey||e.altKey)return;const l=L();const k=e.key.toLowerCase();
 if(k==='t'&&E)flipHats();else if(k==='f')fs();else if(k==='h')fold();else if(k==='j')LV.step(1);else if(k==='k')LV.step(-1);else if(LV.key(e,k))return;else if(k==='c'){st.mode=st.mode==='compare'?'cards':'compare';draw()}
 else if(/^[1-9]$/.test(k)){const v=l.versions.find(x=>x.id==='v'+k);if(v)toggleLike(v.id)}
 else if(k==='arrowright')LV.step(1);else if(k==='arrowleft')LV.step(-1);});
const LV=(${liveShell.toString()})({S,st,L,$,esc,post,LIVE,go,draw:()=>draw()});
let seen=S.updated;
setInterval(async()=>{try{const r=await fetch('/api/raw');if(!r.ok)return;const n=await r.json();if(n.updated===seen)return;seen=n.updated;
 const jump=n.focus&&n.focus.at!==(S.focus&&S.focus.at)?n.focus.line:n.last_update&&n.last_update.at!==(S.last_update&&S.last_update.at)?n.last_update.lines.at(-1):null;Object.assign(S,n);
 if(jump!==null&&jump!==undefined&&jump!==st.line){st.line=jump;st.v=0;st.page=0;location.hash=jump}draw()}catch(e){}},1500);
draw();
</script></body></html>
`;
}

// ── Beads ───────────────────────────────────────────────────────────────────

export function beadBody(side, sidecarFile) {
  const rows = side.lines.map((l) => {
    const acc = (l.accepted || []).map((id) => l.versions.find((v) => v.id === id)).filter(Boolean);
    const pick = acc.length ? acc.map((v) => `  PICKED ${v.id} (${v.angle}): ${v.text}`).join('\n') : '  no pick yet';
    return `- ${l.ref} — ${l.versions.length} versions\n  NOW: ${l.source}\n${pick}`;
  }).join('\n');
  return [
    `Bullet version review for ${side.payload}. ${side.lines.filter((l) => l.accepted?.length).length} of ${side.lines.length} lines picked.`,
    '',
    'Rule: versions are never scored or ranked; only the candidate\'s pick is recorded. A pick here is not a confirmed:<hash> label on a bullet bead.',
    `Sidecar (all versions): ${sidecarFile}`,
    `Open the page: node bullet-versions.mjs serve ${side.payload.startsWith('/') ? side.payload : 'output/' + side.payload} --sync`,
    '',
    rows,
  ].join('\n');
}

function storeBin(store) {
  const p = join(homedir(), '.local', 'bin', store);
  if (!existsSync(p)) throw new Error(`no bead store wrapper at ${p}`);
  return p;
}

export function syncBead(side, sidecarFile, { store = 'brain' } = {}) {
  const exe = storeBin(store);
  const title = `Bullet review: ${side.payload.replace(/^payload-|\.json$/g, '')}`;
  const body = beadBody(side, sidecarFile);
  if (side.review_bead) {
    execFileSync(exe, ['update', side.review_bead, '--title', title, '--body-file', '-'], { input: body, stdio: ['pipe', 'ignore', 'inherit'] });
    return { id: side.review_bead, created: false };
  }
  const out = execFileSync(exe, ['create', '--title', title, '--body-file', '-', '-l', 'project:career-ops,bullet-review,sys:resume', '--json'], { input: body, encoding: 'utf8' });
  const parsed = JSON.parse(out);
  const id = parsed.id || parsed[0]?.id;
  if (!id) throw new Error(`could not read the new bead id from: ${out.slice(0, 200)}`);
  side.review_bead = id;
  return { id, created: true };
}

// ── apply ───────────────────────────────────────────────────────────────────

export function applyToPayload(payload, side, ref) {
  const line = lineOf(side, ref);
  if ((line.accepted || []).length !== 1) throw new Error(`${ref}: apply needs exactly one accepted version (has ${(line.accepted || []).length})`);
  const text = line.versions.find((v) => v.id === line.accepted[0]).text;
  if (/\[N\]/.test(text)) throw new Error(`${ref}: accepted text still has an [N] placeholder`);
  if (ref === 'summary') payload.summary = text;
  else {
    const m = /^experience\[(\d+)\]\.bullets\[(\d+)\]$/.exec(ref);
    if (!m) throw new Error(`cannot apply to ${ref}`);
    const arr = payload.experience[+m[1]].bullets;
    if (typeof arr[+m[2]] === 'string') arr[+m[2]] = text; else arr[+m[2]].text = text;
  }
  line.previous_source = line.source;
  line.source = text;
  return text;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function flag(argv, name, dflt) {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.slice(name.length + 3);
  return argv.includes(`--${name}`) ? true : dflt;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const POSTS = new Set(['/api/accept', '/api/like', '/api/own', '/api/update', '/api/edit', '/api/look', '/api/set']);
// A pulse is held this long at most, so a copy of the page that went away without closing its request is dropped soon after.
const PULSE_MS = 25000;
// Twice a pulse and a little: a copy of the page not heard from for this long is closed.
const OPEN_MS = 60000;
const HTML = 'text/html; charset=utf-8';

/** The lines of the résumé as the beads have them now, each with its flags. */
export function readLines(payloadPath, { resumeId = null, about = '' } = {}, live = resolveLive(payloadPath, resumeId)) {
  return liveLines(live, { lines: payloadLines(live.payload), about, source: voiceSource() });
}

const sheetOf = (payload, format) => resolvePageFormat(format ?? payload.page_format, { profilePath: getProfilePath(), country: payload.country });

/**
 * The page's server, not yet listening. Bind it to 127.0.0.1: the page can
 * rewrite beads, and the token it carries is only a secret from pages on other
 * origins while nobody else can fetch it.
 */
export function bulletServer(payloadPath, {
  resumeId = null, about = '', format = null, doSync = false, store = 'brain',
  keys: givenKeys = null, keysMod = null, embedDir = defaultEmbedDir(), cursorlessRoot = undefined,
  token = randomBytes(16).toString('hex'),
  pulseMs = PULSE_MS, openMs = OPEN_MS,
} = {}) {
  const sc = sidecarPath(payloadPath);
  if (!existsSync(sc)) {
    const side = emptySidecar(payloadPath);
    initSidecar(side, JSON.parse(readFileSync(payloadPath, 'utf8')));
    writeJsonAtomic(sc, side);
  }
  let keys = givenKeys ?? [];
  const ready = (givenKeys ? Promise.resolve(givenKeys)
    : keysMod ? import(resolve(String(keysMod))).then((m) => m.loadKeys({ root: cursorlessRoot, embed: embedDir }))
    : hasEmbed(embedDir) ? loadEmbedKeys({ embed: embedDir }) : Promise.resolve(loadCursorlessKeys({ root: cursorlessRoot })))
    .then((k) => { keys = k; }).catch((e) => console.error(`keys: ${e.message}`));
  let syncTimer = null;
  const scheduleSync = () => {
    if (!doSync) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      try { const s = loadSidecar(payloadPath); const r = syncBead(s, sc, { store }); writeJsonAtomic(sc, s); console.log(`synced ${r.id}`); } catch (e) { console.error(`sync failed: ${e.message}`); }
    }, 1500);
  };

  // One read of the bead stores serves the paper, its poll and the lines for a moment; each read lists every store.
  // It is held at least as long as it took, counted from its end, so a slow store is not read back to back
  // and the server stays free to answer between reads. A save drops it.
  let shown = null;
  const live = () => {
    if (!shown || Date.now() > shown.until) {
      const began = Date.now();
      const render = renderLive(payloadPath, { server: '', token, resumeId, tree: false, trigger: 'every 4s, bvnow from:body' });
      shown = { until: Date.now() + Math.max(1500, Date.now() - began), render };
    }
    return shown.render;
  };
  /** The lines and every field of a render. Reads no store: where each text came from is worked out from the render's own read. */
  const fieldsOf = (render, about = subject) => {
    const lines = readLines(payloadPath, { about }, render);
    const marked = resolveLive(payloadPath, resumeId, { idx: render.idx, resumeBead: render.resumeBead, payload: pathMarked(JSON.parse(readFileSync(payloadPath, 'utf8'))), warn: () => {} }).payload;
    return { lines, fields: pageFields(render, { lines, marked }) };
  };

  // What changes on the open copies of the page: `rev` counts the saves made through this server, and each copy
  // holds a request open (a pulse) that is answered the moment it moves, so a save is on screen without a reload.
  const boot = randomBytes(6).toString('hex');
  let subject = about;
  let rev = 0;
  const waiting = new Set();
  const changed = () => {
    shown = null;
    rev += 1;
    for (const answer of [...waiting]) answer();
  };
  // page id -> { look, at, acted, seen }: what each open copy last said it shows.
  const looks = new Map();
  /** The copy of the page a person used last, among those still open. Copies not heard from are forgotten here. */
  const current = () => {
    for (const [page, p] of looks) if (Date.now() - p.seen > openMs) looks.delete(page);
    return [...looks.values()].sort((a, b) => b.acted - a.acted || b.at - a.at)[0] ?? null;
  };
  /** Where the reader is: the selected line and what is on screen, each as the field it is now. */
  const lookNow = (render) => {
    const cur = current();
    if (!cur) return { open: false, copies: 0, rev, about: subject, selected: null, visible: [], fields: [] };
    const { look } = cur;
    // The About box is each copy's own; the lines are marked by the subject this copy has in it.
    const { fields } = fieldsOf(render, look.about ?? subject);
    const byName = new Map(fields.map((f) => [f.field, f]));
    const visible = [];
    const others = new Map();
    for (const { ref, page } of look.visible) {
      const line = byName.get(ref);
      if (line?.line !== undefined) { visible.push({ ...line, page }); continue; }
      // A tagged block that is not a line (a job's heading, the header, a skills row) stands for the fields under it.
      const stem = ref.replace(/#frame$/, '').replace(/^candidate\.(title|contacts)$/, 'candidate');
      for (const f of fields) {
        if (f.line !== undefined || others.has(f.field)) continue;
        if (f.field === stem || f.field.startsWith(`${stem}.`) || f.field.startsWith(`${stem}[`)) others.set(f.field, { ...f, page });
      }
    }
    const selected = byName.get(look.selected);
    return {
      open: true,
      copies: looks.size,
      seen: new Date(cur.seen).toISOString(),
      ago: Math.round((Date.now() - cur.seen) / 100) / 10,
      rev,
      view: look.view,
      about: look.about ?? subject,
      zoom: look.zoom,
      sheets: look.sheets,
      selected: selected ? { ...selected, ...(look.draft === null ? {} : { draft: look.draft }) } : null,
      marked: look.marked,
      visible,
      fields: [...others.values()],
      ...(look.cards ? { cards: look.cards } : {}),
    };
  };
  const clip = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
  /** A copy of the page's report of what it shows, kept to the shape lookNow() reads. */
  const lookOf = (b) => ({
    view: b.view === 'versions' ? 'versions' : 'paper',
    selected: clip(b.selected, 200),
    visible: (Array.isArray(b.visible) ? b.visible : []).slice(0, 500).filter((v) => typeof v?.ref === 'string').map((v) => ({ ref: v.ref.slice(0, 200), page: Number.isInteger(v.page) ? v.page : null })),
    sheets: Number.isInteger(b.sheets) ? b.sheets : null,
    zoom: Number.isFinite(b.zoom) ? b.zoom : null,
    about: clip(b.about, 200),
    draft: clip(b.draft, 5000),
    marked: typeof b.marked?.text === 'string' ? { ref: clip(b.marked.ref, 200), text: b.marked.text.slice(0, 2000) } : null,
    cards: Array.isArray(b.cards) ? b.cards.slice(0, 100).map((c) => String(c).slice(0, 40)) : null,
  });
  /** The sidecar with a line for every line the résumé has now, each showing its current text. */
  const sideNow = () => {
    const side = loadSidecar(payloadPath);
    let render;
    try { render = live(); } catch { return side; }
    const sources = () => JSON.stringify(side.lines.map((l) => [l.ref, l.source]));
    const before = sources();
    initSidecar(side, render.payload);
    if (sources() !== before) { side.updated = now(); writeJsonAtomic(sc, side); }
    return side;
  };
  const readBody = (req) => new Promise((ok, fail) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 1e5) { req.destroy(); fail(new Error('body too large')); } });
    req.on('end', () => ok(raw));
    req.on('error', fail);
  });

  const server = createServer(async (req, res) => {
    const send = (code, type, body, extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(body); };
    const json = (code, value) => send(code, 'application/json', JSON.stringify(value));
    try {
      // Another site can point a name of its own at 127.0.0.1 and read this page, token included. A request not addressed to loopback is refused.
      if (!LOOPBACK.has(String(req.headers.host || '').replace(/:\d+$/, ''))) return send(403, 'text/plain', 'this page answers on 127.0.0.1 only');
      const url = new URL(req.url, 'http://127.0.0.1');
      const path = url.pathname;
      if (req.method === 'GET') {
        if (path === '/') return send(200, HTML, renderCards(sideNow(), { keys, token, about: subject, rev, boot }));
        if (path === '/paper') {
          let r;
          try { r = live(); } catch (e) { return send(503, HTML, `<!doctype html><meta charset="utf-8"><body style="font:15px/1.5 system-ui;padding:24px;color:#fff;background:#6f737a"><p>The paper view reads the bead stores, and they could not be read.</p><pre>${esc(e.message)}</pre></body>`); }
          const sheet = sheetOf(r.payload, format);
          return send(200, HTML, paperDoc(await printReady(r.html, { format: sheet, country: r.payload.country }), { format: sheet, embed: hasEmbed(embedDir) }));
        }
        if (path === '/poll') {
          const r = live();
          const [v, shape] = [url.searchParams.get('v'), url.searchParams.get('s')];
          // A change outside the tagged elements (a job's title, its dates, a bullet added) is one pollAnswer() either
          // does not see (no tagged element changed) or answers with a reload of the paper. The sheets take the new
          // document's body in place instead, so the reader keeps their place.
          if (shape && shape !== r.struct) return send(200, HTML, `<div id="bv-sheets" hx-swap-oob="innerHTML">${/<body[^>]*>([\s\S]*)<\/body>/i.exec(r.html)[1]}</div>`);
          const a = pollAnswer(r, { v, s: shape });
          return send(a.code, HTML, a.body, a.headers);
        }
        if (path === '/api/pulse') {
          // A copy that holds a pulse is open, whether or not anything on it moves.
          const heard = () => { const page = looks.get(url.searchParams.get('page')); if (page) page.seen = Date.now(); };
          heard();
          let timer = null;
          const answer = () => {
            clearTimeout(timer);
            waiting.delete(answer);
            heard();
            json(200, { rev, boot, about: subject });
          };
          if (url.searchParams.get('rev') !== String(rev) || url.searchParams.get('boot') !== boot) return answer();
          timer = setTimeout(answer, pulseMs);
          waiting.add(answer);
          res.on('close', () => { clearTimeout(timer); waiting.delete(answer); });
          return undefined;
        }
        if (path === '/api/look' || path === '/api/fields') {
          let r;
          try { r = live(); } catch (e) { return json(503, { error: `The bead stores could not be read: ${e.message}` }); }
          return json(200, path === '/api/look' ? lookNow(r) : { about: subject, fields: fieldsOf(r).fields });
        }
        if (path === '/htmx.min.js') return send(200, 'text/javascript; charset=utf-8', readFileSync(HTMX_SRC));
        const vendor = /^\/vendor\/lib-embed\/([\w.-]+\.js(?:\.map)?)$/.exec(path);
        if (vendor) { const f = join(embedDir, vendor[1]); return existsSync(f) ? send(200, f.endsWith('.map') ? 'application/json' : 'text/javascript; charset=utf-8', readFileSync(f)) : send(404, 'text/plain', 'no lib-embed build'); }
        if (path === '/api/raw') return json(200, loadSidecar(payloadPath));
        if (path === '/api/state') return json(200, compact(loadSidecar(payloadPath), { full: true }));
        if (path === '/api/lines') {
          let r;
          try { r = live(); } catch (e) { return json(503, { error: `The bead stores could not be read: ${e.message}` }); }
          sideNow();
          const asked = url.searchParams.has('about') ? url.searchParams.get('about') : subject;
          return json(200, { about: asked, lines: readLines(payloadPath, { about: asked }, r) });
        }
        return send(404, 'text/plain', 'not found');
      }
      if (req.method !== 'POST' || !POSTS.has(path)) return send(404, 'text/plain', 'not found');
      if (req.headers['x-lavish-token'] !== token) return send(403, 'text/plain', 'bad token');
      try {
        const b = JSON.parse(await readBody(req) || '{}');
        if (path === '/api/look') {
          if (typeof b.page !== 'string' || !b.page || b.page.length > 40) return send(400, 'text/plain', 'a look names its page');
          current();
          const was = looks.get(b.page);
          const at = Date.now();
          looks.set(b.page, { look: lookOf(b.look ?? {}), at, seen: at, acted: b.user === true || !was ? at : was.acted });
          return json(200, { ok: true });
        }
        if (path === '/api/edit') {
          // A save is judged against the bead as it is now, not against a read from a moment ago.
          shown = null;
          const line = findLine(readLines(payloadPath, {}, live()), b.ref ?? b.line ?? b.bead);
          const out = saveLine(line, b.text, { base: b.base, force: b.force === true, source: voiceSource() });
          if (out.conflict) return json(409, out);
          shown = null;
          if (out.saved) { changed(); console.log(`saved ${out.bead} (${line.ref})${out.lapsed ? '; its confirmation lapsed' : ''}`); }
          return json(200, out);
        }
        if (path === '/api/set') {
          const key = b.field ?? b.line ?? b.bead;
          // The About box is the one field that is the page's own: it has no home to save to and no earlier text to protect.
          if (key === 'about') {
            const was = subject;
            subject = String(b.text ?? '').trim().slice(0, 200);
            if (subject !== was) changed();
            return json(200, { saved: subject !== was, ...(subject === was ? { same: true } : {}), field: 'about', home: 'page', was: { text: was }, now: { text: subject } });
          }
          // Judged against each home as it is now, as a line's save is.
          shown = null;
          const r = live();
          const { lines, fields } = fieldsOf(r);
          const field = findField(fields, key, { selected: current()?.look.selected });
          const out = saveField(field, b.text, { live: r, lines, payloadPath, base: b.base, force: b.force === true, source: voiceSource() });
          if (out.conflict) return json(409, { ...out, field: field.field });
          if (out.saved) { changed(); console.log(`saved ${field.field} to ${out.bead ?? 'the payload file'}${out.lapsed ? '; its confirmation lapsed' : ''}`); }
          return json(200, { ...out, field: field.field });
        }
        const s = loadSidecar(payloadPath);
        if (path === '/api/update') {
          const lines = applyUpdate(s, b, { keys });
          writeJsonAtomic(sc, s);
          scheduleSync();
          return json(200, compact(s, { full: false }).lines.filter((_, i) => lines.includes(i)).map((l) => ({ line: s.lines.findIndex((x) => x.ref === l.ref), lk: l.lk || [], kept: l.acc.map((a) => a.id) })));
        }
        if (path === '/api/accept') setAccepted(s, b.ref, b.id, b.on !== false);
        else if (path === '/api/like') setLiked(s, b.ref, b.id, b.on !== false);
        else addOwn(s, b.ref, b.text, { pick: 'like' });
        writeJsonAtomic(sc, s);
        scheduleSync();
        return json(200, { ok: true });
      } catch (e) { return send(400, 'text/plain', e.message); }
    } catch (e) { return send(500, 'text/plain', e.message); }
  });
  /** Answer the pulses still held, so the server can close. */
  const stop = () => { for (const answer of [...waiting]) answer(); clearTimeout(syncTimer); };
  return { server, token, ready, stop };
}

/**
 * Where a running `serve` says how to reach it, beside the payload: its port
 * and the page's token, for `page` on the same machine. The token keeps other
 * web origins from posting to the page; it is no secret from this user's own
 * files, which can already write every bead.
 */
export const pageFilePath = (payloadPath) => `${payloadPath.replace(/\.json$/, '')}.page.json`;

export function writePageFile(payloadPath, { port, token }) {
  const file = pageFilePath(payloadPath);
  writeFileSync(file, `${JSON.stringify({ pid: process.pid, port, token, started: now() }, null, 2)}\n`, { mode: 0o600 });
  return file;
}

function serve(payloadPath, argv) {
  const port = +flag(argv, 'port', 4390);
  const host = String(flag(argv, 'host', '127.0.0.1'));
  if (!LOOPBACK.has(host)) throw new Error(`serve stays on 127.0.0.1: this page can rewrite beads, so --host=${host} is refused`);
  const resumeId = flag(argv, 'resume', null);
  const embedDir = resolve(String(flag(argv, 'embed', defaultEmbedDir())));
  try {
    if (!Object.keys(loadBindings(payloadPath).bindings).length) {
      const { added } = bindPayload(payloadPath);
      console.log(`no bead bindings yet: created ${added.length}`);
    }
  } catch (e) { console.error(`bindings: ${e.message}`); }
  const { server, token } = bulletServer(payloadPath, {
    resumeId: resumeId === true ? null : resumeId,
    about: String(flag(argv, 'about', '') || ''),
    format: flag(argv, 'format', null),
    doSync: flag(argv, 'sync', false),
    store: flag(argv, 'store', 'brain'),
    keysMod: flag(argv, 'keys', null),
    embedDir,
    cursorlessRoot: flag(argv, 'cursorless', undefined) || undefined,
  });
  server.listen(port, '127.0.0.1', () => {
    const file = writePageFile(payloadPath, { port: server.address().port, token });
    // A page file that outlives its server would send `page` to a dead port, or to whatever listens there next.
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { rmSync(file, { force: true }); process.exit(0); });
    console.log(`bullet versions: http://127.0.0.1:${server.address().port}/  (${sidecarPath(payloadPath)})${hasEmbed(embedDir) ? `  cursorless: ${embedDir}` : `  hats: off (no lib-embed build in ${embedDir})`}`);
  });
}

function printLine(l) {
  console.log(`${String(l.n).padStart(2)}  ${l.status.padEnd(11)}  ${(l.hash ?? '-').padEnd(12)}  ${l.bead ?? 'no bead'}${l.editable ? '' : '  (read only)'}`);
  console.log(`    ${l.text}`);
  for (const f of l.flags) console.log(`    ! ${f.check}: ${f.problem}`);
}

const shortText = (text, max = 110) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function printField(f) {
  const home = f.home === 'bead' ? `${f.bead}${f.status ? ` ${f.status}` : ''}` : f.home === 'payload' ? 'payload file' : 'read only';
  console.log(`${f.line === undefined ? '  ' : String(f.line).padStart(2)}  ${f.field}  hash ${f.hash ?? '-'}  ${home}${f.page ? `  sheet ${f.page}` : ''}`);
  console.log(`    ${f.line === undefined ? shortText(f.text) : f.text}`);
  if (f.draft !== undefined) console.log(`    unsaved in the editor: ${f.draft}`);
  for (const flagged of f.flags ?? []) console.log(`    ! ${flagged.check}: ${flagged.problem}`);
  if (!f.editable) console.log(`    (${f.why})`);
}

/**
 * `page`: the open page's own tool, for an agent with a shell on the machine
 * that serves it. It asks the running server, so a line's number and a field's
 * name mean what they mean on the page (same résumé bead, same order), and a
 * save is on the open page at once.
 */
async function pageTool(payloadPath, args, rest) {
  const file = pageFilePath(payloadPath);
  if (!existsSync(file)) { console.error(`no page is being served for this payload (no ${basename(file)}): start it with  node bullet-versions.mjs serve ${payloadPath}`); return 1; }
  const at = JSON.parse(readFileSync(file, 'utf8'));
  const call = async (path, body) => {
    let res;
    try {
      res = await fetch(`http://127.0.0.1:${at.port}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-lavish-token': at.token }, body: JSON.stringify(body) } : {});
    } catch (e) {
      throw new Error(`the page for this payload does not answer on port ${at.port} (${e.cause?.code ?? e.message}): start it again with serve`);
    }
    const raw = await res.text();
    let value;
    try { value = JSON.parse(raw); } catch { value = null; }
    return { status: res.status, value, raw };
  };
  const asJson = !!flag(rest, 'json', false);
  const [verb = 'look', key] = args;

  if (verb === 'look' || verb === 'fields') {
    const r = await call(`/api/${verb}`);
    if (r.status !== 200) { console.error(r.value?.error ?? r.raw); return 1; }
    if (asJson) { console.log(JSON.stringify(r.value)); return 0; }
    if (verb === 'fields') { r.value.fields.forEach(printField); return 0; }
    const v = r.value;
    if (!v.open) { console.log('no copy of the page is open, so nobody is looking at a line. `page fields` lists every field.'); return 0; }
    console.log(`open in ${v.copies} ${v.copies === 1 ? 'window' : 'windows'}, heard from ${v.ago}s ago · ${v.view === 'paper' ? `paper view, ${v.sheets} ${v.sheets === 1 ? 'sheet' : 'sheets'}, zoom ${v.zoom}%` : 'versions view'}${v.about ? ` · about "${v.about}"` : ''}`);
    console.log('selected:');
    if (v.selected) printField(v.selected); else console.log('    a line the résumé no longer has');
    if (v.marked) console.log(`highlighted${v.marked.ref ? ` in ${v.marked.ref}` : ''}: ${v.marked.text}`);
    if (v.view === 'versions') { console.log(`version cards on screen: ${(v.cards ?? []).join(', ') || 'none'}`); return 0; }
    console.log(`lines on screen (${v.visible.length}):`);
    v.visible.forEach(printField);
    if (v.fields.length) { console.log(`other fields on screen (${v.fields.length}):`); v.fields.forEach(printField); }
    return 0;
  }

  if (verb === 'set') {
    const base = typeof flag(rest, 'base', null) === 'string' ? flag(rest, 'base', null) : null;
    const force = !!flag(rest, 'force', false);
    const typed = args.slice(2).join(' ');
    if (!key || (!typed && key !== 'about')) { console.error('usage: node bullet-versions.mjs page <payload.json> set <field|line|bead|selected> <text|-> --base=<hash>   (- reads the text from stdin)'); return 2; }
    if (!base && !force && key !== 'about') {
      console.error('set needs --base=<hash>: the hash `page` printed for this field when you read it, so a field that changed since is not overwritten. --force saves regardless.');
      return 2;
    }
    const r = await call('/api/set', { field: key, text: typed === '-' ? readFileSync(0, 'utf8') : typed, base, force });
    if (asJson && r.value) console.log(JSON.stringify(r.value));
    if (r.status === 409) {
      console.error(`not saved: ${r.value.field} changed since hash ${base} was read.`);
      console.error(`  it now reads (hash ${r.value.conflict.hash}): ${r.value.conflict.text}`);
      console.error('  read it again with `page`, or pass --force to save over it.');
      return 3;
    }
    if (r.status !== 200) { console.error(`not saved: ${r.raw}`); return 1; }
    if (asJson) return 0;
    const out = r.value;
    if (out.same) { console.log(`${out.field} already reads this; nothing saved`); return 0; }
    console.log(`saved ${out.field} to ${out.home === 'bead' ? `bead ${out.bead}` : out.home === 'payload' ? `the payload file at ${out.path}` : 'the page'}${out.now.hash ? `  hash ${out.now.hash}` : ''}${out.now.status ? `  ${out.now.status}` : ''}`);
    console.log(`  was: ${out.was.text}`);
    console.log(`  now: ${out.now.text}`);
    if (out.lapsed) console.log('  its bead\'s confirmation was for the old wording and no longer applies; a person confirms the new text');
    for (const flagged of out.flags ?? []) console.log(`  ! ${flagged.check}: ${flagged.problem}`);
    return 0;
  }
  console.error('usage: node bullet-versions.mjs page <payload.json> [look|fields|set <field> <text> --base=<hash>] [--json]');
  return 2;
}

async function main(argv) {
  if (argv.includes('--self-test')) return selfTest();
  const [cmd, file, ...rest] = argv;
  if (!cmd || !file) { console.error('usage: node bullet-versions.mjs <init|add|show|accept|unaccept|own|update|lines|edit|page|render|serve|sync|apply> <payload.json> ...'); return 2; }
  const payloadPath = resolve(file);
  const payload = JSON.parse(readFileSync(payloadPath, 'utf8'));
  const sc = sidecarPath(payloadPath);
  const args = rest.filter((a) => !a.startsWith('--'));
  const named = (name) => { const v = flag(rest, name, null); return typeof v === 'string' && v ? v : null; };
  const resumeId = named('resume');

  // These read the résumé from the beads and need no sidecar of versions.
  if (cmd === 'serve') { serve(payloadPath, rest); return undefined; }
  if (cmd === 'page') return pageTool(payloadPath, args, rest);
  if (cmd === 'lines') {
    const lines = readLines(payloadPath, { resumeId, about: named('about') ?? '' }).filter((l) => l.about);
    if (flag(rest, 'json', false)) console.log(JSON.stringify(lines.map(({ n, ref, bead, status, hash, editable, why, flags, text }) => ({ n, ref, bead, status, hash, editable, ...(why ? { why } : {}), flags, text }))));
    else lines.forEach(printLine);
    return 0;
  }
  if (cmd === 'edit') {
    const base = named('base');
    const force = !!flag(rest, 'force', false);
    if (!base && !force) {
      console.error('edit needs --base=<hash>: the hash `lines` printed for this line when you read it, so a bead that changed since is not overwritten. --force saves regardless.');
      return 2;
    }
    const typed = args.slice(1).join(' ');
    if (!args[0] || !typed) { console.error('usage: node bullet-versions.mjs edit <payload.json> <line|ref|bead> <text|-> --base=<hash>   (- reads the text from stdin)'); return 2; }
    const text = typed === '-' ? readFileSync(0, 'utf8') : typed;
    const line = findLine(readLines(payloadPath, { resumeId }), args[0]);
    const out = saveLine(line, text, { base, force, source: voiceSource() });
    if (out.conflict) {
      console.error(`not saved: ${line.bead} changed since hash ${base} was read.`);
      console.error(`  it now reads (hash ${out.conflict.hash}): ${out.conflict.text}`);
      console.error('  read it again with `lines`, or pass --force to save over it.');
      return 3;
    }
    if (out.same) { console.log(`${line.bead} already reads this; nothing saved`); return 0; }
    console.log(`saved ${out.bead}  ${line.ref}  hash ${out.now.hash}  ${out.now.status}`);
    console.log(`  was: ${out.was.text}`);
    console.log(`  now: ${out.now.text}`);
    if (out.lapsed) console.log('  its confirmation was for the old wording and no longer applies; a person confirms the new text');
    for (const f of out.flags) console.log(`  ! ${f.check}: ${f.problem}`);
    return 0;
  }
  if (cmd === 'render' && flag(rest, 'paper', false)) {
    const r = renderLive(payloadPath, { server: '', token: '', resumeId, tree: false });
    const sheet = sheetOf(r.payload, named('format'));
    const out = named('out') ?? `${payloadPath.replace(/\.json$/, '')}.paper.html`;
    writeFileSync(out, paperDoc(await printReady(r.html, { format: sheet, country: r.payload.country }), { format: sheet, live: false }));
    console.log(out);
    return 0;
  }

  let side = loadSidecar(payloadPath);
  if (cmd === 'init') {
    side ||= emptySidecar(payloadPath);
    const added = initSidecar(side, payload);
    writeJsonAtomic(sc, side);
    console.log(`${sc}: ${side.lines.length} lines (${added.length} new)`);
    return 0;
  }
  if (!side) { console.error(`no sidecar yet: run  node bullet-versions.mjs init ${file}`); return 2; }
  switch (cmd) {
    case 'add': {
      const src = args[0] === '-' || !args[0] ? readFileSync(0, 'utf8') : readFileSync(resolve(args[0]), 'utf8');
      const r = addBlob(side, JSON.parse(src));
      writeJsonAtomic(sc, side);
      console.log(`added ${r.versions} versions, ${r.claims} claims`);
      return 0;
    }
    case 'show':
      console.log(JSON.stringify(compact(side, { full: !!flag(rest, 'full', false) })));
      return 0;
    case 'accept': case 'unaccept':
      setAccepted(side, args[0], args[1], cmd === 'accept');
      writeJsonAtomic(sc, side);
      console.log(`${cmd}ed ${args[0]} ${args[1]}`);
      return 0;
    case 'own':
      addOwn(side, args[0], args.slice(1).join(' '));
      writeJsonAtomic(sc, side);
      console.log(`accepted own wording for ${args[0]}`);
      return 0;
    case 'update': {
      const src = args[0] === '-' || !args[0] ? readFileSync(0, 'utf8') : readFileSync(resolve(args[0]), 'utf8');
      const embedDir = resolve(String(flag(rest, 'embed', defaultEmbedDir())));
      // A blob may name a card by its hat shape; without a lib-embed build only v-numbers resolve.
      const keys = hasEmbed(embedDir) ? await loadEmbedKeys({ embed: embedDir }) : [];
      const touched = applyUpdate(side, JSON.parse(src), { keys });
      writeJsonAtomic(sc, side);
      console.log(`updated line${touched.length === 1 ? '' : 's'} ${touched.join(', ')}`);
      return 0;
    }
    case 'render': {
      const out = flag(rest, 'out', sc.replace(/\.json$/, '.html'));
      writeFileSync(out, renderHtml(side));
      console.log(out);
      return 0;
    }
    case 'sync': {
      const r = syncBead(side, sc, { store: flag(rest, 'store', 'brain') });
      writeJsonAtomic(sc, side);
      console.log(`${r.created ? 'created' : 'updated'} ${r.id}`);
      return 0;
    }
    case 'apply': {
      copyFileSync(payloadPath, `${payloadPath}.bak`);
      const text = applyToPayload(payload, side, args[0]);
      writeJsonAtomic(payloadPath, payload);
      writeJsonAtomic(sc, side);
      console.log(`${args[0]} <- ${text}`);
      return 0;
    }
    default:
      console.error(`unknown command ${cmd}`);
      return 2;
  }
}

function selfTest() {
  const assert = (c, m) => { if (!c) throw new Error(`self-test: ${m}`); };
  const payload = { summary: 'S', experience: [{ company: 'C', role: 'R', bullets: ['B0', { text: 'B1' }] }] };
  const side = emptySidecar('/x/payload-t.json');
  assert(initSidecar(side, payload).length === 3, 'init adds 3 lines');
  assert(initSidecar(side, payload).length === 0, 'init is idempotent');
  const r = addBlob(side, { lines: { summary: { versions: [{ angle: 'short', text: 'A' }, { angle: 'short', text: 'A' }, { angle: 'x', text: 'B [N]' }], claims: [{ text: 'k', basis: 'cv.md' }] } } });
  assert(r.versions === 2 && r.claims === 1, 'dedupes versions');
  assert(side.lines[0].versions.map((v) => v.id).join() === 'v1,v2', 'ids in order');
  setAccepted(side, 'summary', 'v1');
  addOwn(side, 'summary', 'Mine');
  assert(side.lines[0].accepted.join() === 'v1,v3', 'two picks');
  let threw = false; try { applyToPayload(payload, side, 'summary'); } catch { threw = true; }
  assert(threw, 'apply refuses two picks');
  setAccepted(side, 'summary', 'v1', false);
  assert(applyToPayload(payload, side, 'summary') === 'Mine' && payload.summary === 'Mine', 'apply writes');
  setAccepted(side, 'summary', 'v2'); setAccepted(side, 'summary', 'v3', false);
  threw = false; try { applyToPayload(payload, side, 'summary'); } catch { threw = true; }
  assert(threw, 'apply refuses [N]');
  const html = renderHtml(side, { live: true });
  assert(html.includes('<mark') && !/score|rank|best|recommend/i.test(html.replace(/<style[\s\S]*?<\/style>/, '')), 'html marks [N] and never ranks');
  setLiked(side, 'summary', 'v1'); addOwn(side, 'summary', 'Mine 2', { pick: 'like' });
  assert(side.lines[0].liked.length === 2 && !side.lines[0].accepted.includes('v4'), 'likes are separate from picks');
  const cards = renderCards(side);
  assert(cards.includes('requestFullscreen') && cards.includes('Fold header') && cards.includes('id="unfold"') && !/\bscore|\brank|\bbest\b|recommend/i.test(cards.replace(/<style[\s\S]*?<\/style>/, '')), 'cards page: full screen, fold, never ranks');
  const side2 = emptySidecar('/x/p.json'); initSidecar(side2, payload); addBlob(side2, { lines: { 'experience[0].bullets[1]': { versions: [{ angle: 'short', text: 'X' }, { angle: 'short', text: 'Y' }] } } });
  applyUpdate(side2, { line: 2, $set: { v1: 'kept', '2': 'liked' } });
  assert(side2.lines[2].accepted.join() === 'v1' && [...side2.lines[2].liked].sort().join() === 'v1,v2', 'update $set');
  applyUpdate(side2, [{ line: 'experience[0].bullets[1]', $pull: { liked: ['v2'] } }, { line: 2, $set: { v1: 'unkept' } }]);
  assert(side2.lines[2].accepted.length === 0 && side2.lines[2].liked.join() === 'v1', 'update $pull and unkept');
  threw = false; try { applyUpdate(side2, { line: 2, $set: { v9: 'liked' } }); } catch { threw = true; }
  assert(threw, 'update refuses unknown version');
  const testKeys = [{ id: 'bolt', spoken: 'bolt', svg: '<svg></svg>' }, { id: 'crosshairs', spoken: 'cross', svg: '<svg></svg>' }];
  applyUpdate(side2, { line: 2, shape: 'cross', $set: { bolt: 'kept' } }, { keys: testKeys });
  assert(side2.focus.id === 'v2' && side2.lines[2].accepted.join() === 'v1', 'shapes name cards');
  assert(renderCards(side2, { keys: testKeys }).includes('"spoken":"cross"') && !/<img/i.test(renderCards(side2, { keys: testKeys })), 'keys reach the page as inline SVG');
  const c = compact(side);
  assert(c.total === 3 && c.picked === 1, 'compact counts');
  assert(beadBody(side, 'f').includes('PICKED'), 'bead body lists picks');
  console.log('bullet-versions self-test: ok');
  return 0;
}

export { main };

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { if (code !== undefined) process.exitCode = code; }).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
