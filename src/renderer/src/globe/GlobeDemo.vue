<script setup lang="ts">
/** Página de demo del globo: GlobeView + MockFeed a pantalla completa, con unos controles para probar el contrato. */
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { CategoryId } from '@shared/types'
import { MockFeed } from '../feed/MockFeed'
import GlobeView, { type GlobeFilter } from './GlobeView.vue'

const feed = new MockFeed()
const globe = ref<InstanceType<typeof GlobeView>>()
const filter = reactive<GlobeFilter>({ clients: [], category: null, cc: null })
const paused = ref(false)
const speed = ref(1)
const picked = ref<string | null>(null)
const events = ref(0)
const CATS: CategoryId[] = ['ads', 'tracking', 'malware', 'telemetry', 'other']

let stop = () => {}
onMounted(() => {
  stop = feed.start((e) => {
    events.value++
    globe.value?.pushEvent(e)
  })
})
onBeforeUnmount(() => stop())

function pick(cc: string | null) {
  picked.value = cc
  filter.cc = cc === filter.cc ? null : cc
}
function toggleCat(c: CategoryId) {
  filter.category = filter.category === c ? null : c
}
</script>

<template>
  <div class="fixed inset-0">
    <GlobeView ref="globe" :filter="filter" :paused="paused" :speed="speed" @pick-country="pick" />
    <div class="absolute left-4 top-4 flex flex-col gap-2 font-mono text-xs">
      <div class="font-display text-3xl tracking-wide">
        PI-HOLE GLOBE <span class="text-accent">demo</span>
      </div>
      <div class="opacity-70">
        eventos {{ events }} · sin ubicar {{ globe?.unlocated ?? 0 }} · país {{ filter.cc ?? '—' }}
      </div>
      <div class="flex flex-wrap gap-1">
        <button
          v-for="c in CATS"
          :key="c"
          type="button"
          class="rounded-full border px-2 py-0.5 hover:border-accent"
          :class="filter.category === c ? 'border-accent text-accent' : 'border-ink/30'"
          @click="toggleCat(c)"
        >
          {{ c }}
        </button>
      </div>
      <div class="flex gap-1">
        <button
          type="button"
          class="rounded-full border border-ink/30 px-2 py-0.5"
          @click="paused = !paused"
        >
          {{ paused ? 'reanudar' : 'pausa' }}
        </button>
        <button
          v-for="s in [1, 2, 3]"
          :key="s"
          type="button"
          class="rounded-full border px-2 py-0.5"
          :class="speed === s ? 'border-accent text-accent' : 'border-ink/30'"
          @click="speed = s"
        >
          x{{ s }}
        </button>
        <button
          type="button"
          class="rounded-full border border-ink/30 px-2 py-0.5"
          @click="feed.spikeMalware()"
        >
          pico malware
        </button>
      </div>
    </div>
  </div>
</template>
