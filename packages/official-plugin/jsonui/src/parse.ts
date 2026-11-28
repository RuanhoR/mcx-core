import type { McxTagNode } from '@mbler/mcx-types';
import type {
  JsonUIDocument,
  JsonUIElement,
  JsonUIValue,
  UiChild,
  UiNode,
} from './types.js';
import {
  HTML_TAG_MAP,
  applyStyles,
  parseColor,
  parseCss,
  type StyleRule,
} from './css.js';
import {
  collectTemplateVars,
  evalTemplate,
  hasTemplate,
  interpolate,
  type TemplateVars,
} from './template.js';

/** Attributes consumed by the plugin itself; everything else is JSON UI data. */
export const ROOT_RESERVED_ATTRS = new Set([
  'type',
  'target',
  'availability',
  'avail',
  'use',
  'namespace',
  'ns',
  'file',
  'save',
  'id',
  'element-type',
  'control-type',
  'style',
  'setup',
  'for',
  'if',
  'bind',
  'bind-name',
  'bind-collection',
  'bind-to',
  'bind-type',
  'preset',
  'marker',
]);

/** Attributes that only control MCX code generation, not JSON UI data. */
const BIND_SHORT_ATTRS = [
  'bind',
  'bind-name',
  'bind-collection',
  'bind-to',
  'bind-type',
  'preset',
  'marker',
];

export const CHILD_RESERVED_ATTRS = new Set([
  'id',
  'name',
  'base',
  'for',
  'if',
  'setup',
  'class',
  ...BIND_SHORT_ATTRS,
]);

export function sanitizeIdentifier(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'mcx_ui';
}

export function stringAttr(
  attrs: Record<string, string | boolean>,
  ...names: string[]
): string | undefined {
  for (const name of names) {
    const value = attrs[name];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return undefined;
}

/** Coerce template attribute text into JSON UI values when it is valid JSON. */
export function coerceValue(raw: string | boolean): JsonUIValue {
  if (typeof raw === 'boolean') return raw;
  const trimmed = raw.trim();
  if (trimmed === '') return true;
  if (
    trimmed === 'true' ||
    trimmed === 'false' ||
    trimmed === 'null' ||
    /^-?\d/.test(trimmed) ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    trimmed.startsWith('"')
  ) {
    try {
      return JSON.parse(trimmed) as JsonUIValue;
    } catch {
      return raw;
    }
  }
  return raw;
}

const FORM_BUTTON_MAPPINGS: JsonUIValue = [
  { from_button_id: 'button.menu_select', to_button_id: 'button.form_button_click', mapping_type: 'pressed' },
  { from_button_id: 'button.menu_ok', to_button_id: 'button.form_button_click', mapping_type: 'focused' },
];
const CLOSE_BUTTON_MAPPINGS: JsonUIValue = [
  { from_button_id: 'button.menu_select', to_button_id: 'button.menu_exit', mapping_type: 'pressed' },
  { from_button_id: 'button.menu_ok', to_button_id: 'button.menu_exit', mapping_type: 'focused' },
];
const BIND_PRESETS: Record<string, JsonUIValue> = {
  form_text: [{ binding_name: '#form_text', binding_name_override: '#text' }],
  form_length: [{ binding_name: '#form_button_length' }],
  form_button_text: [{ binding_name: '#form_button_text', binding_type: 'collection', binding_collection_name: 'form_buttons' }],
  title_text: [{ binding_name: '#title_text' }],
};

function applyPreset(
  props: JsonUIElement,
  attrs: Record<string, string | boolean>,
): JsonUIElement {
  const preset = typeof attrs['preset'] === 'string' ? attrs['preset'] : undefined;
  delete props['preset'];
  delete props['marker'];
  delete props['bind'];
  if (preset === 'form_root') {
    const marker = typeof attrs['marker'] === 'string' ? attrs['marker'] : 'mbler_ui:';
    props['$panel_id'] = marker;
    props['bindings'] = [
      { binding_name: '#title_text' },
      { binding_type: 'view', source_property_name: `(not( (#title_text - '${marker}') = #title_text))`, target_property_name: '#visible' },
    ];
  } else if (preset === 'form_button') {
    props['focus_enabled'] = true;
    props['focus_magnet_enabled'] = true;
    props['focus_wrap_enabled'] = true;
    // When inheriting common.button, use its `$pressed_button_name` variable
    // instead of explicit button_mappings — the base template wires the click
    // itself. Explicit mappings would double-map and the click registers as exit.
    const hasBase = typeof attrs['base'] === 'string';
    if (hasBase) {
      props['$pressed_button_name'] = 'button.form_button_click';
    } else {
      props['button_mappings'] = FORM_BUTTON_MAPPINGS;
    }
    props['bindings'] = [{ binding_type: 'collection_details', binding_collection_name: 'form_buttons' }];
  } else if (preset === 'close_button') {
    props['focus_enabled'] = true;
    props['button_mappings'] = CLOSE_BUTTON_MAPPINGS;
  }
  const bind = typeof attrs['bind'] === 'string' ? attrs['bind'] : undefined;
  if (bind && BIND_PRESETS[bind]) props['bindings'] = BIND_PRESETS[bind];

  // Generic short binding attributes — the compiler writes the full object.
  //   bind-name="#foo"                      -> { binding_name: "#foo" }
  //   bind-collection="form_buttons"        -> collection_details binding
  //   bind-to="#text"   (with bind-name)    -> binding_name_override
  //   bind-type="collection" + bind-collection -> collection binding
  const bindName = typeof attrs['bind-name'] === 'string' ? attrs['bind-name'] : undefined;
  const bindCollection =
    typeof attrs['bind-collection'] === 'string' ? attrs['bind-collection'] : undefined;
  const bindTo = typeof attrs['bind-to'] === 'string' ? attrs['bind-to'] : undefined;
  const bindType = typeof attrs['bind-type'] === 'string' ? attrs['bind-type'] : undefined;
  delete props['bind-name'];
  delete props['bind-collection'];
  delete props['bind-to'];
  delete props['bind-type'];
  if (bindName || bindCollection) {
    const generated: JsonUIElement[] = [];
    if (bindCollection) {
      const binding: JsonUIElement = {
        binding_type: bindType ?? 'collection_details',
        binding_collection_name: bindCollection,
      };
      if (bindName) {
        binding['binding_name'] = bindName;
        if (bindTo) binding['binding_name_override'] = bindTo;
      }
      generated.push(binding);
    } else if (bindName) {
      const binding: JsonUIElement = { binding_name: bindName };
      if (bindTo) binding['binding_name_override'] = bindTo;
      if (bindType) binding['binding_type'] = bindType;
      generated.push(binding);
    }
    props['bindings'] = generated;
  } else if (bindTo && Array.isArray(props['bindings'])) {
    // `bind-to` on top of a `bind="preset"` binding: apply the override to
    // the first generated binding instead of replacing the whole list.
    const first = props['bindings'][0];
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      (first as JsonUIElement)['binding_name_override'] = bindTo;
    }
  }
  return props;
}

function passThroughProps(
  attrs: Record<string, string | boolean>,
  exclude: Set<string>,
  vars: TemplateVars = {},
): JsonUIElement {
  const props: JsonUIElement = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (exclude.has(key)) continue;
    const isExpr = key.startsWith(':');
    const name = isExpr ? key.slice(1) : key;
    let raw = value;
    if (typeof raw === 'string' && hasTemplate(raw)) raw = interpolate(raw, vars);
    if (isExpr && typeof raw === 'string') {
      const evaluated = evalTemplate(raw, vars);
      props[name] = evaluated === undefined ? raw : evaluated;
      continue;
    }
    if (
      (key === 'size' || key === 'offset' || key === 'grid_dimensions') &&
      typeof raw === 'string' &&
      raw.includes(',') &&
      !raw.trim().startsWith('[')
    ) {
      props[name] = raw.split(',').map((part) => {
        const t = part.trim();
        return /^-?\d+(?:\.\d+)?$/.test(t) ? Number(t) : t;
      });
      continue;
    }
    // Color attributes accept CSS hex / rgb / named colors uniformly; the
    // compiler emits the JSON UI [r,g,b,a] array the game expects.
    if ((key === 'color' || key === 'border-color') && typeof raw === 'string') {
      const parsed = parseColor(raw);
      if (parsed !== undefined) {
        props[name] = parsed;
        continue;
      }
    }
    props[name] = coerceValue(raw);
  }
  return applyPreset(props, attrs);
}

function toUiNode(value: unknown): UiNode | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const node = value as Record<string, unknown>;
  if (typeof node['name'] !== 'string') return undefined;
  const arr = (
    node['arr'] && typeof node['arr'] === 'object' ? node['arr'] : {}
  ) as Record<string, string | boolean>;
  const content: UiChild[] = [];
  if (Array.isArray(node['content'])) {
    for (const child of node['content'] as unknown[]) {
      if (!child || typeof child !== 'object') continue;
      const item = child as Record<string, unknown>;
      const isNode =
        item['type'] === 'TagNode' ||
        (typeof item['name'] === 'string' && Array.isArray(item['content']));
      if (isNode) {
        const sub = toUiNode(child);
        if (sub) content.push(sub);
      } else if (
        item['type'] === 'TagContent' &&
        typeof item['data'] === 'string' &&
        item['data'].trim() !== ''
      ) {
        content.push({ text: item['data'] });
      }
    }
  }
  return { name: node['name'], arr, content };
}

/** Convert a compiler root tag node into the normalised shape used here. */
export function nodeFromMcx(node: McxTagNode): UiNode {
  return (
    toUiNode(node) ?? {
      name: node.name,
      arr: { ...node.arr },
      content: [],
    }
  );
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const TOKEN_RE =
  /<!--[\s\S]*?-->|<\/?([A-Za-z_][\w:.-]*)((?:\s+[^\s"'=<>`/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function parseAttrs(raw: string): Record<string, string | boolean> {
  const attrs: Record<string, string | boolean> = {};
  for (const match of raw.matchAll(ATTR_RE)) {
    const key = match[1];
    if (!key) continue;
    attrs[key] = match[2] ?? match[3] ?? match[4] ?? true;
  }
  return attrs;
}

function scrubScripts(source: string): string {
  return source.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, match =>
    ' '.repeat(match.length),
  );
}

/**
 * Minimal template parser for `<Ui type="jsonui">` files that have no
 * `<script>` block. The compiler rejects those before transform(), so the
 * plugin's onThrow hook uses this fallback on the raw source instead.
 */
export function parseUiFromSource(source: string): UiNode | undefined {
  const text = scrubScripts(source);
  const roots: UiNode[] = [];
  const stack: UiNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN_RE)) {
    const index = match.index ?? 0;
    const chunk = text.slice(cursor, index);
    const parent = stack[stack.length - 1];
    if (chunk.trim() && parent) parent.content.push({ text: chunk });
    cursor = index + match[0].length;
    if (match[0].startsWith('<!--')) continue;
    const tagName = match[1];
    if (!tagName) continue;
    if (match[0].startsWith('</')) {
      stack.pop();
      continue;
    }
    const node: UiNode = {
      name: tagName,
      arr: parseAttrs(match[2] ?? ''),
      content: [],
    };
    if (parent) parent.content.push(node);
    else roots.push(node);
    if (!match[3] && !VOID_TAGS.has(tagName.toLowerCase())) stack.push(node);
  }
  return roots.find(
    node => node.name === 'Ui' && node.arr['type'] === 'jsonui',
  );
}

export interface DocumentParts {
  document: JsonUIDocument;
  elements: Record<string, JsonUIElement>;
  rootControls: JsonUIValue[];
  rootId: string;
  namespace: string;
  attrs: Record<string, string | boolean>;
}

/**
 * Build a `<book>` functional block (html style): inner `<div>` elements are
 * distributed evenly across the book's pages, two pages per spread (left +
 * right). Any non-`div` child is first wrapped in an implicit `<div>`.
 */
function bookFromNode(
  node: UiNode,
  exclude: Set<string>,
  rules: StyleRule[],
  vars: TemplateVars,
): JsonUIElement {
  const html = true;
  const attrs = { ...node.arr };
  const element = passThroughProps(attrs, exclude, vars);
  element['type'] = 'panel';
  if (!('size' in element)) element['size'] = ['320', '200'];

  // Collect children; wrap non-div nodes in an implicit div.
  const pages: UiNode[] = [];
  let wrapped = 0;
  for (const child of node.content) {
    if ('text' in child) {
      const text = child.text.trim();
      if (!text) continue;
      pages.push({
        name: 'div',
        arr: { id: `book_wrapped_${wrapped}` },
        content: [{ text }],
      });
      wrapped += 1;
      continue;
    }
    if (child.name.toLowerCase() === 'style') continue;
    if (child.name.toLowerCase() === 'div') {
      pages.push(child);
    } else {
      pages.push({
        name: 'div',
        arr: { id: `book_wrapped_${wrapped}` },
        content: [child],
      });
      wrapped += 1;
    }
  }

  const controls: JsonUIValue[] = [
    { cover: { type: 'image', texture: 'textures/ui/book_back', size: ['100%', '100%'] } },
    {
      spine: {
        type: 'image',
        texture: 'textures/ui/book_spine',
        size: ['8', '100%'],
        anchor_from: 'center',
        anchor_to: 'center',
      },
    },
  ];

  const spreadCount = Math.max(1, Math.ceil(pages.length / 2));
  for (let spread = 0; spread < spreadCount; spread += 1) {
    const left = pages[spread * 2];
    const right = pages[spread * 2 + 1];
    const spreadControls: JsonUIValue[] = [];
    if (left) {
      spreadControls.push({
        page_left: {
          type: 'panel',
          size: ['50% - 8px', '100%'],
          anchor_from: 'top_left',
          anchor_to: 'top_left',
          offset: ['4', '0'],
          controls: [
            {
              [controlKey(left, spread * 2)]: elementFromNode(
                left,
                exclude,
                html,
                rules,
                vars,
              ),
            },
          ],
        },
      });
    }
    if (right) {
      spreadControls.push({
        page_right: {
          type: 'panel',
          size: ['50% - 8px', '100%'],
          anchor_from: 'top_right',
          anchor_to: 'top_right',
          offset: ['-4', '0'],
          controls: [
            {
              [controlKey(right, spread * 2 + 1)]: elementFromNode(
                right,
                exclude,
                html,
                rules,
                vars,
              ),
            },
          ],
        },
      });
    }
    controls.push({
      [`spread_${spread}`]: {
        type: 'panel',
        size: ['100%', '100%'],
        controls: spreadControls,
      },
    });
  }

  element['controls'] = controls;
  return element;
}

/** Control key for a node: `id@base` when a `base` attribute is present. */
function controlKey(node: UiNode, index: number): string {
  const id = sanitizeIdentifier(
    stringAttr(node.arr, 'id', 'name') ?? `${node.name}_${index}`,
  );
  const base = stringAttr(node.arr, 'base');
  return base ? `${id}@${base}` : id;
}

function elementFromNode(
  node: UiNode,
  exclude: Set<string>,
  html: boolean,
  rules: StyleRule[],
  vars: TemplateVars,
): JsonUIElement {
  if (html && node.name.toLowerCase() === 'book') {
    return bookFromNode(node, exclude, rules, vars);
  }
  const attrs = { ...node.arr };
  if (html) delete attrs['class'];
  const element = passThroughProps(attrs, exclude, vars);
  const rawType = node.arr['type'];
  const tag = node.name.toLowerCase();
  const mappedType = html ? (HTML_TAG_MAP[tag] ?? tag) : node.name;
  element['type'] = coerceValue(
    typeof rawType === 'string' && rawType.trim() !== '' ? rawType : mappedType,
  );
  if (html && rules.length > 0) {
    const sized = applyStyles(element, tag, node.arr, rules);
    if (sized.width !== undefined || sized.height !== undefined) {
      element['size'] = [sized.width ?? '100%', sized.height ?? 'default'];
    }
  }
  const texts: string[] = [];
  const controls: JsonUIValue[] = [];
  let index = 0;
  for (const child of node.content) {
    if ('text' in child) {
      texts.push(child.text.trim());
      continue;
    }
    if (html && child.name.toLowerCase() === 'style') continue;
    controls.push({
      [controlKey(child, index)]: elementFromNode(child, exclude, html, rules, vars),
    });
    index++;
  }
  let text = texts.join('').trim();
  if (hasTemplate(text)) text = interpolate(text, vars);
  if (text && !('text' in element)) element['text'] = text;
  if (controls.length > 0) element['controls'] = controls;
  return element;
}

/** Compile a normalised <Ui> node into a plain JSON UI document. */
export function buildDocument(
  root: UiNode,
  options: {
    hookId: string;
    namespace?: string;
    script?: string;
  },
): DocumentParts {
  const attrs = { ...root.arr };
  const fromFile =
    options.hookId
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.mcx$/i, '') ?? 'ui';
  const namespace = sanitizeIdentifier(
    stringAttr(attrs, 'namespace', 'ns') ?? options.namespace ?? fromFile,
  );
  const rootId = sanitizeIdentifier(
    stringAttr(attrs, 'id') ?? stringAttr(attrs, 'target') ?? namespace,
  );
  const html = stringAttr(attrs, 'style')?.toLowerCase() === 'html';
  const vars = collectTemplateVars(options.script);
  const rules: StyleRule[] = [];
  if (html) {
    for (const child of root.content) {
      if ('text' in child || child.name.toLowerCase() !== 'style') continue;
      const css = child.content
        .map((item) => ('text' in item ? item.text : ''))
        .join('');
      rules.push(...parseCss(css));
    }
  }
  const elements: Record<string, JsonUIElement> = {};
  const rootControls: JsonUIValue[] = [];
  let index = 0;
  for (const child of root.content) {
    if ('text' in child) continue;
    if (html && child.name.toLowerCase() === 'style') continue;
    const key = controlKey(child, index);
    const id = key.split('@')[0] ?? key;
    const element = elementFromNode(child, CHILD_RESERVED_ATTRS, html, rules, vars);
    elements[id] = element;
    rootControls.push({ [key]: element });
    index++;
  }
  const rootElement = passThroughProps(attrs, ROOT_RESERVED_ATTRS);
  rootElement['type'] = coerceValue(
    stringAttr(attrs, 'element-type', 'control-type') ?? 'screen',
  );
  if (rootControls.length > 0) rootElement['controls'] = rootControls;
  const document: JsonUIDocument = {
    namespace,
    [rootId]: rootElement,
    ...elements,
  };
  return { document, elements, rootControls, rootId, namespace, attrs };
}
