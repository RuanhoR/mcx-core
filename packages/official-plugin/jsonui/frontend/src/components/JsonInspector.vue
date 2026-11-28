<script setup lang="ts">
defineProps<{
  open: boolean;
  text: string;
}>();
</script>

<template>
  <div
    id="inspector"
    :class="{ open }"
  >
    <pre>{{ text }}</pre>
  </div>
</template>
