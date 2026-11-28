import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectScreens, createTextureSizeResolver, resolveTextureFile } from './collect.js';
import { simulatedForm } from './form.js';
import type { PreviewCollection, PreviewScreen, PreviewTextureRoot } from './collect.js';
import { fetchVanillaTextures } from './vanilla.js';
import { codepointsOf } from './font/metrics.js';
import { glyphsForCodepoints, loadGlyphFont } from './fonts.js';
import type { GlyphMap } from './fonts.js';
import { layoutDocument } from './layout.js';
import { renderPng } from './png.js';
import { renderSvg } from './svg.js';

export interface PreviewServerOptions {
  /** project directory (or a single `.mcx` file) to preview */
  root: string;
  port?: number;
  host?: string;
  /** watch the project and push reload events (default true) */
  watch?: boolean;
  /** logical canvas size (default 960x540) */
  width?: number;
  height?: number;
  /** only preview this file */
  only?: string;
  /** background image behind the UI (game screenshot); URL or project-relative path */
  background?: string;
  log?: (message: string) => void;
}

export interface PreviewServerHandle {
  url: string;
  port: number;
  host: string;
  collection(): PreviewCollection;
  refresh(): PreviewCollection;
  close(): Promise<void>;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

function candidateFrontendDir(): string | undefined {
  const candidates = [
    './frontend',
    '../dist/frontend',
    '../../dist/frontend',
    './preview/frontend',
    '../preview/frontend',
  ];
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate, import.meta.url);
      const dir = fileURLToPath(url);
      if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
    } catch {
      /* try the next candidate */
    }
  }
  return undefined;
}

const ASSET_MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function sendText(
  res: http.ServerResponse,
  status: number,
  text: string,
  type = 'text/plain; charset=utf-8',
): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(text);
}

function screenshotName(screen: PreviewScreen, format: string): string {
  const base = path.basename(screen.name).replace(/[^\w.-]+/g, '_');
  return `${base || 'jsonui'}.${format}`;
}

export async function startPreviewServer(
  options: PreviewServerOptions,
): Promise<PreviewServerHandle> {
  const root = path.resolve(options.root);
  const width = options.width && options.width > 0 ? options.width : 960;
  const height = options.height && options.height > 0 ? options.height : 540;
  const log = options.log ?? (() => undefined);
  const vanillaRoot = await fetchVanillaTextures(log);
  const collectOptions = {
    ...(options.only ? { only: options.only } : {}),
    ...(vanillaRoot ? { textureRoots: [vanillaRoot] } : {}),
  };

  let collection = collectScreens(root, collectOptions);
  const frontendDir = candidateFrontendDir();

  // Unifont bitmaps for game-accurate text; `undefined` keeps system fonts.
  const glyphFont = await loadGlyphFont();
  const screenGlyphs = (screen: PreviewScreen): GlyphMap | undefined => {
    if (!glyphFont) return undefined;
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      if (!node || typeof node !== 'object') return;
      for (const [, value] of Object.entries(node)) {
        if (typeof value === 'string') texts.push(value);
        else if (value && typeof value === 'object') walk(value);
      }
    };
    walk(screen.document);
    return glyphsForCodepoints(glyphFont, codepointsOf(texts));
  };

  const textureSizesFor = (screen: PreviewScreen): Record<string, [number, number]> => {
    const sizes = createTextureSizeResolver(collection.textureRoots);
    const paths = new Set<string>();
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      if (!node || typeof node !== 'object') return;
      for (const [key, value] of Object.entries(node)) {
        if (key === 'texture' && typeof value === 'string') paths.add(value);
        else if (value && typeof value === 'object') walk(value);
      }
    };
    walk(screen.document);
    const out: Record<string, [number, number]> = {};
    for (const texturePath of paths) {
      const size = sizes(texturePath);
      if (size) out[texturePath] = size;
    }
    return out;
  };

  const watchersEnabled = options.watch !== false;
  const sseClients = new Set<http.ServerResponse>();

  const broadcast = (): void => {
    const payload = JSON.stringify({
      screens: collection.screens.length,
      problems: collection.problems.length,
    });
    for (const client of sseClients) {
      client.write(`event: reload\ndata: ${payload}\n\n`);
    }
  };

  const refresh = (): PreviewCollection => {
    collection = collectScreens(root, collectOptions);
    return collection;
  };

  let timer: NodeJS.Timeout | undefined;
  let watcher: fs.FSWatcher | undefined;
  if (watchersEnabled) {
    try {
      watcher = fs.watch(root, { recursive: true }, (_event, filename) => {
        const name = typeof filename === 'string' ? filename : '';
        if (name && !/\.(mcx|json)$/i.test(name)) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          refresh();
          log('reload');
          broadcast();
        }, 120);
      });
      watcher.on('error', () => {
        watcher?.close();
        watcher = undefined;
        log('watch disabled');
      });
    } catch {
      watcher = undefined;
    }
  }

  const findScreen = (id: string | null): PreviewScreen | undefined =>
    id ? collection.screens.find(screen => screen.id === id) : collection.screens[0];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const route = url.pathname;

    if (route === '/api/screens') {
      sendJson(res, 200, {
        root: collection.root,
        canvas: { width, height },
        screens: collection.screens.map(screen => ({
          id: screen.id,
          relative: screen.relative,
          name: screen.name,
          namespace: screen.namespace,
          rootId: screen.rootId,
          type: screen.type,
          availability: screen.availability,
          target: screen.target ?? null,
          warnings: screen.warnings.length,
        })),
        tree: collection.tree,
        problems: collection.problems,
        warnings: collection.screens.flatMap(screen => screen.warnings),
        textures: collection.textureRoots.map(item => item.name),
        watching: Boolean(watcher),
      });
      return;
    }

    if (route === '/api/screen') {
      const screen = findScreen(url.searchParams.get('id'));
      if (!screen) {
        sendJson(res, 404, { error: 'no jsonui screens found' });
        return;
      }
      sendJson(res, 200, {
        id: screen.id,
        relative: screen.relative,
        name: screen.name,
        namespace: screen.namespace,
        rootId: screen.rootId,
        type: screen.type,
        availability: screen.availability,
        target: screen.target ?? null,
        document: screen.document,
        warnings: screen.warnings,
        glyphs: Object.fromEntries(screenGlyphs(screen) ?? []),
        textureSizes: textureSizesFor(screen),
        form: simulatedForm(screen, url.searchParams, collection.lang),
      });
      return;
    }

    if (route === '/api/screenshot') {
      const screen = findScreen(url.searchParams.get('id'));
      if (!screen) {
        sendJson(res, 404, { error: 'no jsonui screens found' });
        return;
      }
      const format = (url.searchParams.get('format') ?? 'png').toLowerCase();
      const scale = Number.parseFloat(url.searchParams.get('scale') ?? '1');
      const canvasWidth = Number.parseInt(
        url.searchParams.get('w') ?? String(width),
        10,
      );
      const canvasHeight = Number.parseInt(
        url.searchParams.get('h') ?? String(height),
        10,
      );
      const bgRaw = (url.searchParams.get('bg') ?? 'dark').toLowerCase();
      const background: 'checker' | 'dark' | 'transparent' =
        bgRaw === 'checker' || bgRaw === 'transparent'
          ? (bgRaw as 'checker' | 'transparent')
          : 'dark';
      const layoutWidth = canvasWidth > 0 ? canvasWidth : width;
      const layoutHeight = canvasHeight > 0 ? canvasHeight : height;
      const density =
        Number.isFinite(scale) && scale > 0 ? Math.min(Math.max(scale, 0.25), 8) : 1;
      const showTags = url.searchParams.get('tags') === '1';
      const result = layoutDocument(screen.document, screen.rootId, {
        width: layoutWidth,
        height: layoutHeight,
        textureSizes: createTextureSizeResolver(collection.textureRoots),
        form: simulatedForm(screen, url.searchParams, collection.lang),
        frameRoot: url.searchParams.get('frame') !== '0',
        showTags,
        lang: collection.lang,
      });
      const download = url.searchParams.get('download') === '1';
      const disposition = download
        ? `attachment; filename="${screenshotName(screen, format === 'svg' ? 'svg' : 'png')}"`
        : 'inline';

      if (format === 'svg') {
        const svg = renderSvg({
          result,
          background,
          scale: density,
          glyphs: screenGlyphs(screen),
          showTags,
          textureUri: texturePath => {
            const file = resolveTextureFile(collection.textureRoots, texturePath);
            if (!file) return undefined;
            try {
              const ext = path.extname(file).toLowerCase();
              const mime = MIME[ext] ?? 'image/png';
              return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
            } catch {
              return undefined;
            }
          },
        });
        res.writeHead(200, {
          'content-type': 'image/svg+xml; charset=utf-8',
          'cache-control': 'no-store',
          'content-disposition': disposition,
        });
        res.end(svg);
        return;
      }

      // PNG is rasterised in-process: no browser, no native image library.
      const bgImageParam = url.searchParams.get('bgImage');
      const uiPng = renderPng({
        result,
        background: bgImageParam ? 'transparent' : background,
        scale: density,
        glyphs: screenGlyphs(screen),
      });
      let png = uiPng;
      if (bgImageParam) {
        try {
          const bgFile = path.isAbsolute(bgImageParam)
            ? bgImageParam
            : path.join(root, bgImageParam);
          const bgBytes = fs.readFileSync(bgFile);
          // composite UI over the game screenshot, scaled to the canvas
          const sharpModule = (await import('sharp')).default;
          const composed = await sharpModule(bgBytes)
            .resize(result.width, result.height, { fit: 'cover' })
            .composite([{ input: uiPng, top: 0, left: 0 }])
            .png()
            .toBuffer();
          png = composed;
        } catch {
          // fall back to plain UI render if the background can't be read
        }
      }
      res.writeHead(200, {
        'content-type': 'image/png',
        'cache-control': 'no-store',
        'content-disposition': disposition,
      });
      res.end(png);
      return;
    }

    if (route === '/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write('event: ready\ndata: {}\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (route === '/background' && options.background) {
      const bg = options.background;
      const file = path.isAbsolute(bg) ? bg : path.join(root, bg);
      try {
        const buffer = fs.readFileSync(file);
        res.writeHead(200, {
          'content-type': MIME[path.extname(file).toLowerCase()] ?? 'image/png',
          'cache-control': 'no-store',
        });
        res.end(buffer);
      } catch {
        sendText(res, 404, 'background image not found');
      }
      return;
    }

    if (route.startsWith('/texture/')) {
      const requested = decodeURIComponent(route.slice('/texture/'.length));
      const file = resolveTextureFile(collection.textureRoots, requested);
      if (!file) {
        sendText(res, 404, 'texture not found');
        return;
      }
      try {
        const buffer = fs.readFileSync(file);
        res.writeHead(200, {
          'content-type': MIME[path.extname(file).toLowerCase()] ?? 'image/png',
          'cache-control': 'no-cache',
        });
        res.end(buffer);
      } catch {
        sendText(res, 500, 'cannot read texture');
      }
      return;
    }

    if (route.startsWith('/assets/')) {
      if (!frontendDir) {
        sendText(res, 404, 'preview frontend is missing — run `pnpm build` in @mbler/mcx-plugin-jsonui');
        return;
      }
      const requested = path.normalize(decodeURIComponent(route.slice('/assets/'.length)));
      const file = path.join(frontendDir, 'assets', requested);
      if (!file.startsWith(path.join(frontendDir, 'assets') + path.sep)) {
        sendText(res, 403, 'forbidden');
        return;
      }
      try {
        const buffer = fs.readFileSync(file);
        res.writeHead(200, {
          'content-type': ASSET_MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        });
        res.end(buffer);
      } catch {
        sendText(res, 404, 'asset not found');
      }
      return;
    }

    if (route === '/' || route === '/index.html') {
      if (!frontendDir) {
        sendText(
          res,
          503,
          'JSON UI Preview frontend is missing — run `pnpm build` in @mbler/mcx-plugin-jsonui',
          'text/html; charset=utf-8',
        );
        return;
      }
      try {
        let html = fs.readFileSync(path.join(frontendDir, 'index.html'), 'utf8');
        const boot = JSON.stringify({
          width,
          height,
          root: collection.root,
          background: options.background ?? null,
        }).replace(/</g, '\\u003c');
        html = html.replace('</head>', `<script>window.__JSONUI_PREVIEW__ = ${boot};</script></head>`);
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(html);
      } catch {
        sendText(res, 500, 'cannot read preview frontend');
      }
      return;
    }

    sendText(res, 404, 'not found');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort =
    address && typeof address === 'object' && address.port
      ? address.port
      : options.port ?? 0;
  const host = options.host ?? '127.0.0.1';

  return {
    url: `http://${host}:${actualPort}/`,
    port: actualPort,
    host,
    collection: () => collection,
    refresh,
    async close() {
      if (timer) clearTimeout(timer);
      watcher?.close();
      for (const client of sseClients) client.end();
      sseClients.clear();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

