<script setup lang="ts">
import { computed } from 'vue'

/** Área con línea y retícula mínima (máximo y mitad) a partir de una serie de valores. */
const props = withDefaults(defineProps<{ values: number[]; color?: string; label?: string }>(), {
  color: 'var(--color-ink)',
  label: '',
})
const pts = computed(() => {
  const v = props.values
  const max = Math.max(1, ...v)
  return v.map((y, i) => [(i / Math.max(1, v.length - 1)) * 100, 28 - (y / max) * 26] as const)
})
const line = computed(() => pts.value.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '))
const area = computed(() => `0,30 ${line.value} 100,30`)
</script>

<template>
  <svg
    viewBox="0 0 100 30"
    preserveAspectRatio="none"
    class="block h-full w-full"
    role="img"
    :aria-label="label"
  >
    <line
      x1="0"
      x2="100"
      y1="2"
      y2="2"
      stroke="currentColor"
      stroke-opacity="0.14"
      stroke-width="1"
      stroke-dasharray="2 3"
      vector-effect="non-scaling-stroke"
    />
    <line
      x1="0"
      x2="100"
      y1="15"
      y2="15"
      stroke="currentColor"
      stroke-opacity="0.08"
      stroke-width="1"
      stroke-dasharray="2 3"
      vector-effect="non-scaling-stroke"
    />
    <line
      x1="0"
      x2="100"
      y1="29.5"
      y2="29.5"
      stroke="currentColor"
      stroke-opacity="0.2"
      stroke-width="1"
      vector-effect="non-scaling-stroke"
    />
    <polygon :points="area" :fill="color" opacity="0.16" />
    <polyline
      :points="line"
      fill="none"
      :stroke="color"
      stroke-width="1.5"
      vector-effect="non-scaling-stroke"
      stroke-linejoin="round"
    />
  </svg>
</template>
