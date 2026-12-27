<script setup lang="ts">
import { computed } from 'vue'
import { vTip } from '../components/tip'

export interface Seg {
  key: string
  value: number
  color: string
  label: string
}

/** Anillo de proporciones. La interacción vive en la leyenda (accesible); el anillo solo informa con tooltips. */
const props = defineProps<{ segs: Seg[]; active?: string | null; label?: string }>()
const total = computed(() => props.segs.reduce((a, s) => a + s.value, 0) || 1)
const arcs = computed(() => {
  let off = 0
  return props.segs.map((s) => {
    const len = (s.value / total.value) * 100
    const a = { ...s, len, off }
    off += len
    return a
  })
})
</script>

<template>
  <svg viewBox="0 0 42 42" class="block size-full -rotate-90" role="img" :aria-label="label">
    <circle
      cx="21"
      cy="21"
      r="15.9155"
      fill="none"
      stroke="currentColor"
      stroke-opacity="0.08"
      stroke-width="5"
    />
    <circle
      v-for="a in arcs"
      :key="a.key"
      cx="21"
      cy="21"
      r="15.9155"
      fill="none"
      :stroke="a.color"
      :stroke-dasharray="`${Math.max(0, a.len - 0.6)} ${100 - Math.max(0, a.len - 0.6)}`"
      :stroke-dashoffset="-a.off"
      class="transition-[stroke-dasharray,opacity,stroke-width] duration-300"
      :opacity="active && active !== a.key ? 0.25 : 1"
      :stroke-width="active === a.key ? 6.5 : 5"
      v-tip="a.label"
    />
  </svg>
</template>
