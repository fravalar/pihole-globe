<script setup lang="ts">
import { computed } from 'vue'

/**
 * Línea mínima (sin retícula ni área) para filas densas: la forma de la actividad reciente.
 * Sin datos o plana, dibuja una línea base tenue en lugar de inventar una forma.
 */
const props = withDefaults(defineProps<{ values: number[]; color?: string; label?: string }>(), {
  color: 'var(--color-ink-2)',
  label: '',
})
const max = computed(() => Math.max(0, ...props.values))
const line = computed(() => {
  const v = props.values
  if (v.length < 2 || max.value === 0) return ''
  return v
    .map(
      (y, i) =>
        `${((i / (v.length - 1)) * 100).toFixed(1)},${(13 - (y / max.value) * 12).toFixed(1)}`,
    )
    .join(' ')
})
</script>

<template>
  <svg
    viewBox="0 0 100 14"
    preserveAspectRatio="none"
    class="block h-full w-full"
    :role="label ? 'img' : undefined"
    :aria-label="label || undefined"
    :aria-hidden="label ? undefined : true"
  >
    <line
      x1="0"
      x2="100"
      y1="13.5"
      y2="13.5"
      stroke="currentColor"
      stroke-opacity="0.22"
      stroke-width="1"
      vector-effect="non-scaling-stroke"
    />
    <polyline
      v-if="line"
      :points="line"
      fill="none"
      :stroke="color"
      stroke-width="1.5"
      vector-effect="non-scaling-stroke"
      stroke-linejoin="round"
      stroke-linecap="round"
    />
  </svg>
</template>
