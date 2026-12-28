/**
 * resume-data.mjs — a tailored-CV payload as a list of addressable lines.
 *
 * Every line that build-cv-html.mjs puts on the page becomes one item with its
 * text, bolded phrases and ref. assignIds() gives each item an id that survives
 * reordering and editing. Nothing here scores or ranks wording.
 */
import { createHash } from 'node:crypto';

// build-cv-html.mjs turns **…** into bold; a span cannot contain '*'.
const BOLD_RE = /\*\*([^*]+)\*\*/g;

export function parseBold(raw) {
  const source = String(raw ?? '');
  const bold = [...source.matchAll(BOLD_RE)].map(m => m[1].trim()).filter(Boolean);
  return { text: source.replace(BOLD_RE, '$1').replace(/\s+/g, ' ').trim(), bold };
}

const list = v => (Array.isArray(v) ? v : []);

/** Flat list of items for one payload, in the order the sections are built. */
export function listItems(payload) {
  const items = [];
  const notRendered = [];
  const add = (section, kind, ref, raw, extra = {}) => {
    const { text, bold } = parseBold(raw);
    if (text) items.push({ section, kind, ref, group: section, text, bold, ...extra });
  };

  add('summary', 'summary', 'summary', payload.summary);
  list(payload.competencies).forEach((c, i) => add('competencies', 'competency', `competencies[${i}]`, c));

  list(payload.experience).forEach((e, i) => {
    const dates = e.dates || e.period || '';
    const under = [e.role, e.company].filter(Boolean).join(', ');
    const group = `experience|${e.company}|${e.role}|${dates}`;
    add('experience', 'heading', `experience[${i}]`, under, { group, dates, find: e.company || e.role });
    if (e.context) add('experience', 'context', `experience[${i}].context`, e.context, { group, under });
    list(e.bullets).filter(Boolean).forEach((b, j) =>
      add('experience', 'bullet', `experience[${i}].bullets[${j}]`, b, { group, under }));
  });

  list(payload.projects).forEach((p, i) => {
    const group = `projects|${p.name}`;
    add('projects', 'heading', `projects[${i}]`, p.name, { group });
    // The builder prints the description and drops the bullets when both exist.
    if (p.description) {
      add('projects', 'description', `projects[${i}].description`, p.description, { group, under: p.name });
      if (list(p.bullets).length) notRendered.push(`projects[${i}].bullets`);
    } else {
      list(p.bullets).filter(Boolean).forEach((b, j) =>
        add('projects', 'bullet', `projects[${i}].bullets[${j}]`, b, { group, under: p.name }));
    }
  });

  for (const section of ['education', 'certifications', 'awards']) {
    list(payload[section]).forEach((e, i) => {
      const group = `${section}|${e.title}`;
      add(section, 'entry', `${section}[${i}]`, [e.title, e.org].filter(Boolean).join(', '),
        { group, find: e.title, dates: e.year || '' });
      if (section === 'education' && e.description) {
        add(section, 'description', `${section}[${i}].description`, e.description, { group, under: e.title });
      }
      if (list(e.bullets).length) notRendered.push(`${section}[${i}].bullets`);
    });
  }

  list(payload.skills).forEach((s, i) => {
    const body = Array.isArray(s.items) ? s.items.filter(Boolean).join(', ') : String(s.items ?? '');
    add('skills', 'skill', `skills[${i}]`, s.category ? `${s.category}: ${body}` : body,
      { group: `skills|${s.category ?? i}`, find: parseBold(body).text });
  });

  list(payload.interests).forEach((x, i) =>
    add('interests', 'interest', `interests[${i}]`, typeof x === 'string' ? x : x?.title ?? x?.name));

  return { items, notRendered };
}

const words = t => new Set(String(t).toLowerCase().match(/[a-z0-9]+/g) ?? []);

function overlap(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

function newId(item, taken) {
  const hex = createHash('sha1').update(`${item.group}\n${item.text}`).digest('hex');
  for (let len = 4; len <= hex.length; len++) {
    if (!taken.has(hex.slice(0, len))) return hex.slice(0, len);
  }
  let n = 2;
  while (taken.has(`${hex}-${n}`)) n++;
  return `${hex}-${n}`;
}

/**
 * Give every item an id. `previous` is the `memory` returned last time.
 * Matching order: identical text, then a similar line under the same entry,
 * then the single leftover line under an entry (a full rewrite in place).
 * A removed line is remembered as retired, so restoring it restores its id.
 */
export function assignIds(items, previous = []) {
  const free = new Set(previous);
  const ids = new Array(items.length);
  const take = (i, old) => { ids[i] = old.id; free.delete(old); };

  items.forEach((item, i) => {
    const same = [...free].filter(o => o.kind === item.kind && o.text === item.text);
    const old = same.find(o => o.group === item.group) ?? same[0];
    if (old) take(i, old);
  });

  const pairs = [];
  items.forEach((item, i) => {
    if (ids[i]) return;
    for (const old of free) {
      if (old.retired || old.kind !== item.kind || old.group !== item.group) continue;
      const score = overlap(item.text, old.text);
      if (score >= 0.4) pairs.push({ i, old, score });
    }
  });
  for (const { i, old } of pairs.sort((a, b) => b.score - a.score)) {
    if (!ids[i] && free.has(old)) take(i, old);
  }

  items.forEach((item, i) => {
    if (ids[i]) return;
    const here = o => o.kind === item.kind && o.group === item.group;
    const olds = [...free].filter(o => !o.retired && here(o));
    const news = items.filter((o, j) => !ids[j] && here(o));
    if (olds.length === 1 && news.length === 1) take(i, olds[0]);
  });

  const taken = new Set(previous.map(o => o.id));
  items.forEach((item, i) => {
    if (ids[i]) return;
    ids[i] = newId(item, taken);
    taken.add(ids[i]);
  });

  const out = items.map((item, i) => ({ id: ids[i], ...item }));
  const memory = [
    ...out.map(({ id, kind, group, text }) => ({ id, kind, group, text })),
    ...[...free].map(o => ({ ...o, retired: true })),
  ];
  return { items: out, memory };
}
