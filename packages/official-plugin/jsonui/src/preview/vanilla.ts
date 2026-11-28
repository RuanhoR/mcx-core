import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { PreviewTextureRoot } from './collect.js';

const BASE =
  'https://gh-proxy.com/https://raw.githubusercontent.com/mojang/bedrock-samples/main/resource_pack/textures/ui/';
/** Vanilla UI textures we need for the preview book/form chrome. */
const TEXTURES = [
  'book_back.png',
  'book_spine.png',
  'book_pageedge_left.png',
  'book_pagecrease_right.png',
  'book_cover.png',
  'white.png',
  'Black.png',
  'dialog_background_opaque.png',
  'dialog_background_hollow_4.png',
];

/** Known vanilla 9-slice insets (from bedrock-samples texture .json). */
const NINESLICE: Record<string, number> = {
  'book_back': 14,
  'book_cover': 14,
  'book_spine': 4,
  'dialog_background_opaque': 8,
  'dialog_background_hollow_4': 8,
};

export function vanillaNineslice(texturePath: string): number | undefined {
  const name = texturePath.replace(/\\/g, '/').replace(/^textures\/ui\//, '').replace(/\.png$/i, '');
  return NINESLICE[name];
}

function cacheDir(): string {
  // resolveTextureFile joins the root with the full `textures/ui/<name>` path,
  // so mirror the vanilla resource-pack layout under the cache root.
  const dir = path.join(os.tmpdir(), 'mcx-jsonui-vanilla-textures');
  fs.mkdirSync(path.join(dir, 'textures', 'ui'), { recursive: true });
  return dir;
}

/**
 * Download vanilla UI textures (cached) so the preview can render book/form
 * chrome that lives in the vanilla resource pack, not in the addon itself.
 */
export async function fetchVanillaTextures(
  log: (message: string) => void = () => undefined,
): Promise<PreviewTextureRoot | undefined> {
  const dir = cacheDir();
  const uiDir = path.join(dir, 'textures', 'ui');
  let downloaded = 0;
  for (const name of TEXTURES) {
    const dest = path.join(uiDir, name);
    if (fs.existsSync(dest)) continue;
    try {
      const response = await fetch(BASE + name, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) continue;
      const buffer = Buffer.from(await response.arrayBuffer());
      fs.writeFileSync(dest, buffer);
      downloaded += 1;
    } catch {
      /* offline or blocked — fall back to addon-only textures */
    }
  }
  if (downloaded > 0) log(`vanilla textures: ${downloaded} downloaded`);
  const available = TEXTURES.some((name) => fs.existsSync(path.join(uiDir, name)));
  return available ? { dir, name: 'vanilla' } : undefined;
}
