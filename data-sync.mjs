#!/usr/bin/env node
// Pull/push the user-layer data repo (see docs/DATA_SYNC.md).
// Usage: node data-sync.mjs pull|push [--message "text"]
// The data root is resolved like the rest of career-ops: CAREER_OPS_ROOT or
// CAREER_OPS_DATA_DIR, then the .career-ops-data marker, else the repo root.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostname } from 'node:os';
import { isMainModule } from './lib/is-main-module.mjs';

if (isMainModule(import.meta.url) && process.argv.slice(2).some((a) => a === '--help' || a === '-h')) {
  console.log('Usage: node data-sync.mjs <pull|push>\n\n  --help  Show this help');
  process.exit(0);
}

const repoRoot = dirname(fileURLToPath(import.meta.url));

export function resolveDataRoot(env = process.env, root = repoRoot) {
  const fromEnv = env.CAREER_OPS_ROOT || env.CAREER_OPS_DATA_DIR;
  if (fromEnv) return resolve(root, fromEnv);
  const marker = resolve(root, '.career-ops-data');
  if (existsSync(marker)) return resolve(root, readFileSync(marker, 'utf8').trim());
  return root;
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

export function sync(mode, cwd, message) {
  if (!existsSync(resolve(cwd, '.git'))) throw new Error(`${cwd} is not a git checkout; clone the data repo there first`);
  if (cwd === repoRoot) throw new Error('data root is the code repo; refusing to sync it (set CAREER_OPS_ROOT or .career-ops-data)');
  if (mode === 'pull') {
    git(cwd, 'pull', '--rebase', '--autostash');
    return 'pulled';
  }
  if (mode === 'push') {
    git(cwd, 'add', '-A');
    if (git(cwd, 'status', '--porcelain').trim()) {
      git(cwd, 'commit', '-m', message || `chore(data): sync from ${hostname()}`);
    }
    git(cwd, 'pull', '--rebase', '--autostash');
    git(cwd, 'push');
    return 'pushed';
  }
  throw new Error('usage: node data-sync.mjs pull|push [--message "text"]');
}

if (isMainModule(import.meta.url)) {
  const [mode] = process.argv.slice(2);
  const mi = process.argv.indexOf('--message');
  try {
    console.log(sync(mode, resolveDataRoot(), mi > 0 ? process.argv[mi + 1] : undefined));
  } catch (e) {
    console.error(`data-sync: ${e.message}`);
    process.exit(1);
  }
}
