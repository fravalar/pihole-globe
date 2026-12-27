<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import { int } from './fmt'
import Panel from './Panel.vue'
import { vTip } from './tip'
import ViewTag from './ViewTag.vue'

/** Top de dominios con selector bloqueados / permitidos (en pantallas bajas no caben los dos a la vez). */
const { t, locale } = useI18n()
const store = useFeedStore()
const mode = ref<'blocked' | 'allowed'>('blocked')

const list = computed(() =>
  (mode.value === 'blocked' ? store.viewTopBlocked : store.viewTopAllowed).slice(0, 6),
)
const max = computed(() => Math.max(1, ...list.value.map((d) => d.count)))
const state = computed(() => {
  if (store.phase === 'loading') return 'loading'
  if (!list.value.length) return store.phase === 'error' ? 'error' : 'empty'
  return 'ready'
})
</script>

<template>
  <Panel
    :title="t('top.title')"
    icon="shieldok"
    :state="state"
    :empty-text="
      store.filter.clients.length
        ? t('filters.noData')
        : mode === 'blocked'
          ? t('top.emptyBlocked')
          : t('top.emptyAllowed')
    "
    :rows="5"
  >
    <template #actions>
      <ViewTag compact />
      <div class="flex gap-1" role="group" :aria-label="t('top.title')">
        <button
          v-for="m in ['blocked', 'allowed'] as const"
          :key="m"
          class="chip h-6 px-2 text-2xs"
          :style="{ '--c': m === 'blocked' ? 'var(--color-mint)' : 'var(--color-ink)' }"
          :aria-pressed="mode === m"
          @click="mode = m"
        >
          {{ t('top.' + m) }}
        </button>
      </div>
    </template>
    <ol class="space-y-0.5">
      <li
        v-for="(d, i) in list"
        :key="d.domain"
        class="grid h-6 grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-2 px-1.5"
        v-tip="d.domain + ' · ' + t('top.count', { n: int(d.count, locale) })"
      >
        <span class="text-ink-3 text-2xs">{{ i + 1 }}</span>
        <span class="relative min-w-0">
          <span
            class="absolute inset-y-0 left-0 rounded-sm"
            :class="mode === 'blocked' ? 'bg-mint/20' : 'bg-ink/15'"
            :style="{ width: (d.count / max) * 100 + '%' }"
            aria-hidden="true"
          />
          <span
            class="relative block truncate px-1 text-xs"
            :class="mode === 'blocked' ? 'text-mint' : 'text-ink'"
            >{{ d.domain }}</span
          >
        </span>
        <span class="text-ink-2 text-xs">{{ int(d.count, locale) }}</span>
      </li>
    </ol>
  </Panel>
</template>
