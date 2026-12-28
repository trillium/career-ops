// tests/resume-show.test.mjs — line listing, stable ids and PDF placement. Invented data only.
import { pass, fail } from './helpers.mjs';
import { parseBold, listItems, assignIds } from '../lib/resume-data.mjs';
import { readWords, locate } from '../lib/resume-layout.mjs';

console.log('\nresume-show — lines, ids, layout');
const check = (ok, name) => (ok ? pass(name) : fail(name));

const payload = {
  summary: 'Builds **small tools** for one-person shops.',
  experience: [{ company: 'Example Co', role: 'Engineer', dates: '2020', bullets: [
    'Cut the nightly export from hours to **minutes**.',
    'Wrote the onboarding guide for new volunteers.',
  ] }],
  awards: [{ title: 'Example Prize', bullets: ['never printed'] }],
  skills: [{ category: 'Languages', items: ['Go', 'Python'] }],
};

const bolded = parseBold('a **b c** d');
check(bolded.text === 'a b c d' && bolded.bold[0] === 'b c', 'parseBold splits text and phrases');

const { items, notRendered } = listItems(payload);
check(items.filter(i => i.kind === 'bullet').length === 2, 'lists bullets');
check(notRendered.includes('awards[0].bullets'), 'reports fields the builder never prints');

const first = assignIds(items);
const idOf = (result, start) => result.items.find(i => i.text.startsWith(start)).id;
const again = change => {
  const p = structuredClone(payload);
  change(p.experience[0].bullets);
  return assignIds(listItems(p).items, first.memory);
};

const moved = again(b => b.reverse());
check(idOf(moved, 'Cut') === idOf(first, 'Cut') && idOf(moved, 'Wrote') === idOf(first, 'Wrote'), 'ids survive reordering');
const edited = again(b => { b[0] = 'Cut the nightly export from three hours to ten minutes.'; });
check(idOf(edited, 'Cut') === idOf(first, 'Cut'), 'ids survive an edit');
const rewritten = again(b => { b[0] = 'Replaced a brittle cron job.'; });
check(idOf(rewritten, 'Replaced') === idOf(first, 'Cut'), 'ids survive a full rewrite in place');
const dropped = again(b => b.splice(1, 1));
check(idOf(assignIds(items, dropped.memory), 'Wrote') === idOf(first, 'Wrote'), 'a restored line gets its old id back');
check(new Set(first.items.map(i => i.id)).size === first.items.length, 'ids are unique');

const line = (y, text) => `<line>${text.split(' ').map(w => `<word xMin="0" yMin="${y}">${w}</word>`).join('')}</line>`;
const xml = `<page width="600" height="900">${line(50, 'Builds small tools for one-')}${line(62, 'person shops.')}`
  + `${line(500, 'Wrote the onboarding guide for new volunteers.')}</page>`;
const placed = locate(items, readWords(xml));
const summary = placed.find(i => i.kind === 'summary').layout;
check(summary?.lines === 2 && summary.shortTail && summary.where === 'top', 'places a wrapped, hyphenated line');
check(placed.find(i => i.text.startsWith('Cut')).layout === null, 'says when a line is not on the page');

const arrow = listItems({ summary: 'Cut memory from 33 MB \u2192 1 MB.' }).items;
const printed = readWords(`<page width="600" height="900">${line(50, 'Cut memory from 33 MB to 1 MB.')}</page>`);
check(locate(arrow, printed)[0].layout !== null, 'matches an arrow the PDF prints as a word');
