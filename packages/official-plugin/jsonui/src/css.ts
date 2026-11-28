import postcss from 'postcss';
import type { JsonUIElement, JsonUIValue } from './types.js';

/** HTML tag → JSON UI control type. */
export const HTML_TAG_MAP: Record<string, string> = {
  div: 'panel',
  span: 'label',
  p: 'label',
  h1: 'label',
  h2: 'label',
  h3: 'label',
  h4: 'label',
  h5: 'label',
  h6: 'label',
  button: 'button',
  img: 'image',
  image: 'image',
  input: 'input',
  textarea: 'input',
  section: 'panel',
  article: 'panel',
  header: 'panel',
  footer: 'panel',
  main: 'panel',
  nav: 'panel',
  ul: 'stack_panel',
  ol: 'stack_panel',
  li: 'label',
  label: 'label',
  a: 'button',
};

export interface StyleRule {
  selector: string;
  props: Record<string, string>;
}

/** Parse CSS with postcss. Supports `.class`, `#id`, `tag` and comma lists. */
export function parseCss(css: string): StyleRule[] {
  const rules: StyleRule[] = [];
  const root = postcss.parse(css, { from: undefined });
  root.walkRules((rule) => {
    const props: Record<string, string> = {};
    rule.walkDecls((decl) => {
      if (decl.prop) props[decl.prop] = decl.value;
    });
    for (const selector of rule.selectors.map((s) => s.trim()).filter(Boolean)) {
      rules.push({ selector, props });
    }
  });
  return rules;
}

export function parseColor(value: string): JsonUIValue | undefined {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(v);
  if (hex) {
    const h = hex[1]!;
    const expand = (s: string) => (s.length === 1 ? s + s : s);
    if (h.length === 3 || h.length === 4) {
      const r = Number.parseInt(expand(h[0]!), 16) / 255;
      const g = Number.parseInt(expand(h[1]!), 16) / 255;
      const b = Number.parseInt(expand(h[2]!), 16) / 255;
      const a = h.length === 4 ? Number.parseInt(expand(h[3]!), 16) / 255 : 1;
      return [r, g, b, a];
    }
    if (h.length === 6 || h.length === 8) {
      const r = Number.parseInt(h.slice(0, 2), 16) / 255;
      const g = Number.parseInt(h.slice(2, 4), 16) / 255;
      const b = Number.parseInt(h.slice(4, 6), 16) / 255;
      const a = h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1;
      return [r, g, b, a];
    }
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(v);
  if (rgb) {
    const raw = rgb[1] ?? '';
    const parts: number[] = raw
      .split(/[,\s/]+/)
      .filter((part) => part.length > 0)
      .map((part) => Number.parseFloat(part));
    const r = parts[0] ?? 0;
    const g = parts[1] ?? 0;
    const b = parts[2] ?? 0;
    const a = parts[3] ?? 1;
    return [r / 255, g / 255, b / 255, a];
  }
  const named: Record<string, JsonUIValue> = {
    white: [1, 1, 1, 1],
    black: [0, 0, 0, 1],
    transparent: [0, 0, 0, 0],
    red: [1, 0, 0, 1],
    green: [0, 1, 0, 1],
    blue: [0, 0, 1, 1],
    gold: [1, 0.84, 0, 1],
  };
  return named[v.toLowerCase()];
}

function numberOrString(value: string): JsonUIValue {
  const n = Number(value);
  return value.trim() !== '' && Number.isFinite(n) ? n : value;
}

function splitBox(value: string): string[] {
  return value.trim().split(/\s+/).filter(Boolean);
}

/** CSS property → JSON UI output. Some props add synthetic child controls. */
function applyProp(element: JsonUIElement, prop: string, value: string): void {
  switch (prop) {
    case 'color':
    case 'background-color': {
      const color = parseColor(value);
      if (color === undefined) return;
      if (prop === 'color') {
        element['color'] = color;
      } else {
        element['$bgColor'] = color;
        const controls = element['controls'];
        const children = Array.isArray(controls) ? [...controls] : [];
        children.unshift({
          jsonui_bg: {
            type: 'image',
            texture: 'textures/ui/white',
            color,
            size: ['100%', '100%'],
          },
        });
        element['controls'] = children;
      }
      return;
    }
    case 'background':
    case 'background-image': {
      const url = /^url\(["']?([^"')]+)["']?\)$/i.exec(value.trim());
      const texture: string = url?.[1] ?? value.trim();
      const bgControl: JsonUIElement = {
        type: 'image',
        texture,
        size: ['100%', '100%'],
      };
      const control: JsonUIElement = { jsonui_bg: bgControl };
      const controls = element['controls'];
      const children: JsonUIValue[] = Array.isArray(controls) ? [...controls] : [];
      children.unshift(control);
      element['controls'] = children;
      return;
    }
    case 'border':
    case 'border-color':
    case 'border-width': {
      const parts = splitBox(value);
      let color: JsonUIValue | undefined;
      let width: string | undefined;
      for (const part of parts) {
        if (part.includes('#') || /^[a-z]+$/i.test(part)) color ??= parseColor(part);
        else if (/^\d/.test(part)) width ??= part;
      }
      if (prop === 'border-color') color = parseColor(value);
      if (prop === 'border-width') width = parts[0];
      if (color !== undefined) element['$borderColor'] = color;
      if (width !== undefined) element['$borderWidth'] = numberOrString(width);
      const controls = element['controls'];
      const children = Array.isArray(controls) ? [...controls] : [];
      children.push({
        jsonui_border: {
          type: 'image',
          texture: 'textures/ui/white',
          color: element['$borderColor'] ?? [0, 0, 0, 1],
          size: ['100%', '100%'],
        },
      });
      element['controls'] = children;
      return;
    }
    case 'border-radius':
      element['$radius'] = numberOrString(value);
      return;
    case 'font-size':
      element['font_scale_factor'] = numberOrString(value.replace(/px$/i, ''));
      return;
    case 'text-align':
      element['text_alignment'] = value;
      return;
    case 'opacity':
      element['alpha'] = numberOrString(value);
      return;
    case 'font-family':
      element['font_type'] = value.replace(/["']/g, '');
      return;
    case 'text-shadow':
      element['shadow'] = value !== 'none';
      return;
    case 'display':
      element['visible'] = value !== 'none';
      return;
    case 'visibility':
      element['visible'] = value !== 'hidden';
      return;
    case 'grid-template-columns':
    case 'grid-template-rows': {
      const n = Number.parseInt(value.trim(), 10);
      if (Number.isFinite(n)) {
        const isCol = prop === 'grid-template-columns';
        const existing = element['grid_dimensions'];
        const dims: JsonUIValue[] = Array.isArray(existing) ? [...existing] : [1, 1];
        dims[isCol ? 0 : 1] = n;
        element['grid_dimensions'] = dims;
      }
      return;
    }
    case 'grid-item-template':
      element['grid_item_template'] = value;
      return;
    case 'collection':
      element['collection_name'] = value;
      return;
    case 'collection-binding': {
      // e.g. "form_buttons#form_button_contents>#collection_length"
      const hash = value.indexOf('#');
      const arrow = value.indexOf('>');
      const collection = (hash >= 0 ? value.slice(0, hash) : value).trim();
      const name =
        hash >= 0
          ? (arrow > hash ? value.slice(hash + 1, arrow) : value.slice(hash + 1)).trim()
          : '';
      const target = arrow >= 0 ? value.slice(arrow + 1).trim() : '';
      if (collection) element['collection_name'] = collection;
      const binding: JsonUIElement = {
        binding_type: 'collection',
        binding_collection_name: collection,
      };
      if (name) binding['binding_name'] = name.startsWith('#') ? name : `#${name}`;
      if (target) {
        binding['binding_name_override'] = target.startsWith('#') ? target : `#${target}`;
      }
      const existing = element['bindings'];
      const bindings: JsonUIValue[] = Array.isArray(existing) ? [...existing] : [];
      bindings.push(binding);
      element['bindings'] = bindings;
      return;
    }
    case 'padding': {
      const parts = splitBox(value).map((p) => numberOrString(p.replace(/px$/i, '')));
      const inset = parts[0] ?? 0;
      element['$padding'] = inset;
      const controls = element['controls'];
      const children = Array.isArray(controls) ? [...controls] : [];
      for (const child of children) {
        if (!child || typeof child !== 'object' || Array.isArray(child)) continue;
        const record: Record<string, JsonUIValue> = child;
        for (const value of Object.values(record)) {
          if (value && typeof value === 'object' && !Array.isArray(value)) {
            const inner: JsonUIElement = value;
            inner['$inset'] = inset;
          }
        }
      }
      element['controls'] = children;
      return;
    }
    case 'width':
    case 'height':
      element[`$${prop}`] = numberOrString(value.replace(/px$/i, ''));
      return;
    default:
      return;
  }
}

/** Apply matching CSS rules to an element. */
export function applyStyles(
  element: JsonUIElement,
  tag: string,
  attrs: Record<string, string | boolean>,
  rules: StyleRule[],
): { width: JsonUIValue | undefined; height: JsonUIValue | undefined } {
  const id = typeof attrs['id'] === 'string' ? attrs['id'] : '';
  const classes =
    typeof attrs['class'] === 'string'
      ? attrs['class'].split(/\s+/).filter(Boolean)
      : [];
  let width: JsonUIValue | undefined;
  let height: JsonUIValue | undefined;
  for (const rule of rules) {
    const sel = rule.selector;
    const matches =
      (sel.startsWith('.') && classes.includes(sel.slice(1))) ||
      (sel.startsWith('#') && id === sel.slice(1)) ||
      sel === tag;
    if (!matches) continue;
    for (const [prop, value] of Object.entries(rule.props)) {
      applyProp(element, prop, value);
    }
    if (rule.props['width'] !== undefined) width = numberOrString(rule.props['width'].replace(/px$/i, ''));
    if (rule.props['height'] !== undefined) height = numberOrString(rule.props['height'].replace(/px$/i, ''));
  }
  return { width, height };
}
