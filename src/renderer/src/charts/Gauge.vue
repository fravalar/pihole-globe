<script setup lang="ts">
import { computed } from 'vue'

/** Semicírculo de tramos con aguja: nivel de amenaza (0 a 1). */
const props = defineProps<{ level: number; colors: string[]; label?: string }>()
const n = computed(() => props.colors.length)
const seg = (i: number) => {
  const a0 = Math.PI + (i / n.value) * Math.PI + 0.03
  const a1 = Math.PI + ((i + 1) / n.value) * Math.PI - 0.03
  const p = (a: number, r: number) =>
    `${(50 + Math.cos(a) * r).toFixed(2)} ${(50 + Math.sin(a) * r).toFixed(2)}`
  return `M ${p(a0, 40)} A 40 40 0 0 1 ${p(a1, 40)}`
}
const angle = computed(() => -90 + Math.max(0, Math.min(1, props.level)) * 180)
</script>

<template>
  <svg viewBox="0 0 100 58" class="block size-full" role="img" :aria-label="label">
    <path
      v-for="(c, i) in colors"
      :key="i"
      :d="seg(i)"
      fill="none"
      :stroke="c"
      stroke-width="9"
      stroke-linecap="butt"
      :opacity="level >= i / n ? 1 : 0.22"
      class="transition-opacity duration-500"
    />
    <g
      :style="{ transform: `rotate(${angle}deg)`, transformOrigin: '50px 50px' }"
      class="transition-transform duration-700 ease-out"
    >
      <path d="M50 50 L50 17" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
    </g>
    <circle cx="50" cy="50" r="4" fill="currentColor" />
  </svg>
</template>
