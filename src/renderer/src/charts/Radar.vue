<script setup lang="ts">
import { computed } from 'vue'
import Icon from '../components/Icon.vue'
import { vTip } from '../components/tip'

/** Radar de N ejes: valores normalizados al máximo, con un icono en cada vértice. */
const props = defineProps<{
  values: number[]
  icons: string[]
  colors: string[]
  names?: string[]
  color?: string
  label?: string
}>()
const N = computed(() => props.values.length)
const R = 30
const pos = (i: number, k: number) => {
  const a = (i / N.value) * Math.PI * 2 - Math.PI / 2
  return [50 + Math.cos(a) * R * k, 50 + Math.sin(a) * R * k] as const
}
const max = computed(() => Math.max(1, ...props.values))
const poly = computed(() =>
  props.values.map((v, i) => pos(i, 0.08 + 0.92 * (v / max.value)).join(',')).join(' '),
)
const ring = (k: number) => Array.from({ length: N.value }, (_, i) => pos(i, k).join(',')).join(' ')
</script>

<template>
  <svg viewBox="0 0 100 100" class="block size-full" role="img" :aria-label="label">
    <polygon
      v-for="k in [0.34, 0.67, 1]"
      :key="k"
      :points="ring(k)"
      fill="none"
      stroke="currentColor"
      stroke-opacity="0.14"
      stroke-width="0.6"
    />
    <line
      v-for="(_, i) in values"
      :key="i"
      x1="50"
      y1="50"
      :x2="pos(i, 1)[0]"
      :y2="pos(i, 1)[1]"
      stroke="currentColor"
      stroke-opacity="0.14"
      stroke-width="0.6"
    />
    <polygon
      :points="poly"
      :fill="color ?? 'var(--color-ink)'"
      fill-opacity="0.2"
      :stroke="color ?? 'var(--color-ink)'"
      stroke-width="1.2"
      stroke-linejoin="round"
      class="transition-all duration-300"
    />
    <Icon
      v-for="(n, i) in icons"
      :key="n"
      :name="n"
      :x="pos(i, 1.38)[0] - 4.5"
      :y="pos(i, 1.38)[1] - 4.5"
      width="9"
      height="9"
      :style="{ color: colors[i] }"
      v-tip="names?.[i] ? names[i] + ': ' + values[i] : undefined"
    />
  </svg>
</template>
