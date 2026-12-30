import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { defaultEmbedDir, hasEmbed, installedEmbedDir, loadKeys } from '../lib/hat-keys-embed.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('lib-embed is pinned to a release tag', () => {
  assert.match(pkg.optionalDependencies['@cursorless/lib-embed'], /^github:trillium\/cursorless#lib-embed-v\d+\.\d+\.\d+$/);
});

test('an explicit build wins over the installed release', () => {
  assert.equal(defaultEmbedDir({ CURSORLESS_EMBED: '/x/dist', CURSORLESS_ROOT: '/y' }), resolve('/x/dist'));
  assert.equal(defaultEmbedDir({ CURSORLESS_ROOT: '/y' }), join('/y', 'packages', 'lib-embed', 'dist'));
});

test('the installed release is the default and gives card shapes', { skip: !installedEmbedDir() && 'lib-embed not installed' }, async () => {
  const embed = defaultEmbedDir({});
  assert.equal(embed, installedEmbedDir());
  assert.ok(hasEmbed(embed));
  const keys = await loadKeys({ embed });
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(k.id && k.spoken && k.svg.includes('<svg'));
});
