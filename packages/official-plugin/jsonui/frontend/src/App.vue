<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import JsonInspector from './components/JsonInspector.vue';
import PreviewCanvas from './components/PreviewCanvas.vue';
import ScreenTree from './components/ScreenTree.vue';
import { usePreview } from './usePreview';
import type { Zoom } from './types';

const {
  payload,
  activeId,
  active,
  canvasW,
  canvasH,
  zoom,
  collapsed,
  inspectorOpen,
  status,
  error,
  connected,
  toast,
  select,
  loadScreens,
  toggleDir,
  canvasSize,
  connectEvents,
  currentForm,
  showTags,
  glyphsOf,
  rootPath,
  screens,
  problems,
  warnings,
  jsonText,
} = usePreview();

const screenCount = computed(() => payload.value?.screens.length ?? 0);
const zoomOptions: { value: Zoom; label: string }[] = [
  { value: 'fit', label: 'fit' },
  { value: '1', label: '100%' },
  { value: '2', label: '200%' },
];

function onCanvasSize(event: Event): void {
  canvasSize((event.target as HTMLSelectElement).value);
}
function onZoom(event: Event): void {
  zoom.value = (event.target as HTMLSelectElement).value as Zoom;
}
function reload(): void {
  void loadScreens(true).then(() => toast('reloaded'));
}
function toggleJson(): void {
  inspectorOpen.value = !inspectorOpen.value;
}

let disconnect: (() => void) | undefined;
let onHashChange: (() => void) | undefined;

onMounted(() => {
  void loadScreens(false).catch((e) => (error.value = String(e)));
  onHashChange = () => {
    const id = decodeURIComponent(location.hash.replace(/^#\//, ''));
    if (id && id !== activeId.value) void select(id);
  };
  window.addEventListener('hashchange', onHashChange);
  disconnect = connectEvents();
});
onBeforeUnmount(() => {
  if (onHashChange) window.removeEventListener('hashchange', onHashChange);
  disconnect?.();
});
</script>

<template>
  <div class="app">
    <header class="header">
      <div class="brand">
        <span class="dot" :class="{ offline: !connected }" />JSON UI Preview
      </div>
      <div class="root-path" :title="rootPath">{{ rootPath }}</div>
      <div class="spacer" />
      <label class="control">
        canvas
        <select :value="`${canvasW}x${canvasH}`" @change="onCanvasSize">
          <option value="960x540">960 × 540</option>
          <option value="1280x720">1280 × 720</option>
          <option value="1920x1080">1920 × 1080</option>
          <option value="854x480">854 × 480</option>
        </select>
      </label>
      <label class="control">
        zoom
        <select :value="zoom" @change="onZoom">
          <option v-for="option in zoomOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <button :class="{ primary: showTags }" title="show control tag layer" @click="showTags = !showTags">TAGS</button>
      <button :class="{ primary: inspectorOpen }" @click="toggleJson">JSON</button>
      <button title="reload" @click="reload">⟳</button>
    </header>

    <div class="main">
      <aside class="sidebar">
        <div class="aside-head">
          <span>screens</span><span class="count">{{ screenCount }}</span>
        </div>
        <ScreenTree
          v-if="payload"
          :tree="payload.tree"
          :screens="screens"
          :problems="problems"
          :warnings="warnings"
          :active-id="activeId"
          :collapsed="collapsed"
          @select="select"
          @toggle="toggleDir"
        />
        <div v-else class="empty">{{ error || 'loading…' }}</div>
      </aside>

      <PreviewCanvas
        :screen="active"
        :form="currentForm()"
        :glyphs="glyphsOf()"
        :canvas-w="canvasW"
        :canvas-h="canvasH"
        :zoom="zoom"
        :show-tags="showTags"
      />

      <JsonInspector :open="inspectorOpen" :text="jsonText" />
    </div>

    <div class="status" :class="{ show: status }">{{ status }}</div>
  </div>
</template>

<style scoped>
.app {
  display: grid;
  grid-template-rows: 44px 1fr;
  height: 100%;
}
.header {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
  min-width: 0;
}
.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  letter-spacing: 0.2px;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 8px var(--accent);
}
.dot.offline {
  background: var(--warn);
  box-shadow: 0 0 8px var(--warn);
}
.root-path {
  color: var(--muted);
  font-family: var(--mono);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 34vw;
}
.spacer {
  flex: 1;
}
.control {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font-size: 11px;
}
.main {
  display: grid;
  grid-template-columns: 268px 1fr auto;
  min-height: 0;
}
.sidebar {
  background: var(--panel);
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.aside-head {
  padding: 8px 12px;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
  display: flex;
  justify-content: space-between;
}
.count {
  font-family: var(--mono);
}
.empty {
  padding: 22px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
}
.status {
  position: fixed;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  background: #14342c;
  color: #b9ffe9;
  border: 1px solid #2b6f5e;
  border-radius: 999px;
  padding: 5px 14px;
  font-size: 11px;
  opacity: 0;
  transition: opacity 0.2s ease;
  pointer-events: none;
}
.status.show {
  opacity: 1;
}
</style>
