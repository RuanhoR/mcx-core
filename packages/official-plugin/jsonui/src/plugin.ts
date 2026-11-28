import type { McxPlugin, McxPluginContext, McxTagNode } from '@mbler/mcx-types';
import { compiler } from '@mbler/mcx-core';
import { parse as parseScriptAst } from '@babel/parser';
import * as t from '@babel/types';
import { generate as generateAst } from '@babel/generator';
import type {
  JsonUICompileContext,
  JsonUIOutputFile,
  JsonUIPluginOptions,
  JsonUIPluginState,
  JsonUIRuntimeMeta,
  UiNode,
} from './types.js';
import {
  buildDocument,
  nodeFromMcx,
  parseUiFromSource,
  stringAttr,
} from './parse.js';
import { createAvailabilityRegistry } from './availability.js';
import { jsonuiCompletion } from './completion.js';
import {
  createState,
  flushBuild,
  readUiDefs,
  resetState,
  safeRelativePath,
  writeJsonFile,
} from './emit.js';

const MISSING_SCRIPT_RE = /mcx must has a script|not found mcx script tag/i;

/** `<script>` block of a jsonui file, read from the compiler's own output. */
export interface JsonUiScript {
  /** Raw source text (imports + literals intact, for asset/template scanning). */
  raw: string;
  /** Transpiled JavaScript body (from the compiler's `strLoc.script`). */
  code: string;
  /** `lang` attribute, lower-cased; defaults to `ts` like the compiler does */
  lang: string;
}

/**
 * Read the `<script>` from `compileMCXFn`'s compiled artifact instead of a
 * regex over the raw source. The compiled AST's script node carries the exact
 * raw text (for PNG imports / template literals), while `strLoc.script` is the
 * already-transpiled JS body the compiler produced.
 */
export function extractScript(source: string): JsonUiScript | undefined {
  let compiled: ReturnType<typeof compiler.compileMCXFn>;
  try {
    compiled = compiler.compileMCXFn(source);
  } catch {
    return undefined;
  }
  const scriptNode = compiled.raw.find(node => node.name === 'script');
  if (!scriptNode) return undefined;
  const raw = scriptNode.content
    .filter(child => 'data' in child && typeof child.data === 'string')
    .map(child => (child as { data: string }).data)
    .join('')
    .trim();
  if (!raw) return undefined;
  const rawLang = scriptNode.arr['lang'];
  const lang = typeof rawLang === 'string' ? rawLang.toLowerCase() : 'ts';
  const code = compiled.strLoc.script
    .replace(/^\/\/# sourceMappingURL=.*$/gm, '')
    .trim();
  return { raw, code, lang };
}

/** Convert a JSON-serializable value into a Babel expression. */
function valueToExpression(value: unknown): t.Expression {
  if (value === null) return t.nullLiteral();
  if (Array.isArray(value)) {
    return t.arrayExpression(value.map(item => valueToExpression(item)));
  }
  if (typeof value === 'object') {
    const props = Object.entries(value as Record<string, unknown>).map(
      ([key, val]) =>
        t.objectProperty(t.stringLiteral(key), valueToExpression(val)),
    );
    return t.objectExpression(props);
  }
  if (typeof value === 'string') return t.stringLiteral(value);
  if (typeof value === 'number') return t.numericLiteral(value);
  if (typeof value === 'boolean') return t.booleanLiteral(value);
  return t.identifier('undefined');
}

function generateModule(meta: JsonUIRuntimeMeta, script?: JsonUiScript): string {
  const init = valueToExpression({
    availability: meta.availability,
    namespace: meta.namespace,
    root: meta.root,
    ...(meta.target !== undefined ? { target: meta.target } : {}),
    ...(meta.path !== undefined ? { path: meta.path } : {}),
    ...(meta.formTitle !== undefined ? { formTitle: meta.formTitle } : {}),
    files: meta.files,
    document: meta.document,
  });

  const stmts: t.Statement[] = [
    t.importDeclaration(
      [
        t.importSpecifier(
          t.identifier('JSONUIComponent'),
          t.identifier('JSONUIComponent'),
        ),
      ],
      t.stringLiteral('@mbler/mcx-plugin-jsonui/component'),
    ),
    t.variableDeclaration('const', [
      t.variableDeclarator(
        t.identifier('__mcx_jsonui'),
        t.newExpression(t.identifier('JSONUIComponent'), [init]),
      ),
    ]),
    t.exportNamedDeclaration(null, [
      t.exportSpecifier(
        t.identifier('JSONUIComponent'),
        t.identifier('JSONUIComponent'),
      ),
    ]),
    t.exportNamedDeclaration(
      t.variableDeclaration('const', [
        t.variableDeclarator(
          t.identifier('jsonui'),
          t.identifier('__mcx_jsonui'),
        ),
      ]),
      [],
    ),
    t.exportDefaultDeclaration(
      t.objectExpression([
        t.objectProperty(t.identifier('type'), t.stringLiteral('jsonui')),
        t.objectProperty(
          t.identifier('availability'),
          t.stringLiteral(meta.availability),
        ),
        t.objectProperty(
          t.identifier('namespace'),
          t.stringLiteral(meta.namespace),
        ),
        t.objectProperty(t.identifier('root'), t.stringLiteral(meta.root)),
        t.objectProperty(
          t.identifier('target'),
          meta.target !== undefined
            ? t.stringLiteral(meta.target)
            : t.nullLiteral(),
        ),
        t.objectProperty(
          t.identifier('path'),
          meta.path !== undefined ? t.stringLiteral(meta.path) : t.nullLiteral(),
        ),
        t.objectProperty(
          t.identifier('formTitle'),
          meta.formTitle !== undefined
            ? t.stringLiteral(meta.formTitle)
            : t.nullLiteral(),
        ),
        t.objectProperty(
          t.identifier('files'),
          valueToExpression(meta.files),
        ),
        t.objectProperty(
          t.identifier('document'),
          t.memberExpression(
            t.identifier('__mcx_jsonui'),
            t.identifier('document'),
          ),
        ),
        t.objectProperty(
          t.identifier('jsonui'),
          t.identifier('__mcx_jsonui'),
        ),
      ]),
    ),
  ];
  if (script && script.code) {
    const parsed = parseScriptAst(script.code, { sourceType: 'module' });
    stmts.push(...parsed.program.body);
  }

  return (
    generateAst(t.program(stmts, [], 'module'), {
      jsescOption: { quotes: 'single' },
    }).code + '\n'
  );
}

function findJsonUiNode(hook: McxPluginContext): McxTagNode | undefined {
  return hook.nodes.find(
    node =>
      node.name === 'JsonUi' ||
      (node.name === 'Ui' && node.arr['type'] === 'jsonui'),
  ) as McxTagNode | undefined;
}

/**
 * Official JSON UI plugin.
 *
 * The transform is deliberately split in two: `<Ui>` is first compiled into a
 * plain JSON UI document, then an availability adapter decides where that
 * document is attached (raw file, server_form routing, HUD, vanilla override…).
 * Custom adapters can be registered through `options.availabilities`.
 */
export function jsonUiPlugin(options: JsonUIPluginOptions = {}): McxPlugin {
  const registry = createAvailabilityRegistry(options.availabilities);
  const state: JsonUIPluginState = createState(options);
  const uiDir = options.uiDir ?? 'ui';
  const formMarker = options.formMarker ?? 'mbler_ui:';

  const ensureState = (hook: McxPluginContext): void => {
    const resolved =
      options.resourcesDir ?? hook.output.resources ?? state.resourcesDir;
    if (!state.loaded) {
      state.resourcesDir = resolved;
      state.uiDefs = readUiDefs(state.resourcesDir, state.uiDefsPath);
      state.loaded = true;
    } else if (!state.resourcesDir && resolved) {
      state.resourcesDir = resolved;
      state.uiDefs = [
        ...new Set([
          ...readUiDefs(state.resourcesDir, state.uiDefsPath),
          ...state.uiDefs,
        ]),
      ];
    }
  };

  const compile = (hook: McxPluginContext, root: UiNode): string => {
    const script = extractScript(hook.source);
    if (script && /export\s+default\b/.test(script.raw)) {
      hook.error(
        '[jsonui]: <script> must not use `export default` — the jsonui module already exports the document (use named exports)',
      );
    }
    const parts = buildDocument(root, {
      hookId: hook.id,
      ...(options.namespace !== undefined
        ? { namespace: options.namespace }
        : {}),
      ...(script !== undefined ? { script: script.raw } : {}),
    });
    const attrs = parts.attrs;
    const availability =
      stringAttr(attrs, 'availability', 'avail', 'use') ??
      options.availability ??
      'file';
    const adapter = registry.get(availability);
    if (!adapter) {
      hook.error(
        `[jsonui]: unknown availability "${availability}" (available: ${[...registry.keys()].join(', ')})`,
      );
    }
    if (adapter.singleton && state.singletons.has(availability)) {
      hook.error(
        `[jsonui]: availability "${availability}" can only be used once per build (${hook.id})`,
      );
    }
    const target = stringAttr(attrs, 'target');
    if (adapter.requiresTarget && !target) {
      hook.error(
        `[jsonui]: availability "${availability}" requires a target attribute (${hook.id})`,
      );
    }
    ensureState(hook);

    const rawSave = stringAttr(attrs, 'file', 'save');
    const savePath = rawSave ? safeRelativePath(rawSave) : undefined;
    if (rawSave && !savePath) {
      hook.error(`[jsonui]: invalid file/save path: ${rawSave}`);
    }
    const compileContext: JsonUICompileContext = {
      hook,
      root,
      attrs,
      document: parts.document,
      elements: parts.elements,
      rootControls: parts.rootControls,
      rootId: parts.rootId,
      target,
      namespace: parts.namespace,
      availability,
      uiDir,
      formMarker,
      savePath,
    };
    const result = adapter.emit(compileContext, state);

    const files: JsonUIOutputFile[] = [...result.files];
    if (savePath && availability !== 'file') {
      files.push({ path: savePath, content: parts.document });
    } else if (!savePath && options.saveRaw) {
      files.push({
        path: `${uiDir}/${parts.namespace}.raw.json`,
        content: parts.document,
      });
    }

    const written: string[] = [];
    const seen = new Set<string>();
    for (const file of files) {
      if (seen.has(file.path)) continue;
      seen.add(file.path);
      const out = writeJsonFile(state.resourcesDir, file.path, file.content);
      if (out) written.push(out);
    }
    const uiDefs = result.uiDefs ?? files.map(file => file.path);
    for (const entry of uiDefs) {
      if (!state.uiDefs.includes(entry)) state.uiDefs.push(entry);
    }
    if (adapter.singleton) state.singletons.add(availability);

    const meta: JsonUIRuntimeMeta = {
      availability,
      namespace: parts.namespace,
      root: parts.rootId,
      target: result.meta?.target ?? target,
      path: result.meta?.path ?? written[0],
      formTitle: result.meta?.formTitle,
      files: [...new Set([...written, ...uiDefs])],
      document: parts.document,
    };
    return generateModule(meta, script);
  };

  return {
    name: 'mbler-official-jsonui',
    completion: jsonuiCompletion,
    onBuildStart() {
      resetState(state, options);
    },
    onTransform(hook) {
      const node = findJsonUiNode(hook);
      if (!node) return undefined;
      return compile(hook, nodeFromMcx(node));
    },
    onThrow(error, hook) {
      const message = (error as { message?: string })?.message ?? String(error);
      if (!MISSING_SCRIPT_RE.test(message)) return undefined;
      const root = parseUiFromSource(hook.source);
      if (!root) return undefined;
      return compile(hook, root);
    },
    onBuildEnd() {
      flushBuild(state, options);
    },
  };
}
