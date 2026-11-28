import type { JsonUIValue } from './types.js';

/** Variables made available to `{{ expr }}` and `:prop` at compile time. */
export type TemplateVars = Record<string, JsonUIValue>;

/** Parse a JS-ish literal (`'x'`, `"x"`, numbers, arrays, objects, true/false). */
function parseLiteral(raw: string): JsonUIValue | undefined {
  const value = raw.trim();
  try {
    return JSON.parse(value) as JsonUIValue;
  } catch {
    // single quotes / trailing identifiers are not strict JSON
  }
  const single = /^'([^']*)'$/.exec(value);
  if (single) return single[1];
  const bare = /^[A-Za-z_$][\w$]*$/.exec(value);
  if (bare && (value === 'true' || value === 'false')) return value === 'true';
  return undefined;
}

/**
 * Collect `const NAME = <literal>` declarations from a `<script>` block so
 * templates can reference them by name. Only static literals are supported —
 * this is intentionally compile-time only.
 */
export function collectTemplateVars(script: string | undefined): TemplateVars {
  const vars: TemplateVars = {};
  if (!script) return vars;
  const re = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)/g;
  for (const match of script.matchAll(re)) {
    const name = match[1]!;
    const literal = parseLiteral(match[2]!);
    if (literal !== undefined) vars[name] = literal;
  }
  return vars;
}

/** Evaluate a small `{{ expr }}` / `name` lookup against template vars. */
export function evalTemplate(expr: string, vars: TemplateVars): JsonUIValue | undefined {
  const key = expr.trim();
  if (Object.hasOwn(vars, key)) return vars[key];
  const literal = parseLiteral(key);
  return literal;
}

/** Replace every `{{ expr }}` occurrence inside a string. */
export function interpolate(text: string, vars: TemplateVars): string {
  return text.replace(/\{\{([^{}]+)\}\}/g, (_full, expr: string) => {
    const value = evalTemplate(expr, vars);
    if (value === undefined) return '';
    if (Array.isArray(value) || (value && typeof value === 'object')) {
      return JSON.stringify(value);
    }
    return String(value);
  });
}

/** true when a string contains `{{ }}`. */
export function hasTemplate(text: string): boolean {
  return /\{\{[^{}]+\}\}/.test(text);
}
