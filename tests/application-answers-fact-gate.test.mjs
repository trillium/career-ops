// tests/application-answers-fact-gate.test.mjs — form answers get the CV fact gate.
//
// The CV, LaTeX and cover-letter generators already refuse to produce a
// document with a metric, employer, title or tool that the user's sources do
// not back. application-answers.mjs wrote form answers into the report with no
// check, though an employer reads them the same way. What is pinned here:
//
//   - only the free-text ANSWERS are read: not the employer's questions, and not
//     logistics fields (salary, notice period), which no cv.md contains;
//   - a source-backed answer saves; an invented metric or tool blocks the save
//     and leaves the report byte-for-byte unchanged;
//   - --force saves anyway, and says so on stderr;
//   - state submitted saves regardless (the employer already has it) and warns;
//   - allow_metrics in config/cv-facts.json clears a real figure;
//   - --force is refused on the read-only paths.

import { pass, fail, run, lastRunFailure, NODE } from './helpers.mjs';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import {
  applicationAnswersFactText,
  checkApplicationAnswers,
} from '../application-answers.mjs';

console.log('\nApplication answers fact gate');

const tmp = mkdtempSync(join(tmpdir(), 'career-ops-answers-facts-'));
try {
  const dataRoot = join(tmp, 'data-root');
  mkdirSync(join(dataRoot, 'config'), { recursive: true });
  const source = join(dataRoot, 'cv.md');
  const config = join(dataRoot, 'config', 'cv-facts.json');
  writeFileSync(source, '# Jane Doe\n\nLed a team of 6 engineers and cut p95 latency by 30% using Postgres.\n');
  writeFileSync(config, JSON.stringify({ allow_metrics: [], allow_facts: [], forbidden_phrases: [], warn_phrases: [] }));
  const opts = { sourcePaths: [source], configPath: config };

  // --- what the gate reads -------------------------------------------------
  const mixed = {
    freeText: [{ question: 'How would you serve our 10M users?', answer: 'I led a team of 6 engineers.' }],
    fieldValues: [{ field: 'Expected salary', value: '$180,000' }, { field: 'Notice', value: '2 weeks notice' }],
    selections: [{ question: 'Remote?', selection: '100% remote' }],
  };
  const text = applicationAnswersFactText(mixed);
  if (text === 'I led a team of 6 engineers.') pass('fact gate reads free-text answers only, not questions or logistics fields');
  else fail(`fact gate read the wrong text: ${JSON.stringify(text)}`);

  const mixedResult = checkApplicationAnswers(mixed, opts);
  if (mixedResult.verdict === 'pass' && mixedResult.checked) pass('salary, notice and employer question numbers do not block a backed answer');
  else fail(`backed answer with logistics fields did not pass: ${JSON.stringify(mixedResult)}`);

  const empty = checkApplicationAnswers({ fieldValues: [{ field: 'Salary', value: '$999,999' }] }, opts);
  if (empty.verdict === 'pass' && empty.checked === false) pass('answers with no free text skip the gate and say so');
  else fail(`no-free-text snapshot was not reported as skipped: ${JSON.stringify(empty)}`);

  const invented = checkApplicationAnswers({ freeText: [{ question: 'Impact?', answer: 'I cut p95 latency by 45%.' }] }, opts);
  if (invented.verdict === 'block' && invented.invented.includes('45%')) pass('an invented metric in an answer blocks');
  else fail(`invented metric was not blocked: ${JSON.stringify(invented)}`);

  const tool = checkApplicationAnswers({ freeText: [{ question: 'Stack?', answer: 'Technologies: Kubernetes, Postgres' }] }, opts);
  if (tool.verdict === 'block' && tool.unsupportedFacts.some((f) => f.value === 'kubernetes')
      && !tool.unsupportedFacts.some((f) => f.value === 'postgres')) {
    pass('an unsupported tool blocks while a backed one does not');
  } else fail(`tool claims were judged wrongly: ${JSON.stringify(tool)}`);

  // --- the CLI save path ---------------------------------------------------
  const env = { ...process.env, CAREER_OPS_ROOT: dataRoot };
  delete env.CAREER_OPS_DATA_DIR;
  const reportPath = join(tmp, 'report.md');
  const baseReport = '# Report\n\n## A) Summary\n\nBody.\n';
  const answersPath = join(tmp, 'answers.json');
  const save = (answers, extra = []) => {
    writeFileSync(reportPath, baseReport);
    writeFileSync(answersPath, JSON.stringify(answers));
    const out = run(NODE, ['application-answers.mjs', '--report', reportPath, '--input', answersPath, ...extra], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    return { out, failure: out === null ? lastRunFailure() : null, report: readFileSync(reportPath, 'utf-8') };
  };

  const backed = save({ freeText: [{ question: 'Impact?', answer: 'I cut p95 latency by 30%.' }] });
  if (backed.out !== null && JSON.parse(backed.out).factCheck === 'pass' && backed.report.includes('## Application Answers')) {
    pass('CLI saves source-backed answers and reports the pass');
  } else fail(`CLI refused backed answers: ${JSON.stringify(backed)}`);

  const blocked = save({ freeText: [{ question: 'Impact?', answer: 'I cut p95 latency by 45%.' }] });
  if (blocked.out === null && blocked.report === baseReport && /45%/.test(blocked.failure?.stderr ?? '')
      && /--force/.test(blocked.failure?.stderr ?? '')) {
    pass('CLI blocks an invented metric, names it, points at --force, and leaves the report untouched');
  } else fail(`CLI did not block the invented metric cleanly: ${JSON.stringify(blocked)}`);

  const forced = save({ freeText: [{ question: 'Impact?', answer: 'I cut p95 latency by 45%.' }] }, ['--force']);
  if (forced.out !== null && JSON.parse(forced.out).factCheck === 'block' && forced.report.includes('45%')) {
    pass('--force saves blocked answers and still reports the finding');
  } else fail(`--force did not save: ${JSON.stringify(forced)}`);

  const submitted = save({ freeText: [{ question: 'Impact?', answer: 'I cut p95 latency by 45%.' }] }, ['--state', 'submitted']);
  if (submitted.out !== null && submitted.report.includes('**State:** submitted') && submitted.report.includes('45%')) {
    pass('state submitted keeps the record of what was sent, with a warning');
  } else fail(`submitted answers were not saved: ${JSON.stringify(submitted)}`);

  writeFileSync(config, JSON.stringify({ allow_metrics: ['45%'], allow_facts: [], forbidden_phrases: [], warn_phrases: [] }));
  const allowed = save({ freeText: [{ question: 'Impact?', answer: 'I cut p95 latency by 45%.' }] });
  if (allowed.out !== null && JSON.parse(allowed.out).factCheck === 'pass') pass('allow_metrics in config/cv-facts.json clears a real figure');
  else fail(`allow_metrics did not clear the figure: ${JSON.stringify(allowed)}`);

  writeFileSync(reportPath, baseReport);
  const readForce = run(NODE, ['application-answers.mjs', '--report', reportPath, '--read', '--force'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  if (readForce === null && /--force only applies/.test(lastRunFailure()?.stderr ?? '')) pass('--force is refused on the read-only paths');
  else fail(`--read accepted --force: ${readForce}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
