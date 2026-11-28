import { GAME_GLYPHS } from './font/gameGlyphs.js';
import {
  GLYPH_TOP,
  LINE_HEIGHT,
  boldExtra,
  charWidth,
  parseRich,
  PLAIN,
  usesUnifont,
  type RunStyle,
} from './font/metrics.js';
import { BASE_FONT_SIZE, type LayoutBox, type LayoutResult } from './layout.js';

export interface SvgRenderOptions {
  result: LayoutResult;
  /** canvas background; `transparent` keeps the SVG transparent */
  background?: 'checker' | 'dark' | 'transparent';
  /** output pixel density, the viewBox stays in logical pixels */
  scale?: number;
  /** resolve a texture path to a data URI so screenshots stay self contained */
  textureUri?: (path: string) => string | undefined;

  /**
   * Unifont bitmaps for the codepoints used by this screen (codepoint → hex
   * rows, same format as unifont.hex). When provided, text is drawn with the
   * game's pixel glyphs; otherwise the renderer falls back to system fonts.
   */
  glyphs?: Map<number, string> | undefined;
  /** draw control id/type outlines over the game render (the "tag layer") */
  showTags?: boolean;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Multiply an rgb()/rgba()/hex color's channels by a factor, keeping alpha. */
function dimColor(color: string, factor: number): string {
  const rgba = /rgba?\(([^)]+)\)/i.exec(color);
  if (rgba) {
    const parts = (rgba[1] ?? '')
      .split(',')
      .map(part => Number.parseFloat(part.trim()));
    const [r = 255, g = 255, b = 255, a = 1] = parts;
    return `rgba(${Math.round(r * factor)}, ${Math.round(g * factor)}, ${Math.round(b * factor)}, ${a})`;
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (hex && hex[1]) {
    const value = Number.parseInt(hex[1], 16);
    const ch = (shift: number): number =>
      Math.round(((value >> shift) & 0xff) * factor);
    return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
  }
  return color;
}

/** Deterministic same-width substitute for §k (the game animates; previews stay stable). */
const OBFUSCATED_POOL = 'abcdefghjkmnopqrsuvwxyzABCDEFGHJKLMNOPQRSTUVWXYZ0123456789#$%&+=?';

function obfuscatedChar(ch: string, index: number, unifont: boolean): string {
  if (ch === ' ') return ch;
  if (unifont) return '.';
  const width = charWidth(ch, false);
  const pool = [...OBFUSCATED_POOL].filter(c => charWidth(c, false) === width);
  if (pool.length === 0) return ch;
  return pool[index % pool.length] ?? ch;
}

/** Convert a unifont hex bitmap into an SVG path of unit grid squares. */
function glyphPath(bits: string): string {
  const w = bits.length === 64 ? 16 : 8;
  const rows: number[] = [];
  for (let i = 0; i < bits.length; i += w / 4)
    rows.push(Number.parseInt(bits.slice(i, i + w / 4), 16));
  let d = '';
  for (let r = 0; r < rows.length; r += 1) {
    const rowBits = rows[r] ?? 0;
    let c = 0;
    while (c < w) {
      if ((rowBits >> (w - 1 - c)) & 1) {
        let run = 1;
        while (c + run < w && (rowBits >> (w - 1 - (c + run))) & 1) run += 1;
        d += `M${c} ${r}h${run}v1h-${run}z`;
        c += run;
      } else {
        c += 1;
      }
    }
  }
  return d;
}

/** Text renderer over glyph bitmaps; returns false when the font data is insufficient. */
function drawTextGlyphs(
  box: LayoutBox,
  out: string[],
  glyphs: Map<number, string>,
  ox: number = 0,
  oy: number = 0,
  defsOut?: Map<number, string>,
): boolean {
  const text = box.text;
  if (!text || !text.text) return true;
  const fontScale = text.fontSize / BASE_FONT_SIZE;
  const unifont = usesUnifont(text.text);

  // every codepoint (game glyphs excluded) must be available
  for (const ch of text.text.replace(/§./gs, '')) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp !== 0x20 && cp !== 0x0a && !GAME_GLYPHS[cp] && !glyphs.get(cp)) {
      return false;
    }
  }

  const paths = new Map<number, string>();
  const idOf = (cp: number): string => `mcxg${cp.toString(16)}`;
  const drawGlyph = (
    ch: string,
    x: number,
    y: number,
    fill: string,
    italic: boolean,
  ): void => {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0x20) return;
    const bits = GAME_GLYPHS[cp] ?? glyphs.get(cp);
    if (!bits) return;
    if (!paths.has(cp)) {
      const d = glyphPath(bits);
      if (d) {
        paths.set(cp, d);
        defsOut?.set(cp, d);
      }
    }
    if (!paths.has(cp)) return;
    const cell = unifont ? fontScale / 2 : fontScale;
    const skew = italic ? ' skewX(-7.125)' : '';
    out.push(
      `<use href="#${idOf(cp)}" transform="translate(${round(x)} ${round(
        y,
      )}) scale(${round(cell)})${skew}" fill="${escapeXml(fill)}" />`,
    );
  };

  const drawRuns = (line: string, x0: number, y: number, styleIn: RunStyle): RunStyle => {
    const { runs, end } = parseRich(line, styleIn);
    // advances accumulate in fs=1 UI px and are scaled by fontScale when drawn
    let x = 0;
    let charIndex = 0;
    for (const run of runs) {
      const color = run.style.color ?? text.color;
      const passes: { dx: number; dy: number; fill: string }[] = [];
      if (text.shadow) {
        passes.push({ dx: fontScale, dy: fontScale, fill: dimColor(color, 0.25) });
      }
      passes.push({ dx: 0, dy: 0, fill: color });
      const italic = run.style.italic;
      const skewBase = italic ? fontScale : 0;
      for (const ch of run.text) {
        const shown = run.style.obfuscated
          ? obfuscatedChar(ch, charIndex, unifont)
          : ch;
        const advance = charWidth(shown, unifont);
        for (const pass of passes) {
          drawGlyph(shown, x0 + (x + pass.dx) * fontScale + skewBase, y + pass.dy * fontScale, pass.fill, italic);
          if (run.style.bold) {
            drawGlyph(
              shown,
              x0 + (x + pass.dx + boldExtra(shown, unifont)) * fontScale + skewBase,
              y + pass.dy * fontScale,
              pass.fill,
              italic,
            );
          }
        }
        x += advance;
        charIndex += 1;
      }
    }
    return end;
  };

  // line widths in fs=1 UI px (bold carries across runs, styles across lines)
  const widths = text.lines.map(line => {
    let style: RunStyle = PLAIN;
    let w = 0;
    for (const run of parseRich(line, style).runs) {
      style = run.style;
      for (const ch of run.text) w += charWidth(ch, unifont) + (run.style.bold ? boldExtra(ch, unifont) : 0);
    }
    return w;
  });

  const linePitch = LINE_HEIGHT * fontScale;
  const blockHeight = text.lines.length * linePitch;
  const vCenter = box.kind === 'button' || box.kind === 'toggle';
  const baseX = ox + box.x;
  const baseY = oy + box.y;
  const startY = vCenter ? baseY + (box.h - blockHeight) / 2 : baseY;

  let style: RunStyle = PLAIN;
  text.lines.forEach((line, index) => {
    const lineWidth = (widths[index] ?? 0) * fontScale;
    const x0 =
      text.align === 'left'
        ? baseX
        : text.align === 'right'
          ? baseX + box.w - lineWidth
          : baseX + (box.w - lineWidth) / 2;
    const y = startY + index * linePitch + GLYPH_TOP * fontScale;
    style = drawRuns(line, x0, y, style);
  });
  return true;
}

/** Fallback: system-font text (used when no glyph bitmaps are available). */
function drawTextSystem(
  box: LayoutBox,
  out: string[],
  key: string,
  ox: number = 0,
  oy: number = 0,
): void {
  const text = box.text;
  if (!text || !text.text) return;
  const anchor =
    text.align === 'left' ? 'start' : text.align === 'right' ? 'end' : 'middle';
  const baseX = ox + box.x;
  const baseY = oy + box.y;
  const x =
    text.align === 'left'
      ? baseX + 1
      : text.align === 'right'
        ? baseX + box.w - 1
        : baseX + box.w / 2;
  const lines = text.text.split('\n');
  const lineHeight = text.fontSize * 1.18;
  const startY = baseY + box.h / 2 - ((lines.length - 1) * lineHeight) / 2;
  // Measure runs in fs=1 units, then lay them out with the same alignment the
  // glyph renderer uses, so § colour/bold/italic codes render correctly here.
  const measureRuns = (line: string) => {
    let style = PLAIN;
    let total = 0;
    const runs: { text: string; color: string; bold: boolean; italic: boolean; width: number }[] = [];
    for (const run of parseRich(line, style).runs) {
      style = run.style;
      const width = [...run.text].reduce((sum, ch) => sum + charWidth(ch, false), 0);
      runs.push({
        text: run.text,
        color: run.style.color ?? text.color,
        bold: run.style.bold,
        italic: run.style.italic,
        width,
      });
      total += width;
    }
    return { runs, total };
  };

  lines.forEach((line, index) => {
    const y = startY + index * lineHeight;
    const { runs, total } = measureRuns(line);
    const scale = text.fontSize / BASE_FONT_SIZE;
    let cursor =
      text.align === 'left'
        ? x
        : text.align === 'right'
          ? x - total * scale
          : x - (total * scale) / 2;
    for (const run of runs) {
      if (!run.text) continue;
      const rw = run.width * scale;
      const weight = run.bold ? 'bold' : 'normal';
      const styleAttr = run.italic ? 'italic' : 'normal';
      const font = `font-style="${styleAttr}" font-weight="${weight}"`;
      const common = `y="${round(y)}" text-anchor="start" font-size="${round(
        text.fontSize,
      )}" ${font} font-family="'Minecraftia','Minecraft',ui-monospace,Consolas,monospace" dominant-baseline="middle"`;
      if (text.shadow) {
        out.push(
          `<text x="${round(cursor + 1)}" ${common} fill="#3f3f3f" data-part="${key}-shadow">${escapeXml(run.text)}</text>`,
        );
      }
      out.push(
        `<text x="${round(cursor)}" ${common} fill="${escapeXml(
          run.color,
        )}" opacity="${text.dynamic ? 0.85 : 1}" data-part="${key}">${escapeXml(run.text)}</text>`,
      );
      cursor += rw;
    }
  });
}

function drawText(
  box: LayoutBox,
  out: string[],
  key: string,
  glyphs: Map<number, string> | undefined,
  ox: number = 0,
  oy: number = 0,
): void {
  // drawTextGlyphs validates every codepoint before emitting anything, so a
  // `false` result leaves `out` untouched and the system-font path can take over
  if (glyphs && box.text?.text) {
    const ok = drawTextGlyphs(box, out, glyphs, ox, oy);
    if (ok) return;
  }
  drawTextSystem(box, out, key, ox, oy);
}

/** Render a texture as a 9-slice so borders stay crisp when stretched. */
function drawNineslice(
  uri: string,
  x: number,
  y: number,
  w: number,
  h: number,
  inset: number,
  srcW: number,
  srcH: number,
  uid: string,
  out: string[],
): void {
  // Clamp inset to at most half the source so the 9 regions stay valid.
  const s = Math.max(0, Math.min(inset, Math.floor(srcW / 2), Math.floor(srcH / 2)));
  if (s === 0) {
    out.push(`<image x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" href="${uri}" preserveAspectRatio="none" />`);
    return;
  }
  const sx = [0, s, srcW - s, srcW];
  const sy = [0, s, srcH - s, srcH];
  const dx = [x, x + s, x + w - s, x + w];
  const dy = [y, y + s, y + h - s, y + h];
  // Each source sub-rect is scaled into its destination cell and clipped to
  // that cell. clipPath (userSpaceOnUse) works in both browsers and librsvg.
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const sw = sx[col + 1]! - sx[col]!;
      const sh = sy[row + 1]! - sy[row]!;
      const dw = dx[col + 1]! - dx[col]!;
      const dh = dy[row + 1]! - dy[row]!;
      if (dw <= 0 || dh <= 0 || sw <= 0 || sh <= 0) continue;
      const scaleX = dw / sw;
      const scaleY = dh / sh;
      const imgX = dx[col]! - sx[col]! * scaleX;
      const imgY = dy[row]! - sy[row]! * scaleY;
      const imgW = srcW * scaleX;
      const imgH = srcH * scaleY;
      const clipId = `ns-${uid}-${row}-${col}`;
      out.push(
        `<defs><clipPath id="${clipId}"><rect x="${round(dx[col]!)}" y="${round(dy[row]!)}" width="${round(dw)}" height="${round(dh)}" /></clipPath></defs>`,
        `<g clip-path="url(#${clipId})"><image x="${round(imgX)}" y="${round(imgY)}" width="${round(imgW)}" height="${round(imgH)}" href="${uri}" preserveAspectRatio="none" /></g>`,
      );
    }
  }
}

function drawBox(
  box: LayoutBox,
  offsetX: number,
  offsetY: number,
  parentAlpha: number,
  options: SvgRenderOptions,
  out: string[],
  glyphs: Map<number, string> | undefined,
): void {
  const alpha = Math.max(0, Math.min(1, box.alpha * parentAlpha));
  if (alpha <= 0.001) return;
  const x = round(offsetX + box.x);
  const y = round(offsetY + box.y);
  const w = round(box.w);
  const h = round(box.h);
  const key = `${box.kind}-${box.id}`;

  out.push(
    `<g opacity="${round(alpha)}" data-id="${escapeXml(box.id)}" data-kind="${box.kind}">`,
  );

  if (options.showTags) {
    const tagColor = box.kind === 'image' ? '#38bdf8' : box.kind === 'grid' ? '#f472b6' : '#a3e635';
    out.push(
      `<rect x="${x}" y="${y}" width="${Math.max(0, w)}" height="${Math.max(0, h)}" fill="none" stroke="${tagColor}" stroke-width="1" stroke-dasharray="2 2" opacity="0.9" />`,
      `<rect x="${x}" y="${y}" width="${Math.min(w, Math.max(18, box.id.length * 6 + 8))}" height="10" fill="#0b1220" opacity="0.85" />`,
      `<text x="${x + 2}" y="${y + 8}" font-size="7" fill="${tagColor}" font-family="ui-monospace,Consolas,monospace">${escapeXml(box.id)}</text>`,
    );
  }

  switch (box.kind) {
    case 'button':
    case 'toggle': {
      out.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="#8b8b8b" stroke="#000000" stroke-width="1" />`,
        `<rect x="${round(x + 1)}" y="${round(y + 1)}" width="${round(
          Math.max(0, w - 2),
        )}" height="${round(Math.max(0, h * 0.45))}" fill="#a0a0a0" opacity="0.55" />`,
      );
      drawText(box, out, key, glyphs, offsetX, offsetY);
      break;
    }
    case 'label':
      drawText(box, out, key, glyphs, offsetX, offsetY);
      break;
    case 'image': {
      const texPath = box.texture?.path ?? '';
      // Vanilla dialog backgrounds are 9-slice textures (16x16). Stretching
      // them whole produces a giant blurry blob; the game draws a border, so
      // render an equivalent panel instead.
      if (/dialog_background/i.test(texPath) && !box.texture?.dynamic) {
        out.push(
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#1b2029" fill-opacity="0.92" stroke="#6b7280" stroke-width="2" rx="4" />`,
          `<rect x="${x + 3}" y="${y + 3}" width="${Math.max(0, w - 6)}" height="${Math.max(0, h - 6)}" fill="none" stroke="#3a4150" stroke-width="1" rx="2" />`,
        );
        break;
      }
      const uri = box.texture ? options.textureUri?.(box.texture.path) : undefined;
      if (uri && !box.texture?.dynamic) {
        const draw = box.draw;
        const ix = round(offsetX + box.x + (draw?.x ?? 0));
        const iy = round(offsetY + box.y + (draw?.y ?? 0));
        out.push(
          `<image x="${ix}" y="${iy}" width="${round(draw?.w ?? box.w)}" height="${round(
            draw?.h ?? box.h,
          )}" href="${uri}" preserveAspectRatio="none" />`,
        );
      } else {
        out.push(
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#2f3440" stroke="#4b5563" stroke-width="1" stroke-dasharray="3 3" />`,
        );
        // Unresolved `#binding` textures are not display text — the game
        // shows nothing until the binding is supplied.
        if (!/^[#$]/.test(box.texture?.path ?? '')) {
          out.push(
            `<text x="${round(x + w / 2)}" y="${round(
              y + h / 2,
            )}" text-anchor="middle" dominant-baseline="middle" font-size="${round(
              Math.min(9, Math.max(5, w / 12)),
            )}" fill="#7c8698" font-family="ui-monospace,Consolas,monospace">${escapeXml(
              box.texture?.path ?? 'image',
            )}</text>`,
          );
        }
      }
      break;
    }
    case 'custom':
    case 'input':
    case 'scroll_view': {
      out.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#1f2430" fill-opacity="0.35" stroke="#6b7280" stroke-width="1" stroke-dasharray="4 3" />`,
      );
      if (box.type && box.type !== 'custom') {
        out.push(
          `<text x="${round(x + 2)}" y="${round(
            y + 8,
          )}" font-size="7" fill="#94a3b8" font-family="ui-monospace,Consolas,monospace">${escapeXml(
            box.type,
          )}</text>`,
        );
      }
      drawText(box, out, key, glyphs, offsetX, offsetY);
      break;
    }
    default: {
      if (box.text) drawText(box, out, key, glyphs, offsetX, offsetY);
      break;
    }
  }

  const clip = box.clip
    ? `<clipPath id="clip-${escapeXml(box.id)}-${box.depth}"><rect x="${x}" y="${y}" width="${w}" height="${h}" /></clipPath>`
    : '';
  if (clip) out.push(`<defs>${clip}</defs>`);
  if (box.clip) out.push(`<g clip-path="url(#clip-${escapeXml(box.id)}-${box.depth})">`);

  const children = [...box.children].sort(
    (a, b) => a.layer - b.layer || a.depth - b.depth,
  );
  for (const child of children) {
    drawBox(child, x, y, alpha, options, out, glyphs);
  }

  if (box.clip) out.push('</g>');
  out.push('</g>');
}

/** Collect every codepoint the tree's text needs (game glyph overrides included). */
function collectCodepoints(box: LayoutBox, into: Set<number>): void {
  if (box.text?.text) {
    for (const ch of box.text.text.replace(/§./gs, '')) {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp !== 0x20 && cp !== 0x0a) into.add(cp);
    }
  }
  for (const child of box.children) collectCodepoints(child, into);
}

/** Render a laid out document into a standalone SVG document. */
export function renderSvg(options: SvgRenderOptions): string {
  const { result } = options;
  const scale = options.scale && options.scale > 0 ? options.scale : 1;
  const background = options.background ?? 'dark';
  const out: string[] = [];
  const w = result.width;
  const h = result.height;

  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${round(w * scale)}" height="${round(
      h * scale,
    )}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges">`,
  );
  if (background === 'checker') {
    out.push(
      `<defs><pattern id="checker" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#2a2f3a"/><rect width="8" height="8" fill="#323845"/><rect x="8" y="8" width="8" height="8" fill="#323845"/></pattern></defs>`,
      `<rect width="${w}" height="${h}" fill="url(#checker)" />`,
    );
  } else if (background === 'dark') {
    out.push(
      `<rect width="${w}" height="${h}" fill="#141821" />`,
      `<rect width="${w}" height="${h}" fill="none" stroke="#2b3240" />`,
    );
  }

  const glyphs = options.glyphs;
  if (glyphs) {
    // emit all glyph paths up front so <use> never forward-references
    const cps = new Set<number>();
    collectCodepoints(result.root, cps);
    const defs: string[] = [];
    for (const cp of cps) {
      const bits: string | undefined = GAME_GLYPHS[cp] ?? glyphs.get(cp);
      if (!bits) continue;
      const d = glyphPath(bits);
      if (d) defs.push(`<path id="mcxg${cp.toString(16)}" d="${d}" />`);
    }
    if (defs.length > 0) out.push(`<defs>${defs.join('')}</defs>`);
  }

  drawBox(result.root, 0, 0, 1, options, out, options.glyphs);
  out.push('</svg>');
  return out.join('');
}

/**
 * Render one text box as a self-contained inline SVG (glyph defs included),
 * for the browser preview's DOM painting. Returns `undefined` when the glyph
 * data is insufficient for this box.
 */
export function textSvgFragment(
  box: LayoutBox,
  glyphs: Map<number, string>,
): string | undefined {
  if (!box.text || !box.text.text) return undefined;
  const local: LayoutBox = { ...box, x: 0, y: 0 };
  const defs = new Map<number, string>();
  const pieces: string[] = [];
  if (!drawTextGlyphs(local, pieces, glyphs, 0, 0, defs)) return undefined;
  const w = round(Math.max(box.w, 1));
  const h = round(Math.max(box.h, 1));
  const defMarkup =
    defs.size > 0
      ? `<defs>${[...defs]
          .map(([cp, d]) => `<path id="mcxg${cp.toString(16)}" d="${d}" />`)
          .join('')}</defs>`
      : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" ` +
    `viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges" ` +
    `style="position:absolute;inset:0;pointer-events:none">${defMarkup}${pieces.join('')}</svg>`
  );
}
