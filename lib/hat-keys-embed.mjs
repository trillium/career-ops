/**
 * hat-keys-embed.mjs — the default key set, taken from @cursorless/lib-embed
 * (the Cursorless fork's package for running Cursorless outside an editor).
 *
 * Same key shape as hat-keys.mjs, { id, spoken, svg }, but nothing is parsed
 * here: lib-embed's hatShapes() returns Cursorless's own shape ids
 * (HAT_NON_DEFAULT_SHAPES), their default spoken forms (hatShapeReferences)
 * and their SVGs (resources/images/hats via command-visualizer).
 *
 * `embed` is the folder holding lib-embed's built `index.js`
 * (`pnpm -F @cursorless/lib-embed build` writes it to packages/lib-embed/dist).
 */

import { existsSync } from 'fs';
import { homedir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

export function defaultEmbedDir() {
  if (process.env.CURSORLESS_EMBED) return resolve(process.env.CURSORLESS_EMBED);
  const root = process.env.CURSORLESS_ROOT || join(homedir(), 'code', 'cursorless');
  return join(root, 'packages', 'lib-embed', 'dist');
}

export function hasEmbed(embed = defaultEmbedDir()) {
  return existsSync(join(embed, 'index.js'));
}

export async function loadKeys({ embed = defaultEmbedDir() } = {}) {
  const m = await import(pathToFileURL(join(resolve(embed), 'index.js')).href);
  return m.hatShapes().map(({ id, spoken, svg }) => ({ id, spoken, svg }));
}
