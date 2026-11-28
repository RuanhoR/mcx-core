import {
  layoutDocument,
  flattenLayout,
  type LayoutBox,
} from '../../src/preview/layout.js';
import { textSvgFragment } from '../../src/preview/svg.js';
import type { ScreenDocument } from './types';

export function glyphsOf(screen: ScreenDocument | undefined): Map<number, string> | undefined {
  const raw = screen?.glyphs;
  if (!raw) return undefined;
  const map = new Map<number, string>();
  for (const [cp, bits] of Object.entries(raw)) map.set(Number.parseInt(cp, 10), bits);
  return map.size > 0 ? map : undefined;
}

export interface PaintOptions {
  glyphs: Map<number, string> | undefined;
  canvasW: number;
  canvasH: number;
  form?: {
    title: string;
    text: string;
    buttons: string[];
  };
}

function styledText(el: HTMLElement, box: LayoutBox, glyphs: Map<number, string> | undefined): void {
  const text = box.text;
  if (!text) return;
  if (glyphs) {
    const fragment = textSvgFragment(box, glyphs);
    if (fragment) {
      el.classList.add('text-glyphs');
      el.innerHTML = fragment;
      return;
    }
  }
  el.textContent = text.text;
  el.style.fontSize = `${text.fontSize}px`;
  el.style.color = text.color;
  el.style.opacity = text.dynamic ? '0.85' : '1';
  el.style.justifyContent =
    text.align === 'left' ? 'flex-start' : text.align === 'right' ? 'flex-end' : 'center';
  el.style.textAlign = text.align;
  if (text.shadow) el.style.textShadow = '1px 1px 0 #3f3f3f';
}

function paintBox(
  box: LayoutBox,
  parent: HTMLElement,
  isRoot: boolean,
  options: PaintOptions,
): void {
  const el = document.createElement('div');
  el.className = `ctl ctl-${box.kind} ctl-type-${box.type.replace(/[^\w-]/g, '_')}`;
  el.style.left = `${isRoot ? 0 : box.x}px`;
  el.style.top = `${isRoot ? 0 : box.y}px`;
  el.style.width = `${isRoot ? options.canvasW : box.w}px`;
  el.style.height = `${isRoot ? options.canvasH : box.h}px`;
  el.style.opacity = String(box.alpha);
  el.style.zIndex = String(1 + box.layer * 10 + box.depth);
  el.dataset.controlId = box.id;
  el.dataset.kind = box.kind;
  el.title = `${box.id} · ${box.type} · ${Math.round(box.w)}×${Math.round(box.h)} @ ${Math.round(
    box.x,
  )},${Math.round(box.y)}`;
  if (box.clip) el.style.overflow = 'hidden';
  if (box.rotate) el.style.transform = `rotate(${box.rotate}deg)`;

  if (box.kind === 'image') {
    const texture = box.texture;
    if (texture && !texture.dynamic) {
      const url = `/texture/${texture.path.replace(/^\/+/, '')}`;
      el.style.backgroundImage = `url("${url}")`;
      if (box.draw) {
        el.style.backgroundSize = `${box.draw.w}px ${box.draw.h}px`;
        el.style.backgroundPosition = `${box.draw.x}px ${box.draw.y}px`;
        el.style.backgroundRepeat = 'no-repeat';
      } else if (box.tiled) {
        el.style.backgroundRepeat = 'repeat';
        el.style.backgroundSize = 'auto';
      }
      const probe = new Image();
      probe.onerror = () => {
        el.style.backgroundImage = '';
        el.classList.add('missing');
        el.textContent = texture.path;
      };
      probe.src = url;
    } else {
      el.classList.add('missing');
      el.textContent = texture?.path ?? 'image';
    }
  } else if (box.kind === 'custom' || box.kind === 'input' || box.kind === 'scroll_view') {
    styledText(el, box, options.glyphs);
    if (box.type && box.type !== 'custom') {
      const chip = document.createElement('span');
      chip.className = 'type-chip';
      chip.textContent = box.type;
      el.appendChild(chip);
    }
  } else {
    styledText(el, box, options.glyphs);
  }

  parent.appendChild(el);
  for (const child of box.children) paintBox(child, el, false, options);
}

export function paintScreen(
  container: HTMLElement,
  screen: ScreenDocument | undefined,
  options: PaintOptions,
): number {
  container.textContent = '';
  if (!screen) return 0;
  const sizeMap = screen.textureSizes;
  const result = layoutDocument(screen.document, screen.rootId, {
    width: options.canvasW,
    height: options.canvasH,
    textureSizes: sizeMap ? (texturePath) => sizeMap[texturePath] : undefined,
    form: options.form,
  });
  paintBox(result.root, container, true, options);
  return flattenLayout(result.root).length - 1;
}
