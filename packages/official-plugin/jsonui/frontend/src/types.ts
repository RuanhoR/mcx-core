import type { JsonUIValue } from '../../src/types.js';

export interface ScreenMeta {
  id: string;
  relative: string;
  name: string;
  namespace: string;
  rootId: string;
  type: string;
  availability: string;
  target: string | null;
  warnings: number;
}

export interface ScreenWarning {
  screen: string;
  control: string;
  attribute: string;
  value: string;
  message: string;
}

export type FormButton = string | { text?: string; texture?: string };

export interface SimulatedForm {
  title: string;
  text: string;
  buttons: FormButton[];
}

export interface ScreenDocument extends ScreenMeta {
  document: Record<string, JsonUIValue>;
  glyphs?: Record<string, string>;
  textureSizes?: Record<string, [number, number]>;
  form?: SimulatedForm;
}

export type DirNode = {
  kind: 'dir';
  name: string;
  path: string;
  children: TreeNode[];
};

export type TreeNode =
  | DirNode
  | { kind: 'file'; name: string; path: string; id: string };

export interface ScreensPayload {
  root: string;
  canvas: { width: number; height: number };
  screens: ScreenMeta[];
  tree: DirNode;
  problems: { relative: string; message: string }[];
  warnings: ScreenWarning[];
  textures: string[];
  watching: boolean;
}

export type Zoom = 'fit' | '1' | '2';
