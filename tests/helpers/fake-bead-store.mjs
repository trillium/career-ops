// tests/helpers/fake-bead-store.mjs — bead stores held in memory, and a made-up résumé bound to them.
//
// The résumé tools reach every bead store through a wrapper command
// (`resume_bullets list --json`, `resume_bullets update <id> -d <text>` ...).
// A suite that runs them for real would read and write a person's own beads on
// a shared database. resume-beads.mjs lets a suite swap the runner instead:
//
//   const stores = fakeStores({ resume_bullets: [...] });
//   useStoreRunner(stores.run);
//
// The fake answers the commands these tools send and records every call, so a
// test can also assert what was never sent (a label, for one).
//
// Everyone and everything in the fixture is invented.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashOf } from '../../resume-beads.mjs';

export const STORES = ['resume_bullets', 'projects', 'employment', 'education', 'career'];

export function fakeStores(initial = {}) {
  // The résumé stores, plus any other a suite names (`resumes`, for a résumé bead's manifest).
  const names = [...new Set([...STORES, ...Object.keys(initial)])];
  const data = Object.fromEntries(names.map((s) => [s, (initial[s] || []).map((b) => ({ labels: [], ...b }))]));
  const calls = [];
  const find = (store, id) => {
    const bead = data[store].find((b) => b.id === id);
    if (!bead) throw new Error(`${store}: no bead ${id}`);
    return bead;
  };
  function run(store, args) {
    if (!data[store]) throw new Error(`no wrapper at ${store}`);
    calls.push([store, ...args]);
    const [cmd, ...rest] = args;
    if (cmd === 'list') return JSON.stringify(data[store]);
    if (cmd === 'show') return JSON.stringify([find(store, rest[0])]);
    if (cmd === 'update') {
      const bead = find(store, rest[0]);
      for (let i = 1; i < rest.length; i += 2) {
        if (rest[i] === '-d' || rest[i] === '--description') bead.description = rest[i + 1];
        else throw new Error(`fake store: update ${rest[i]} is not modelled`);
      }
      return '';
    }
    if (cmd === 'label') {
      const [verb, id, label] = rest;
      const bead = find(store, id);
      if (verb === 'add') bead.labels = [...new Set([...bead.labels, label])];
      else if (verb === 'remove') bead.labels = bead.labels.filter((l) => l !== label);
      else throw new Error(`fake store: label ${verb} is not modelled`);
      return '';
    }
    throw new Error(`fake store: ${cmd} is not modelled`);
  }
  return {
    run,
    calls,
    bead: (id) => names.flatMap((s) => data[s]).find((b) => b.id === id),
    /** A change made by someone else: straight into the store, past the code under test. */
    rewrite(id, description) { names.flatMap((s) => data[s]).find((b) => b.id === id).description = description; },
    writes: () => calls.filter(([, cmd]) => cmd !== 'list' && cmd !== 'show'),
  };
}

const BULLETS = [
  'Built a contract test suite for the billing API that caught 14 schema regressions before release.',
  'Led a four-person team shipping the offline sync feature used by 2,000 field technicians.',
  'Moved 220 Jest suites to Vitest and cut the CI test stage from 18 minutes to 6.',
  'Replaced a nightly cron pipeline with event-driven jobs, removing a class of duplicate-invoice bugs.',
  'Wrote property-based tests for the scheduling engine, finding three race conditions on real Postgres.',
  'Rebuilt the onboarding flow with the design team, raising week-one activation from 41% to 58%.',
];
const JOBS = ['Northwind Tools', 'Fabrikam Labs', 'Contoso Health', 'Tailspin Apps', 'Adventure Works', 'Wingtip Data'];

/**
 * A payload file, its bead bindings and the stores behind them, in a fresh
 * temp folder. Every bullet is bound to a résumé-bullet bead holding the same
 * text; `rb-0-0` starts CONFIRMED. `jobs` × `perJob` sets the length: 2 × 3
 * fits one sheet, 6 × 6 needs two.
 *
 * `framed` adds the beads a résumé bead brings with it: a frame bead per job
 * (`job-<i>`, CONFIRMED) that states its title, company and place, a header
 * bead, a summary bead that is a `careerSummary:` block, and the résumé bead
 * `resume-1`, whose manifest lists the jobs in the reverse of the payload
 * file's order. Each frame states a title of its own, so a test can tell the
 * bead's text from the file's.
 */
export function fixtureResume({ jobs = 2, perJob = 3, framed = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bullet-live-'));
  const beads = [];
  const bindings = {};
  const experience = JOBS.slice(0, jobs).map((company, i) => ({
    company,
    role: 'Senior Engineer',
    location: 'Remote',
    period: `${2012 + i * 2} to ${2014 + i * 2}`,
    bullets: Array.from({ length: perJob }, (_, j) => {
      // Reworded per job so that no two beads carry the same sentence.
      const text = BULLETS[(i + j) % BULLETS.length].replace(/\.$/, ` at ${company}.`);
      const id = `rb-${i}-${j}`;
      beads.push({ id, title: `${company} bullet ${j + 1}`, description: text, labels: i === 0 && j === 0 ? ['resume-bullet', `confirmed:${hashOf(text)}`] : ['resume-bullet'] });
      bindings[`experience[${i}].bullets[${j}]`] = { bead: id, source: 'fixture' };
      return text;
    }),
  }));
  const payload = {
    lang: 'en',
    page_format: 'letter',
    candidate: { name: 'Alex Example', title: 'Software Engineer', email: 'alex@example.com', location: 'Springfield' },
    summary: 'Engineer with ten years of building and testing web platforms, from schema design to release automation.',
    experience,
    education: [{ title: 'B.S. Computer Science', org: 'State University', year: '2010' }],
    skills: [{ category: 'Tools', items: ['Vitest', 'Playwright', 'Postgres'] }],
  };
  const stores = { resume_bullets: beads };
  if (framed) {
    stores.employment = experience.map((e, i) => {
      const description = `workExperience:\n  - position: Staff Engineer ${i}\n    company: ${e.company}\n    location: Remote\n`;
      bindings[`experience[${i}]#frame`] = { bead: `job-${i}`, source: 'fixture' };
      return { id: `job-${i}`, title: `${e.company} frame`, description, labels: [`confirmed:${hashOf(description)}`] };
    });
    bindings.candidate = { bead: 'header-1', source: 'fixture' };
    bindings.summary = { bead: 'summary-1', source: 'fixture' };
    stores.career = [
      { id: 'header-1', title: 'Header', description: 'header:\n  name: Alex Example\n  title:\n    - Software Engineer\n    - Test Lead\n  contacts:\n    - kind: email\n      label: alex@example.com\n    - kind: location\n      label: Springfield\n    - kind: github\n      label: github.com/alex-example\n      url: https://github.com/alex-example\n' },
      { id: 'summary-1', title: 'Summary', description: `careerSummary:\n  - title: Experience\n    text: ${payload.summary}\n  - title: Focus\n    text: Test tooling\n` },
    ];
    stores.resumes = [{
      id: 'resume-1',
      title: 'Example résumé',
      description: JSON.stringify({ sections: { careerSummary: [{ bead: 'summary-1' }], workExperience: experience.map((_, i) => ({ bead: `job-${i}` })).reverse() } }),
    }];
  }
  const payloadPath = join(dir, 'payload-example.json');
  writeFileSync(payloadPath, `${JSON.stringify(payload, null, 2)}\n`);
  writeFileSync(join(dir, 'payload-example.beads.json'), `${JSON.stringify({ version: 1, bindings }, null, 2)}\n`);
  return { dir, payloadPath, payload, stores: fakeStores(stores) };
}
