// tests/resume-text.test.mjs — résumé text by ID. Invented data only.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pass, fail } from './helpers.mjs';

console.log('\nresume-text — résumé text by ID');
const check = (ok, name) => (ok ? pass(name) : fail(name));
const script = fileURLToPath(new URL('../resume-text.mjs', import.meta.url));

// The stand-in for pdftotext is a shebang script, which Windows cannot execute.
if (process.platform !== 'win32') {
  const root = mkdtempSync(join(tmpdir(), 'resume-text-'));
  try {
    const tool = join(root, 'fake-pdftotext');
    writeFileSync(tool, '#!/usr/bin/env node\nprocess.stdout.write(require("fs").readFileSync(process.argv[4]));\n');
    chmodSync(tool, 0o755);
    mkdirSync(join(root, 'output'));
    const pdf = join(root, 'output', 'cv-example.pdf');
    writeFileSync(pdf, 'Example Person\nBuilt a small tool.\n');
    const env = { ...process.env, CAREER_OPS_ROOT: root, PDFTOTEXT: tool };
    const run = (...args) => execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8', stdio: 'pipe' }).trim();

    const id = run('add', pdf);
    check(/^r-[0-9a-f]{12}$/.test(id), 'add prints an ID');
    check(run(id) === 'Example Person\nBuilt a small tool.', 'the ID returns the text');

    writeFileSync(pdf, 'Example Person\nBuilt a bigger tool.\n');
    check(run(id).endsWith('small tool.'), 'the ID keeps the old text after a rebuild');
    check(run('add', pdf) !== id, 'a rebuilt PDF gets a new ID');

    let code = 0;
    try { run('r-000000000000'); } catch (err) { code = err.status; }
    check(code === 3, 'an unknown ID fails');
  } finally { rmSync(root, { recursive: true, force: true }); }
}
