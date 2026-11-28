<script setup lang="ts">
import { ref, watch } from 'vue';
import type { ScreenDocument, Zoom } from '../types';

type FormButton = string | { text?: string; texture?: string };

const props = defineProps<{
  screen?: ScreenDocument;
  form?: { title: string; text: string; buttons: FormButton[] };
  glyphs?: Map<number, string>;
  canvasW: number;
  canvasH: number;
  zoom: Zoom;
  showTags?: boolean;
}>();

const imageUrl = ref<string>('');

function refresh(): void {
  if (!props.screen) {
    imageUrl.value = '';
    return;
  }
  const params = new URLSearchParams({
    id: props.screen.id,
    w: String(props.canvasW),
    h: String(props.canvasH),
    bg: 'dark',
    scale: '1',
    // SVG embeds real textures; the PNG rasterizer draws flat placeholders.
    format: 'svg',
  });
  if (props.form?.title) params.set('formTitle', props.form.title);
  if (props.form?.text) params.set('formText', props.form.text);
  if (props.form?.buttons?.length) {
    const encoded = props.form.buttons.map(button => {
      if (typeof button === 'string') return button;
      return button.texture ? `${button.text ?? ''}::${button.texture}` : (button.text ?? '');
    });
    params.set('formButtons', encoded.join('|'));
  }
  if (props.showTags) params.set('tags', '1');
  // cache-bust so hot reload always shows the latest server render
  params.set('_', String(Date.now()));
  imageUrl.value = `/api/screenshot?${params.toString()}`;
}

watch(
  () => [props.screen?.id, props.form, props.canvasW, props.canvasH, props.showTags],
  refresh,
  { deep: true },
);
watch(() => props.screen, refresh);
</script>

<template>
  <div class="stage">
    <div class="canvas-wrap">
      <img
        v-if="imageUrl"
        class="canvas"
        :src="imageUrl"
        :style="{ width: `${canvasW}px`, height: `${canvasH}px` }"
        alt="preview"
      />
      <div v-else class="canvas empty-canvas" :style="{ width: `${canvasW}px`, height: `${canvasH}px` }">
        no screen selected
      </div>
    </div>
  </div>
</template>

<style scoped>
.stage {
  overflow: auto;
  display: grid;
  place-items: center;
  padding: 26px;
  min-width: 0;
}
.canvas-wrap {
  position: relative;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
  border-radius: 4px;
  line-height: 0;
}
.canvas {
  display: block;
  background: #141821;
  image-rendering: pixelated;
}
.empty-canvas {
  display: grid;
  place-items: center;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}
</style>
