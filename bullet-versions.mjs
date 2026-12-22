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
 * Refs are the ones payload-beads.mjs and resume-beads.mjs use: `summary` and
 * `experience[i].bullets[j]`, so a line here, its bead binding and its approval
 * state all share one name.
 *
 * Card keys: each card wears a key from a swappable key set (lib/hat-keys.mjs by
 * default: Cursorless's own hat shape ids, spoken forms and SVGs, read from the
 * checkout at --cursorless). Shapes render as inline SVG; a spoken name works
 * anywhere a v-number does.
 *
 * Hats: when the allocate-hats IIFE bundle (Cursorless's real hat allocator,
 * vendored; default ~/code/allocate-hats/dist/allocate-hats.iife.js) is
 * present, `serve` puts Cursorless hats on the words of the cards on screen so
 * a word can be named aloud ("blue air"). Without it the page works the same.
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
 *   node bullet-versions.mjs render <payload.json> [--out=file.html]
 *   node bullet-versions.mjs serve  <payload.json> [--port=4390] [--host=127.0.0.1] [--sync] [--hats=path/to/allocate-hats.iife.js] [--cursorless=~/code/cursorless] [--keys=other-keyset.mjs]
 *   node bullet-versions.mjs sync   <payload.json> [--store=brain]
 *   node bullet-versions.mjs apply  <payload.json> <ref>        write the single accepted text into the payload (keeps a .bak)
 *   node bullet-versions.mjs --self-test
 *
 * ADD FORMAT (what an agent writes):
 *   { "lines": { "<ref>": {
 *       "claims":   [ { "text": "2,000+ users", "basis": "cv.md", "q": "optional question" } ],
 *       "versions": [ { "angle": "outcome-first", "text": "..." } ] } } }
 *   Versions with identical text are skipped; ids (v1, v2 ...) are assigned per line.
 */

import { execFileSync } from 'child_process';
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { createServer } from 'http';
import { homedir } from 'os';
import { basename, join, resolve } from 'path';
import { isMainModule } from './lib/is-main-module.mjs';
import { loadKeys as loadCursorlessKeys } from './lib/hat-keys.mjs';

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
 * The live page: one line at a time, its versions as flip cards (Like / Pass),
 * then a compare view that shows up to 4 liked versions side by side to narrow
 * them down and Keep the one(s) to use. Full screen button; the header folds
 * away to a thin strip. Order is the order versions were written or liked,
 * never a judgment.
 */
export function renderCards(side, { keys = [] } = {}) {
  const data = JSON.stringify(side).replace(/</g, '\\u003c');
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
.tools{display:flex;gap:6px;margin-left:auto}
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
.note{color:var(--mute);font-size:14px;margin:6px 0}.hat{position:relative}.hat::before{content:'';position:absolute;left:50%;top:-.22em;width:.42em;height:.2em;border-radius:50%;transform:translateX(-50%);background:var(--hc)}body.hats .cc .text{line-height:1.85}.hat[data-c=gray]{--hc:#8a8a8a}.hat[data-c=blue]{--hc:#3b7ff0}.hat[data-c=green]{--hc:#26a24a}.hat[data-c=red]{--hc:#e0393e}.hat[data-c=pink]{--hc:#ec6fb9}.hat[data-c=yellow]{--hc:#e2b900}.hat[data-c=purple]{--hc:#9457e0}.hat[data-c=black]{--hc:#111}.hat[data-c=white]{--hc:#fff}.hat[data-c=white]::before,.hat[data-c=black]::before{box-shadow:0 0 0 1px #888}.vid{font-weight:700;color:var(--ink);font-size:15px}.lid{font-weight:800;color:var(--ink);margin-right:8px;font-size:26px;vertical-align:middle}.cc .vid{font-size:18px}
mark{background:var(--warnbg);color:var(--warn);padding:0 3px;border-radius:3px}
.own{display:flex;gap:8px;width:100%;max-width:980px;margin-top:16px}.own textarea{flex:1;font:inherit;min-height:42px;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
.keys{font-size:12px;color:var(--mute);text-align:center;margin-top:8px}kbd{border:1px solid var(--line);border-radius:4px;padding:0 5px;font-size:11px}
</style></head><body>
<header><div class="full"><h1>Bullet versions</h1><span class="meta">${esc(side.payload)}${side.review_bead ? ` · bead ${esc(side.review_bead)}` : ''}</span></div>
<span class="meta"><span id="kept"></span></span><div class="chips full" id="chips"></div>
<div class="tools"><button id="fold" title="Fold the header (H)">Fold header</button><button id="hats" title="Cursorless hats on card words (T)">Hats</button><button id="fs" title="Full screen (F)">Full screen</button></div></header>
<button id="unfold" class="float" title="Show the header (H)">☰ Header</button>
<main id="app"></main>
<script src="/vendor/allocate-hats.js"></script>
<script>
const S=${data};const SH=${shapeData};
const st={line:Math.max(0,Math.min(S.lines.length-1,+(location.hash.slice(1))||0)),v:0,mode:'cards',page:0};
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mk=s=>esc(s).replace(/\\[N\\]/g,'<mark title="Unknown number: fill in or drop">[N]</mark>');
const L=()=>S.lines[st.line];
const liked=l=>l.liked||[];const kept=l=>l.accepted||[];
async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});if(!r.ok){alert(await r.text());return false}return true}
async function toggleLike(id){const l=L();const on=!liked(l).includes(id);if(await post('/api/like',{ref:l.ref,id,on})){l.liked=liked(l).filter(x=>x!==id);if(on)l.liked.push(id);draw()}return on}
async function toggleKeep(id){const l=L();const on=!kept(l).includes(id);if(await post('/api/accept',{ref:l.ref,id,on})){l.accepted=kept(l).filter(x=>x!==id);if(on)l.accepted.push(id);draw()}}
function go(i){st.line=(i+S.lines.length)%S.lines.length;st.v=0;st.page=0;st.mode='cards';location.hash=st.line;draw()}
function chips(){$('#chips').innerHTML=S.lines.map((l,i)=>'<button class="chip'+(i===st.line?' cur':'')+(liked(l).length?' has-like':'')+(kept(l).length?' has-keep':'')+'" data-go="'+i+'">'+(l.ref==='summary'?'0 Summary':i)+'</button>').join('');
 $('#kept').textContent=S.lines.filter(l=>kept(l).length).length+' of '+S.lines.length+' lines kept · on line '+st.line+' (0 to '+(S.lines.length-1)+')'}
function ctx(l){const c=(l.claims||[]).map(c=>'<li><span class="basis'+(c.basis==='cv.md'?' ok':'')+'">'+(c.basis==='cv.md'?'in cv.md':esc(c.basis))+'</span>'+esc(c.text)+(c.q?' <span class="q">'+esc(c.q)+'</span>':'')+'</li>').join('');
 return '<div class="ctx"><button data-line="-1" title="Previous line (K)">‹ Line</button><div class="w"><div class="where"><span class="lid">Line '+st.line+(l.ref==='summary'?' · Summary':'')+'</span> '+esc(l.where)+'</div><div class="now"><span class="lbl">On the résumé now</span>'+mk(l.source)+'</div>'+(c?'<details><summary>Facts this line leans on</summary><ul>'+c+'</ul></details>':'')+'</div><button data-line="1" title="Next line (J)">Line ›</button></div>'
 +'<div class="tabs"><button data-mode="cards" class="'+(st.mode==='cards'?'sel':'')+'">All versions ('+l.versions.length+')</button><button data-mode="compare" class="'+(st.mode==='compare'?'sel':'')+'">Compare liked ('+liked(l).length+')</button></div>'}
function cards(l){if(!l.versions.length)return '<div class="stage"><p class="note">No versions yet for this line.</p></div>';
 return '<div class="grid all">'+l.versions.map(v=>{const on=liked(l).includes(v.id),k=kept(l).includes(v.id);
  return '<div class="cc'+(k?' k':on?' l':'')+foc(v.id)+'" data-vcard="'+v.id+'">'+shp(l,v.id)+'<div class="row"><span class="vid">'+v.id+'</span><span class="angle">'+esc(v.angle)+'</span><span class="sp">'+v.text.length+' chars</span></div><div class="text" data-raw="'+esc(v.text)+'">'+mk(v.text)+'</div><div class="row"><span class="sp"></span><button data-like="'+v.id+'" class="'+(on?'on':'')+'">'+(on?'♥ Liked':'♡ Like')+'</button><button data-keep="'+v.id+'" class="'+(k?'kept':'')+'">'+(k?'Kept ✓':'Keep')+'</button></div></div>'}).join('')+'</div>'
 +'<div class="keys"><kbd>1</kbd>–<kbd>9</kbd> like that version · <kbd>C</kbd> compare liked · <kbd>J</kbd>/<kbd>K</kbd> next/previous line · <kbd>F</kbd> full screen · <kbd>H</kbd> fold header</div>'+own(l)}
function shp(l,id){const k=SH[l.versions.findIndex(v=>v.id===id)];if(!k)return '';return '<span class="shape" title="Say: '+esc(k.spoken)+'">'+k.svg+'<span>'+esc(k.spoken)+'</span></span>'}
function foc(id){return S.focus&&S.focus.line===st.line&&S.focus.id===id?' focus':''}
function own(l){return '<form class="own" data-own="'+esc(l.ref)+'"><textarea placeholder="Or write your own wording. It joins your liked cards."></textarea><button>Add mine</button></form>'}
function compare(l){const ids=liked(l);if(!ids.length)return '<div class="stage"><p class="note">Nothing liked on this line yet. Go through the cards and Like the ones worth a second look.</p><button data-mode="cards">Back to cards</button></div>';
 const pages=Math.ceil(ids.length/4);st.page=Math.min(st.page,pages-1);const shown=ids.slice(st.page*4,st.page*4+4).map(id=>l.versions.find(v=>v.id===id)).filter(Boolean);
 return '<p class="note">'+ids.length+' liked. Drop the ones you don\\'t want, Keep the one to use.'+(pages>1?' Showing '+(st.page*4+1)+' to '+(st.page*4+shown.length)+'. <button data-page="-1">‹</button> <button data-page="1">›</button>':'')+'</p><div class="grid">'+shown.map(v=>{const k=kept(l).includes(v.id);
  return '<div class="cc'+(k?' k':'')+foc(v.id)+'" data-vcard="'+v.id+'">'+shp(l,v.id)+'<div class="text" data-raw="'+esc(v.text)+'">'+mk(v.text)+'</div><div class="row"><span class="vid">'+v.id+'</span><span class="angle">'+esc(v.angle)+'</span><span class="sp">'+v.text.length+' chars</span><button data-drop="'+v.id+'">Drop</button><button data-keep="'+v.id+'" class="'+(k?'kept':'')+'">'+(k?'Kept ✓':'Keep')+'</button></div></div>'}).join('')+'</div>'}
function draw0(){const l=L();chips();$('#app').innerHTML=ctx(l)+(st.mode==='compare'?compare(l):cards(l))}
const HATS=typeof globalThis.allocateHats==='function';let hatsOn=HATS&&localStorage.bvHats!=='off';let prevHats=null;
const TOK=/[\\p{L}\\p{N}]+|[^\\s\\p{L}\\p{N}]/gu;
function hatify(){document.body.classList.toggle('hats',hatsOn);const b=$('#hats');if(b){b.style.display=HATS?'':'none';b.textContent=hatsOn?'Hats on':'Hats off'}
 if(!hatsOn||!HATS)return;const els=[...document.querySelectorAll('.cc .text')];const tokens=[],where=[];
 els.forEach((el,line)=>{const raw=el.dataset.raw;if(raw==null)return;let m;TOK.lastIndex=0;while((m=TOK.exec(raw))){if(m[0]==='N'&&raw.slice(m.index-1,m.index+2)==='[N]')continue;tokens.push({text:m[0],position:{line,character:m.index}});where.push({el,start:m.index,text:m[0]})}});
 if(!tokens.length)return;let hats;try{hats=globalThis.allocateHats({tokens,cursorPosition:{line:0,character:0},oldAssignments:prevHats||undefined,stability:'balanced'})}catch(e){console.warn(e);return}prevHats=hats;
 const per=new Map();hats.forEach(h=>{const w=where[h.tokenIdx];if(!per.has(w.el))per.set(w.el,[]);per.get(w.el).push({pos:w.start+h.charIdx,c:h.styleName.split('-')[0]})});
 for(const el of els){const raw=el.dataset.raw;if(raw==null)continue;const hs=(per.get(el)||[]).sort((a,b)=>a.pos-b.pos);let out='',i=0;
  for(const h of hs){out+=raw.slice(i,h.pos);const ch=[...raw.slice(h.pos)][0];out+='\\u0001'+h.c+'\\u0002'+ch+'\\u0003';i=h.pos+ch.length}out+=raw.slice(i);
  el.innerHTML=mk(out).replace(/\\u0001([a-z]+)\\u0002([\\s\\S]*?)\\u0003/g,(_,c,ch)=>'<span class="hat" data-c="'+c+'">'+ch+'</span>')}}
function draw(){draw0();hatify();const f=document.querySelector('.cc.focus');if(f&&f.scrollIntoView)f.scrollIntoView({block:'nearest',behavior:'smooth'})}
document.addEventListener('click',async e=>{const t=e.target.closest('button,.dot');if(!t)return;const d=t.dataset;
 if(d.go!==undefined)return go(+d.go);if(d.line)return go(st.line+ +d.line);if(d.mode){st.mode=d.mode;return draw()}
 if(d.v!==undefined){st.v=+d.v;return draw()}if(d.pass!==undefined){st.v++;return draw()}
 if(d.like)return toggleLike(d.like);
 if(d.keep)return toggleKeep(d.keep);if(d.drop)return toggleLike(d.drop);if(d.page){st.page=Math.max(0,st.page+ +d.page);return draw()}});
document.addEventListener('submit',async e=>{e.preventDefault();const f=e.target;const t=f.querySelector('textarea').value.trim();if(!t)return;
 if(await post('/api/own',{ref:f.dataset.own,text:t})){const r=await fetch('/api/raw');const n=await r.json();Object.assign(S,n);st.mode='compare';draw()}});
function fs(){if(document.fullscreenElement)document.exitFullscreen();else document.documentElement.requestFullscreen().catch(()=>{})}
function fold(){document.body.classList.toggle('folded');localStorage.bvFold=document.body.classList.contains('folded')?'1':''}
$('#fs').onclick=fs;$('#hats').onclick=()=>{hatsOn=!hatsOn;localStorage.bvHats=hatsOn?'on':'off';draw()};$('#fold').onclick=fold;$('#unfold').onclick=fold;if(localStorage.bvFold)document.body.classList.add('folded');
document.addEventListener('fullscreenchange',()=>{$('#fs').textContent=document.fullscreenElement?'Exit full screen':'Full screen'});
document.addEventListener('keydown',e=>{if(e.target.closest&&e.target.closest('textarea,input'))return;const l=L();const k=e.key.toLowerCase();
 if(k==='t'&&HATS){hatsOn=!hatsOn;localStorage.bvHats=hatsOn?'on':'off';draw()}else if(k==='f')fs();else if(k==='h')fold();else if(k==='j')go(st.line+1);else if(k==='k')go(st.line-1);else if(k==='c'){st.mode=st.mode==='compare'?'cards':'compare';draw()}
 else if(/^[1-9]$/.test(k)){const v=l.versions.find(x=>x.id==='v'+k);if(v)toggleLike(v.id)}
 else if(k==='arrowright')go(st.line+1);else if(k==='arrowleft')go(st.line-1);});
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

function serve(payloadPath, argv) {
  const port = +flag(argv, 'port', 4390);
  const host = flag(argv, 'host', '127.0.0.1');
  const doSync = flag(argv, 'sync', false);
  const keysMod = flag(argv, 'keys', null);
  let keys = [];
  const keysReady = (keysMod ? import(resolve(String(keysMod))).then((m) => m.loadKeys({ root: flag(argv, 'cursorless', undefined) })) : Promise.resolve(loadCursorlessKeys({ root: flag(argv, 'cursorless', undefined) || undefined }))).then((k) => { keys = k; }).catch((e) => console.error(`keys: ${e.message}`));
  const hatsLib = resolve(String(flag(argv, 'hats', process.env.BULLET_VERSIONS_HATS || join(homedir(), 'code', 'allocate-hats', 'dist', 'allocate-hats.iife.js'))));
  const sc = sidecarPath(payloadPath);
  let syncTimer = null;
  const scheduleSync = () => {
    if (!doSync) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      try { const s = loadSidecar(payloadPath); const r = syncBead(s, sc, { store: flag(argv, 'store', 'brain') }); writeJsonAtomic(sc, s); console.log(`synced ${r.id}`); } catch (e) { console.error(`sync failed: ${e.message}`); }
    }, 1500);
  };
  const server = createServer((req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    try {
      if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) return send(200, 'text/html; charset=utf-8', renderCards(loadSidecar(payloadPath), { keys }));
      if (req.method === 'GET' && req.url === '/vendor/allocate-hats.js') return existsSync(hatsLib) ? send(200, 'text/javascript; charset=utf-8', readFileSync(hatsLib)) : send(404, 'text/plain', 'no allocate-hats bundle');
      if (req.method === 'GET' && req.url === '/api/raw') return send(200, 'application/json', JSON.stringify(loadSidecar(payloadPath)));
      if (req.method === 'GET' && req.url === '/api/state') return send(200, 'application/json', JSON.stringify(compact(loadSidecar(payloadPath), { full: true })));
      if (req.method === 'POST' && ['/api/accept', '/api/like', '/api/own', '/api/update'].includes(req.url)) {
        let raw = '';
        req.on('data', (c) => { raw += c; if (raw.length > 1e5) req.destroy(); });
        req.on('end', () => {
          try {
            const b = JSON.parse(raw || '{}');
            const s = loadSidecar(payloadPath);
            if (req.url === '/api/accept') setAccepted(s, b.ref, b.id, b.on !== false);
            else if (req.url === '/api/like') setLiked(s, b.ref, b.id, b.on !== false);
            else if (req.url === '/api/update') { const lines = applyUpdate(s, b, { keys }); writeJsonAtomic(sc, s); scheduleSync(); return send(200, 'application/json', JSON.stringify(compact(s, { full: false }).lines.filter((_, i) => lines.includes(i)).map((l) => ({ line: s.lines.findIndex((x) => x.ref === l.ref), lk: l.lk || [], kept: l.acc.map((a) => a.id) })))); }
            else addOwn(s, b.ref, b.text, { pick: 'like' });
            writeJsonAtomic(sc, s);
            scheduleSync();
            send(200, 'application/json', '{"ok":true}');
          } catch (e) { send(400, 'text/plain', e.message); }
        });
        return undefined;
      }
      return send(404, 'text/plain', 'not found');
    } catch (e) { return send(500, 'text/plain', e.message); }
  });
  server.listen(port, host, () => console.log(`bullet versions: http://${host}:${port}/  (${sc})${existsSync(hatsLib) ? `  hats: ${hatsLib}` : '  hats: off (no allocate-hats bundle)'}`));
}

function main(argv) {
  if (argv.includes('--self-test')) return selfTest();
  const [cmd, file, ...rest] = argv;
  if (!cmd || !file) { console.error('usage: node bullet-versions.mjs <init|add|show|accept|unaccept|own|render|serve|sync|apply> <payload.json> ...'); return 2; }
  const payloadPath = resolve(file);
  const payload = JSON.parse(readFileSync(payloadPath, 'utf8'));
  const sc = sidecarPath(payloadPath);
  let side = loadSidecar(payloadPath);
  if (cmd === 'init') {
    side ||= emptySidecar(payloadPath);
    const added = initSidecar(side, payload);
    writeJsonAtomic(sc, side);
    console.log(`${sc}: ${side.lines.length} lines (${added.length} new)`);
    return 0;
  }
  if (!side) { console.error(`no sidecar yet: run  node bullet-versions.mjs init ${file}`); return 2; }
  const args = rest.filter((a) => !a.startsWith('--'));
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
    case 'render': {
      const out = flag(rest, 'out', sc.replace(/\.json$/, '.html'));
      writeFileSync(out, renderHtml(side));
      console.log(out);
      return 0;
    }
    case 'serve':
      serve(payloadPath, rest);
      return undefined;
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

if (isMainModule(import.meta.url)) {
  try { const code = main(process.argv.slice(2)); if (code !== undefined) process.exitCode = code; } catch (e) { console.error(e.message); process.exitCode = 1; }
}
