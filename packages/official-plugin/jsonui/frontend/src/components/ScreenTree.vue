<script setup lang="ts">
import type { DirNode, ScreenMeta, ScreenWarning, TreeNode } from '../types';

const props = defineProps<{
  tree: DirNode;
  screens: ScreenMeta[];
  problems: { relative: string; message: string }[];
  warnings: ScreenWarning[];
  activeId?: string;
  collapsed: Set<string>;
}>();

const emit = defineEmits<{
  select: [id: string];
  toggle: [path: string];
}>();

function isCollapsed(node: DirNode): boolean {
  return props.collapsed.has(node.path);
}

function badge(id: string): ScreenMeta | undefined {
  return props.screens.find((item) => item.id === id);
}

function childNode(node: TreeNode): DirNode {
  return node as DirNode;
}
</script>

<template>
  <div id="tree">
    <template
      v-for="child in tree.children"
      :key="child.kind === 'dir' ? child.path : child.id"
    >
      <template v-if="child.kind === 'dir'">
        <div
          class="node dir"
          :style="{ paddingLeft: `${6}px` }"
          @click="emit('toggle', child.path)"
        >
          <span class="caret">{{ isCollapsed(childNode(child)) ? '▸' : '▾' }}</span>
          <span class="label">{{ child.name }}</span>
        </div>
        <ScreenTree
          v-if="!isCollapsed(childNode(child))"
          :tree="childNode(child)"
          :screens="screens"
          :problems="problems"
          :warnings="warnings"
          :active-id="activeId"
          :collapsed="collapsed"
          @select="emit('select', $event)"
          @toggle="emit('toggle', $event)"
        />
      </template>
      <template v-else>
        <div
          class="node file"
          :class="{ active: activeId === child.id }"
          @click="emit('select', child.id)"
        >
          <span class="caret" />
          <span class="label">{{ child.name }}</span>
          <span
            class="badge"
            :class="{ warn: (badge(child.id)?.warnings ?? 0) > 0 }"
            :title="badge(child.id)?.warnings ? `${badge(child.id)!.warnings} attribute warning(s)` : ''"
          >
            {{ (badge(child.id)?.warnings ?? 0) > 0
              ? `⚠ ${badge(child.id)!.warnings}`
              : (badge(child.id)?.availability ?? '') }}
          </span>
        </div>
      </template>
    </template>

    <div
      v-if="screens.length === 0"
      class="empty"
    >
      No <code>&lt;Ui type="jsonui"&gt;</code> files found.<br>
      Add one and it shows up here instantly.
    </div>
    <div
      v-for="problem in problems"
      :key="problem.relative"
      class="problem"
    >
      {{ problem.relative }}: {{ problem.message }}
    </div>
    <template v-if="warnings.length > 0">
      <div class="warn-head">
        attribute warnings ({{ warnings.length }})
      </div>
      <div
        v-for="(warning, i) in warnings.slice(0, 30)"
        :key="i"
        class="warn-row"
        :title="`${warning.value} — ${warning.message}`"
        @click="emit('select', warning.screen)"
      >
        {{ warning.screen }} · {{ warning.control }}.{{ warning.attribute }}
      </div>
    </template>
  </div>
</template>
