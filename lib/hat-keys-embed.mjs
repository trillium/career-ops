/**
 * hat-keys-embed.mjs — the default key set, taken from @cursorless/lib-embed
 * (the Cursorless fork's package for running Cursorless outside an editor).
 *
 * Same key shape as hat-keys.mjs, { id, spoken, svg }, but nothing is parsed
 * here: lib-embed's hatShapes() returns Cursorless's own shape ids
 * (HAT_NON_DEFAULT_SHAPES), their default spoken forms (hatShapeReferences)
 * and their SVGs (resources/images/hats via command-visualizer).
 *
 * `embed` is the folder holding lib-embed's built `index.js`. By default that is
 * the release pinned in package.json (`@cursorless/lib-embed`, a git tag on the
 * Cursorless fork that carries built files). To work on lib-embed itself, point
 * $CURSORLESS_EMBED at a dist folder or $CURSORLESS_ROOT at a checkout
 * (`pnpm -F @cursorless/lib-embed build` writes packages/lib-embed/dist there).
 */

import { existsSync } from 'fs';
import { createRequire } from 'module';
import { homedir } from 'os';
import { dirname, join, resolve } from 'path';
import { pathToFileURL } from 'url';

/** dist folder of the installed release, or null when it isn't installed. */
export function installedEmbedDir() {
  try {
    return join(dirname(createRequire(import.meta.url).resolve('@cursorless/lib-embed/package.json')), 'dist');
  } catch {
    return null;
  }
}

export function defaultEmbedDir(env = process.env) {
  if (env.CURSORLESS_EMBED) return resolve(env.CURSORLESS_EMBED);
  if (env.CURSORLESS_ROOT) return join(env.CURSORLESS_ROOT, 'packages', 'lib-embed', 'dist');
  return installedEmbedDir() || join(homedir(), 'code', 'cursorless', 'packages', 'lib-embed', 'dist');
}

export function hasEmbed(embed = defaultEmbedDir()) {
  return existsSync(join(embed, 'index.js'));
}

export async function loadKeys({ embed = defaultEmbedDir() } = {}) {
  const m = await import(pathToFileURL(join(resolve(embed), 'index.js')).href);
  return m.hatShapes().map(({ id, spoken, svg }) => ({ id, spoken, svg }));
}
