import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunScript, execESMMethod } from '../src/mcx-component/vm';
import { setGlobalFS } from '../src/state';
import * as nodeFs from 'node:fs';

setGlobalFS(nodeFs);
import {
  MINECRAFT_MOCK,
  MINECRAFT_MOCK_SCOPE,
  createMock,
} from '../src/mcx-component/minecraftMock';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })),
  );
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mcx-vm-'));
  tempDirs.push(dir);
  return dir;
}

async function writeModule(
  dir: string,
  relPath: string,
  content: string,
): Promise<void> {
  const target = join(dir, relPath);
  await mkdir(join(target, '..'), { recursive: true });
  await writeFile(target, content);
}

describe('RunScript: @minecraft/* fallback mock', () => {
  it('should resolve @minecraft/server even when not installed', async () => {
    const dir = await makeTempDir();
    const run = new RunScript(join(dir, 'entry.ts'), 'esm');
    const exports = (await run.run(
      `import { ItemStack, EquipmentSlot } from '@minecraft/server'; exports.value = new ItemStack('xian:test', 1).typeId; exports.slot = EquipmentSlot.Mainhand; exports.world = typeof require('@minecraft/server').world;`,
      execESMMethod.transformCjs,
    )) as Record<string, unknown>;
    expect(exports).toBeDefined();
    expect(exports.slot).toBeDefined();
    expect(exports.world).toBe('function');
  });

  it('should not throw for any @minecraft/* namespace', async () => {
    const dir = await makeTempDir();
    const run = new RunScript(join(dir, 'entry.ts'), 'esm');
    const exports = (await run.run(
      `import { world } from '@minecraft/server-ui'; exports.value = world.foo.bar;`,
      execESMMethod.transformCjs,
    )) as Record<string, unknown>;
    expect(exports.value).toBeDefined();
  });
});

describe('RunScript: nested relative module resolution', () => {
  it('should resolve relative imports against the importing module, not the entry', async () => {
    const dir = await makeTempDir();
    await writeModule(
      dir,
      'a.ts',
      `import { b } from './sub/b'; exports.a = b;`,
    );
    await writeModule(
      dir,
      'sub/b.ts',
      `import { c } from './sub/c'; exports.b = 'b:' + c;`,
    );
    await writeModule(dir, 'sub/sub/c.ts', `exports.c = 'c';`);

    const run = new RunScript(join(dir, 'a.ts'), 'esm');
    const exports = (await run.run(
      `import { a } from './a'; exports.result = a;`,
      execESMMethod.transformCjs,
    )) as Record<string, unknown>;
    expect(exports.result).toBe('b:c');
  });

  it('should resolve nested imports relative to each ts file directory', async () => {
    const dir = await makeTempDir();
    await writeModule(dir, 'config/index.ts', `export * from './gongfa';`);
    await writeModule(
      dir,
      'config/gongfa.ts',
      `export const GONGFA = 'gongfa:' + require('./util').v;`,
    );
    await writeModule(dir, 'config/util.ts', `exports.v = 'util';`);

    const run = new RunScript(join(dir, 'entry.ts'), 'esm');
    const exports = (await run.run(
      `import { GONGFA } from './config/index'; exports.value = GONGFA;`,
      execESMMethod.transformCjs,
    )) as Record<string, unknown>;
    expect(exports.value).toBe('gongfa:util');
  });

  it('should preserve named exports when mixed with export *', async () => {
    const dir = await makeTempDir();
    await writeModule(dir, 'lib/items.ts', `export const ITEM = 'item';`);
    await writeModule(
      dir,
      'config.ts',
      `export * from './lib/items'; export const MY_ENUM = "enum_value";`,
    );

    const run = new RunScript(join(dir, 'entry.ts'), 'esm');
    const exports = (await run.run(
      `import { ITEM, MY_ENUM } from './config'; exports.item = ITEM; exports.enum = MY_ENUM;`,
      execESMMethod.transformCjs,
    )) as Record<string, unknown>;
    expect(exports.item).toBe('item');
    expect(exports.enum).toBe('enum_value');
  });
});

describe('VM runtime error mapping', () => {
  it('maps a thrown runtime error back to the original .mcx line', async () => {
    const dir = await makeTempDir();
    const filePath = join(dir, 'entry.mcx');
    const mcxSource = [
      '<script lang="ts">',
      'const a: number = 1;',
      'function boom() { throw new TypeError("BAD!"); }',
      'boom();',
      'export const x = a;',
      '</script>',
      '<Component><items><item id="x.json">x</item></items></Component>',
    ].join('\n');
    const { compileMCXFn } = await import('../src/compile-mcx/compiler');
    const compiled = compileMCXFn(mcxSource);
    const run = new RunScript(filePath, 'esm');
    try {
      await run.run(compiled.strLoc.script, execESMMethod.transformCjs);
      expect.fail('should throw');
    } catch (err) {
      const loc = (err as { mcxLoc?: { line: number; column: number } }).mcxLoc;
      expect(loc).toBeDefined();
      // The throw lives on .mcx line 3 (`function boom ...`).
      expect(loc!.line).toBe(3);
      expect((err as Error).message).toBe('BAD!');
    }
  });
});

describe('minecraftMock', () => {
  it('should return stubs for arbitrary member access', () => {
    const value = (
      (
        (MINECRAFT_MOCK as Record<string, unknown>).world as Record<
          string,
          unknown
        >
      ).system as Record<string, unknown>
    ).run;
    expect(typeof value).toBe('function');
  });

  it('should be constructible', () => {
    const ItemStack = (MINECRAFT_MOCK as Record<string, unknown>).ItemStack;
    const instance = new (ItemStack as new () => unknown)();
    expect(instance).toBeDefined();
  });

  it('should expose a scope prefix', () => {
    expect(MINECRAFT_MOCK_SCOPE).toBe('@minecraft/');
  });

  it('createMock should return a fresh standalone stub', () => {
    const a = createMock();
    const b = createMock();
    expect(a).not.toBe(b);
    expect((a as { x: unknown }).x).toBeDefined();
  });
});
