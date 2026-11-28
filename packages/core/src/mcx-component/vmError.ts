import {
  TraceMap,
  originalPositionFor,
  type TraceMap as TraceMapType,
} from '@jridgewell/trace-mapping';
import { remapScriptLoc, type Loc } from '../compile-mcx/compiler';

/** Rich location information attached to VM errors for upper layers. */
export interface VmErrorLocation {
  /** 1-based line in the original .mcx file */
  line: number;
  /** 0-based column in the original .mcx file */
  column: number;
  /** generated CJS position before mapping (for debugging) */
  generated: Loc;
  /** position in the transpiled script before .mcx remap */
  script: Loc;
}

export interface VmError extends Error {
  mcxLoc?: VmErrorLocation;
}

const STACK_FRAME = /(?:at\s+[^\n(]*\()?([^\s()]+):(\d+):(\d+)\)?/g;

/**
 * Extract the first stack frame that points at a generated script file. V8
 * uses 1-based lines and columns; `Loc` is 1-based line / 0-based column.
 */
export function firstStackLoc(stack: string | undefined, fileName: string): Loc | undefined {
  if (!stack) return undefined;
  for (const match of stack.matchAll(STACK_FRAME)) {
    const file = match[1] ?? '';
    if (file !== fileName && !fileName.endsWith(file)) continue;
    const line = Number(match[2]);
    const column = Number(match[3]);
    if (Number.isFinite(line) && Number.isFinite(column)) {
      return { line, column: Math.max(0, column - 1) };
    }
  }
  return undefined;
}

/**
 * Map a generated-CJS position back to an original .mcx position:
 *   CJS --babel map--> transpiled script --remapScriptLoc--> .mcx
 */
export function mapVmLoc(
  generated: Loc,
  map: unknown,
  scriptCode: string,
): Loc | undefined {
  if (!map) return undefined;
  try {
    const trace = new TraceMap(map as ConstructorParameters<typeof TraceMapType>[0]);
    const script = originalPositionFor(trace, {
      line: generated.line,
      column: generated.column,
    });
    if (script.line == null || script.column == null) return undefined;
    return remapScriptLoc(scriptCode, {
      line: script.line,
      column: script.column,
    });
  } catch {
    return undefined;
  }
}

/** Attach a mapped .mcx location to an error thrown while running a script. */
/** Errors thrown inside a vm context come from another realm, so `instanceof Error` fails. */
function asError(err: unknown): Error {
  if (
    err &&
    typeof (err as Error).message === 'string' &&
    typeof (err as Error).stack === 'string'
  ) {
    return err as Error;
  }
  return new Error(String(err));
}

export function attachVmErrorLocation(
  err: unknown,
  fileName: string,
  generatedStack: string | undefined,
  map: unknown,
  scriptCode: string,
): VmError {
  const error = asError(err) as VmError;
  error.message = (err as Error)?.message ?? String(err);
  const generated = firstStackLoc(generatedStack, fileName);
  if (generated) {
    const mapped = mapVmLoc(generated, map, scriptCode);
    if (mapped) {
      error.mcxLoc = {
        line: mapped.line,
        column: mapped.column,
        generated,
        script: generated,
      };
    }
  }
  return error;
}
