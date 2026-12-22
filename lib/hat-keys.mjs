/**
 * hat-keys.mjs — a swappable key set for naming things aloud, read from a
 * Cursorless checkout instead of copied out of it.
 *
 * A key is { id, spoken, svg }:
 *   id      the internal name Cursorless uses (HAT_NON_DEFAULT_SHAPES in
 *           packages/lib-common/src/ide/types/hatStyles.types.ts)
 *   spoken  what you say for it (cursorless-talon/src/spoken_forms.json,
 *           hat_styles.csv -> hat_shape), e.g. "cross" for "crosshairs"
 *   svg     inline SVG markup from resources/images/hats/<id>.svg, recoloured
 *           to currentColor so it renders in the page's own colours
 *
 * Each of the three comes from its own file, so any one can be swapped, and a
 * different key set is any module that exports loadKeys(options) returning the
 * same shape. bullet-versions.mjs takes one with --keys=<module.mjs>.
 */

import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

export const DEFAULT_CURSORLESS_ROOT = join(homedir(), 'code', 'cursorless');

/** Ids in Cursorless's own order, from the TypeScript source. */
export function readShapeIds(root) {
  const f = join(root, 'packages', 'lib-common', 'src', 'ide', 'types', 'hatStyles.types.ts');
  if (!existsSync(f)) return [];
  const m = /HAT_NON_DEFAULT_SHAPES\s*=\s*\[([\s\S]*?)\]/.exec(readFileSync(f, 'utf8'));
  return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : [];
}

/** id -> spoken form, from the Talon side's spoken forms. Missing ones fall back to the id. */
export function readSpokenForms(root) {
  const f = join(root, 'cursorless-talon', 'src', 'spoken_forms.json');
  if (!existsSync(f)) return {};
  const shapes = JSON.parse(readFileSync(f, 'utf8'))?.['hat_styles.csv']?.hat_shape || {};
  const out = {};
  for (const [spoken, id] of Object.entries(shapes)) out[id] ??= spoken;
  return out;
}

/** Inline SVG markup for one shape id, or null. */
export function readShapeSvg(root, id) {
  const f = join(root, 'resources', 'images', 'hats', `${id}.svg`);
  if (!existsSync(f)) return null;
  return readFileSync(f, 'utf8')
    .replace(/<\?xml[^>]*>/, '')
    .replace(/(fill|stroke)="#[0-9a-fA-F]{3,8}"/g, '$1="currentColor"')
    .trim();
}

export function loadKeys({ root = process.env.CURSORLESS_ROOT || DEFAULT_CURSORLESS_ROOT } = {}) {
  const spoken = readSpokenForms(root);
  return readShapeIds(root)
    .map((id) => ({ id, spoken: spoken[id] || id, svg: readShapeSvg(root, id) }))
    .filter((k) => k.svg);
}
