<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Donut from '../charts/Donut.vue'
import { useFeedStore } from '../stores/feed'
import { CATEGORIES } from './catalog'
import { int } from './fmt'
import Icon from './Icon.vue'
import Panel from './Panel.vue'
import { vTip } from './tip'

/** Reparto por categoría. La leyenda es el control (filtra el globo); el anillo solo informa. */
const { t, locale } = useI18n()
const store = useFeedStore()

const total = computed(() => CATEGORIES.reduce((a, c) => a + store.catCounts[c.id], 0))
const segs = computed(() => CATEGORIES.map((c) => ({ key: c.id, value: store.catCounts[c.id], color: c.color, label: t('cat.' + c.id) + ': ' + store.catCounts[c.id] })))
const state = computed(() => {
  if (store.phase === 'loading') return 'loading'
  if (!total.value) return store.phase === 'error' ? 'error' : 'empty'
  return 'ready'
})
</script>

<template>
  <Panel :title="t('categories.title')" icon="other" :state="state" :hint="t('categories.hint')" :empty-text="t('categories.empty')" :rows="4">
    <div class="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3">
      <div class="relative">
        <Donut :segs="segs" :active="store.filter.category" :label="t('categories.ring')" />
        <span class="fig pointer-events-none absolute inset-0 grid place-items-center text-2xl">{{ int(total, locale) }}</span>
      </div>
      <ul class="space-y-px">
        <li v-for="c in CATEGORIES" :key="c.id">
          <button
            class="row-btn grid-cols-[1.25rem_minmax(0,1fr)_auto] py-0.5 text-xs" :class="store.filter.category && store.filter.category !== c.id ? 'opacity-45' : ''"
            :aria-pressed="store.filter.category === c.id"
            :aria-label="(store.filter.category === c.id ? t('categories.unfilter', { name: t('cat.' + c.id) }) : t('categories.filter', { name: t('cat.' + c.id) })) + ', ' + store.catCounts[c.id]"
            v-tip="(store.filter.category === c.id ? t('categories.unfilter', { name: t('cat.' + c.id) }) : t('categories.filter', { name: t('cat.' + c.id) }))"
            @click="store.toggleCategory(c.id)"
          >
            <Icon :name="c.icon" class="size-[18px]" :style="{ color: c.color }" />
            <span class="truncate">{{ t('cat.' + c.id) }}</span>
            <span class="text-ink-2">{{ int(store.catCounts[c.id], locale) }}</span>
          </button>
        </li>
      </ul>
    </div>
  </Panel>
</template>
