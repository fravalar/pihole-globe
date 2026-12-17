<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import { int } from './fmt'
import Panel from './Panel.vue'
import { vTip } from './tip'

/** Ranking de clientes de la LAN (IP + hostname). Pulsar uno filtra el globo por ese cliente. */
const { t, locale } = useI18n()
const store = useFeedStore()

const rows = computed(() => {
  const list = store.clients.slice(0, 6)
  const max = Math.max(1, ...list.map((c) => c.total))
  return list.map((c) => ({ ...c, label: c.name || c.ip, w: (c.total / max) * 100, bw: c.total ? (c.blocked / c.total) * 100 : 0 }))
})
const state = computed(() => {
  if (store.phase === 'loading') return 'loading'
  if (!rows.value.length) return store.phase === 'error' ? 'error' : 'empty'
  return 'ready'
})
</script>

<template>
  <Panel :title="t('clients.title')" icon="monitor" :state="state" :hint="t('clients.hint')" :empty-text="t('clients.empty')" :rows="4">
    <ul class="space-y-0.5">
      <li v-for="c in rows" :key="c.ip">
        <button
          class="row-btn grid-cols-[minmax(0,1fr)_auto] gap-y-1 py-1"
          :class="store.filter.client && store.filter.client !== c.ip ? 'opacity-45' : ''"
          :aria-pressed="store.filter.client === c.ip"
          :aria-label="(store.filter.client === c.ip ? t('clients.unfilter', { name: c.label }) : t('clients.filter', { name: c.label })) + ', ' + t('clients.queries', { n: c.total }) + ', ' + t('clients.blocked', { n: c.blocked })"
          v-tip="(c.name ? c.ip + ' · ' : '') + t('clients.queries', { n: int(c.total, locale) }) + ' · ' + t('clients.blocked', { n: int(c.blocked, locale) })"
          @click="store.toggleClient(c.ip)"
        >
          <span class="min-w-0 truncate text-xs">{{ c.label }}<span v-if="c.name" class="text-ink-3 ml-1.5 text-2xs">{{ c.ip }}</span></span>
          <span class="text-ink-2 text-xs">{{ int(c.total, locale) }}</span>
          <!-- la barra es el total del cliente; la parte menta, lo bloqueado -->
          <span class="col-span-2 flex h-1.5 overflow-hidden rounded-full bg-ink/10" aria-hidden="true">
            <span class="flex h-full overflow-hidden rounded-full bg-ink/45 transition-[width] duration-200" :style="{ width: c.w + '%' }"><span class="bg-mint block h-full" :style="{ width: c.bw + '%' }" /></span>
          </span>
        </button>
      </li>
    </ul>
  </Panel>
</template>
