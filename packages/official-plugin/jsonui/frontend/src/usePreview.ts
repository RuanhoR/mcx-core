import { computed, ref } from 'vue';
import { fetchScreen, fetchScreens } from './api';
import { glyphsOf } from './paint';
import type { ScreensPayload, ScreenDocument, FormButton, Zoom } from './types';

const payload = ref<ScreensPayload>();
const activeId = ref<string>();
const active = ref<ScreenDocument>();
const canvasW = ref(960);
const canvasH = ref(540);
const zoom = ref<Zoom>('fit');
const collapsed = ref(new Set<string>());
const inspectorOpen = ref(false);
const status = ref('');
const error = ref('');
const connected = ref(false);
const formTitle = ref('');
const formText = ref('');
const formButtons = ref<FormButton[]>([]);
const showTags = ref(false);

let toastTimer: number | undefined;
function toast(message: string): void {
  status.value = message;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (status.value = ''), 1400);
}

async function select(id: string): Promise<void> {
  activeId.value = id;
  if (location.hash !== `#/${id}`) history.replaceState(null, '', `#/${id}`);
  const screen = await fetchScreen(id);
  active.value = screen;
  if (screen.form) {
    formTitle.value = screen.form.title;
    formText.value = screen.form.text;
    formButtons.value = [...screen.form.buttons];
  }
}

function currentForm() {
  return {
    title: formTitle.value,
    text: formText.value,
    buttons: formButtons.value,
  };
}

async function loadScreens(keepSelection: boolean): Promise<void> {
  error.value = '';
  const first = payload.value === undefined;
  const next = await fetchScreens();
  payload.value = next;
  if (first) {
    if (next.canvas.width > 0) canvasW.value = next.canvas.width;
    if (next.canvas.height > 0) canvasH.value = next.canvas.height;
  }
  const fromHash = decodeURIComponent(location.hash.replace(/^#\//, ''));
  const wanted =
    (keepSelection ? activeId.value : undefined) ??
    (next.screens.some((item) => item.id === fromHash) ? fromHash : undefined) ??
    next.screens[0]?.id;
  if (wanted) {
    await select(wanted);
  } else {
    active.value = undefined;
    activeId.value = undefined;
  }
}

function toggleDir(path: string): void {
  const next = new Set(collapsed.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  collapsed.value = next;
}

function canvasSize(value: string): void {
  const [w, h] = value.split('x');
  canvasW.value = Number.parseInt(w ?? '960', 10);
  canvasH.value = Number.parseInt(h ?? '540', 10);
}

/** Open the SSE channel. Returns a disposer. Reconnects automatically (EventSource). */
function connectEvents(): () => void {
  if (typeof EventSource === 'undefined') return () => undefined;
  const source = new EventSource('/events');
  source.addEventListener('open', () => (connected.value = true));
  source.addEventListener('error', () => (connected.value = false));
  source.addEventListener('reload', () => {
    void loadScreens(true)
      .then(() => toast('hot reload'))
      .catch((e) => (error.value = String(e)));
  });
  return () => {
    source.close();
    connected.value = false;
  };
}

export function usePreview() {
  return {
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
    formTitle,
    formText,
    formButtons,
    showTags,
    currentForm,
    glyphsOf: () => glyphsOf(active.value),
    rootPath: computed(() => payload.value?.root ?? ''),
    screens: computed(() => payload.value?.screens ?? []),
    problems: computed(() => payload.value?.problems ?? []),
    warnings: computed(() => payload.value?.warnings ?? []),
    jsonText: computed(() => JSON.stringify(active.value?.document ?? {}, null, 2)),
  };
}
