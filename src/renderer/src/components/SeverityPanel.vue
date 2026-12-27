<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import { SEV_COLOR } from './catalog'
import { int } from './fmt'
import Panel from './Panel.vue'
import { vTip } from './tip'
import ViewTag from './ViewTag.vue'
import type { Sev } from '@shared/types'

/** Severidad 1..4: el nivel se lee por el número de barras, el color solo refuerza (alta y crítica usan el acento). */
const { t, locale } = useI18n()
const store = useFeedStore()

const SEVS: Sev[] = [1, 2, 3, 4]
const total = computed(() => store.viewSevCounts.reduce((a, b) => a + b, 0))
const state = computed(() =>
  store.phase === 'loading' ? 'loading' : store.phase === 'error' ? 'error' : 'ready',
)
</script>

<template>
  <Panel :title="t('sev.title')" icon="shield" :state="state" :rows="2">
    <template #actions><ViewTag compact /></template>
    <ul class="grid grid-cols-4 gap-1.5">
      <li
        v-for="s in SEVS"
        :key="s"
        class="text-center"
        v-tip="t('sev.s' + s) + ': ' + store.viewSevCounts[s - 1]! + ' ' + t('sev.total')"
      >
        <span class="inline-flex h-4 items-end gap-0.5" aria-hidden="true">
          <i
            v-for="n in 4"
            :key="n"
            class="w-1 rounded-sm"
            :style="{
              height: 4 + n * 3 + 'px',
              background: n <= s ? SEV_COLOR[s] : 'currentColor',
              opacity: n <= s ? 1 : 0.18,
            }"
          />
        </span>
        <p
          class="fig text-2xl"
          :style="{ color: s >= 3 && store.viewSevCounts[s - 1]! > 0 ? SEV_COLOR[s] : undefined }"
        >
          {{ int(store.viewSevCounts[s - 1]!, locale) }}
        </p>
        <p class="text-ink-2 text-2xs">{{ t('sev.s' + s) }}</p>
      </li>
    </ul>
    <span class="sr-only">{{ total }} {{ t('sev.total') }}</span>
  </Panel>
</template>
