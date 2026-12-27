<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import { CATEGORY, isGrave, OUTCOME } from './catalog'
import { clock } from './fmt'
import Icon from './Icon.vue'
import Panel from './Panel.vue'
import { vTip } from './tip'
import ViewTag from './ViewTag.vue'

const { t } = useI18n()
const store = useFeedStore()

/** altura fija de fila (2.75rem + 1px de separación): así solo se dibujan filas enteras que caben */
const ROW = 45
const list = ref<HTMLElement>()
const fit = ref(8)
let ro: ResizeObserver | undefined
onMounted(() => {
  ro = new ResizeObserver(([e]) => {
    fit.value = Math.max(1, Math.floor(((e?.contentRect.height ?? 0) + 1) / ROW))
  })
  watch(
    list,
    (el, _o, onCleanup) => {
      if (el) {
        ro!.observe(el)
        onCleanup(() => ro!.unobserve(el))
      }
    },
    { immediate: true, flush: 'post' },
  )
})
onBeforeUnmount(() => ro?.disconnect())
const rows = computed(() => store.filteredLive.slice(0, fit.value))
const state = computed(() => {
  if (store.phase === 'loading') return 'loading'
  if (store.phase === 'error') return 'error'
  if (!store.live.length && store.phase === 'empty') return 'empty'
  if (!rows.value.length) return 'empty'
  return 'ready'
})
const clientLabel = (c: string, n: string | null) => n || c
</script>

<template>
  <Panel
    :title="t('live.title')"
    icon="pulse"
    :state="state"
    :hint="t('live.hint')"
    :rows="5"
    class="min-h-0 flex-1"
  >
    <template #actions>
      <ViewTag />
      <span
        v-if="store.paused"
        class="flex items-center gap-1 rounded-full border border-ink/40 px-2 py-0.5 text-2xs"
        ><Icon name="pause" class="size-3" />{{ t('live.paused') }}</span
      >
    </template>
    <template #empty>
      <template v-if="store.hasFilter && store.live.length">
        <p class="hint">{{ t('live.filterEmpty') }}</p>
        <button class="btn mt-2" @click="store.clearFilters()">{{ t('live.clearFilters') }}</button>
      </template>
      <template v-else>
        <p class="text-sm">{{ t('live.emptyTitle') }}</p>
        <p class="hint mt-1">{{ t('live.emptyBody') }}</p>
      </template>
    </template>

    <ul
      ref="list"
      class="absolute inset-0 space-y-px overflow-hidden"
      :class="store.paused ? 'opacity-75' : ''"
    >
      <li v-for="e in rows" :key="e.query.id" class="row-in h-11">
        <button
          class="row-btn h-full grid-cols-[1.25rem_minmax(0,1fr)_auto] py-1"
          :class="isGrave(e.category, e.sev) ? 'bg-accent/10' : ''"
          :aria-pressed="store.selected === e"
          :aria-label="
            t('live.open', { domain: e.query.domain }) +
            ', ' +
            t('outcome.' + e.query.outcome) +
            ', ' +
            t('cat.' + e.category)
          "
          v-tip="
            t('cat.' + e.category) +
            ' · ' +
            t('outcome.' + e.query.outcome) +
            ' · ' +
            e.query.status
          "
          @click="store.openEvent(e)"
        >
          <Icon
            :name="CATEGORY[e.category].icon"
            class="size-5"
            :style="{ color: CATEGORY[e.category].color }"
          />
          <span class="min-w-0">
            <span
              class="block truncate text-xs"
              :class="e.query.outcome === 'blocked' ? 'text-mint' : 'text-ink'"
              >{{ e.query.domain }}</span
            >
            <span class="text-ink-3 block truncate text-2xs"
              >{{ clientLabel(e.query.client, e.query.clientName) }} · {{ e.query.qtype }}</span
            >
          </span>
          <span class="flex flex-col items-end gap-0.5">
            <Icon
              :name="OUTCOME[e.query.outcome].icon"
              class="size-4"
              :style="{ color: OUTCOME[e.query.outcome].color }"
            />
            <span class="text-ink-3 text-2xs">{{ clock(e.query.time) }}</span>
          </span>
        </button>
      </li>
    </ul>
  </Panel>
</template>
