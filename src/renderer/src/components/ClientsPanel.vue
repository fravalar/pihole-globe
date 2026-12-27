<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MiniSpark from '../charts/MiniSpark.vue'
import { useFeedStore } from '../stores/feed'
import type { ClientSort } from '../stores/clientsContract'
import { CATEGORY } from './catalog'
import { int } from './fmt'
import Icon from './Icon.vue'
import Panel from './Panel.vue'
import { vTip } from './tip'

/**
 * Clientes de la red: quién hace qué. Búsqueda, orden, selección múltiple (clic = única, Ctrl/Mayús o casilla = suma)
 * y navegación por teclado con foco itinerante (una sola parada de tabulador en la lista; flechas entre filas).
 * Los datos salen del store (`clientRows`); aquí solo hay presentación y selección.
 */
const { t, locale } = useI18n()
const store = useFeedStore()

const SORTS: ClientSort[] = ['queries', 'blocked', 'pct', 'recent', 'name']
const expanded = ref(false)
const root = ref<HTMLElement>()

// en pantallas bajas (1366x768) caben menos filas sin tapar LIVE
const low = ref(false)
let mq: MediaQueryList | undefined
const onMq = () => {
  low.value = !!mq?.matches
}
onMounted(() => {
  mq = window.matchMedia('(max-height: 820px)')
  onMq()
  mq.addEventListener('change', onMq)
})
onBeforeUnmount(() => mq?.removeEventListener('change', onMq))
const collapsedCount = computed(() => (low.value ? 3 : 6))

const rows = computed(() => store.clientRows)
const visible = computed(() =>
  expanded.value ? rows.value : rows.value.slice(0, collapsedCount.value),
)
const maxTotal = computed(() => Math.max(1, ...rows.value.map((r) => r.total)))
const canExpand = computed(() => rows.value.length > collapsedCount.value)
const searching = computed(() => store.clientQuery.trim() !== '')
const nSel = computed(() =>
  store.filter.clients.length ? store.selectedClients.length || store.filter.clients.length : 0,
)

const state = computed(() => {
  if (store.phase === 'loading') return 'loading'
  if (store.clientsTotal === 0) return store.phase === 'error' ? 'error' : 'empty'
  return 'ready'
})

// ---- foco itinerante ----
const focusedKey = ref<string | null>(null)
const tabKey = computed(() =>
  visible.value.some((r) => r.key === focusedKey.value) ? focusedKey.value : visible.value[0]?.key,
)

function mains(): HTMLElement[] {
  return [...(root.value?.querySelectorAll<HTMLElement>('[data-main]') ?? [])]
}
function onListKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement
  if (!el.matches('[data-main]')) return
  const list = mains()
  const i = list.indexOf(el)
  let to = -1
  if (e.key === 'ArrowDown') to = Math.min(list.length - 1, i + 1)
  else if (e.key === 'ArrowUp') to = i - 1
  else if (e.key === 'Home') to = 0
  else if (e.key === 'End') to = list.length - 1
  else return
  e.preventDefault()
  if (to < 0) document.getElementById('clients-search')?.focus()
  else list[to]?.focus()
}

// ---- selección ----
// Intro/Espacio con Ctrl o Mayús suman: el clic sintético del teclado no siempre trae los modificadores.
let kbAdd = false
function onMainKey(e: KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ' ') kbAdd = e.ctrlKey || e.metaKey || e.shiftKey
}
function pick(e: MouseEvent, ip: string) {
  store.toggleClient(ip, e.ctrlKey || e.metaKey || e.shiftKey || kbAdd)
  kbAdd = false
}

function onSearchKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (store.clientQuery) {
      store.clientQuery = ''
      e.stopPropagation()
    } else (e.target as HTMLElement).blur()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    mains()[0]?.focus()
  }
}
function clearSearch() {
  store.clientQuery = ''
  void nextTick(() => document.getElementById('clients-search')?.focus())
}
const toggleDir = () => {
  store.clientSortDir = store.clientSortDir === 'desc' ? 'asc' : 'desc'
}
const toggleExpanded = () => {
  expanded.value = !expanded.value
}

const secondary = (r: (typeof rows.value)[number]) =>
  [r.name ? r.ip : '', r.vendor ?? ''].filter(Boolean).join(' · ')
const rowLabel = (r: (typeof rows.value)[number]) =>
  [
    r.label,
    r.active ? t('clients.active') : t('clients.idle'),
    t('clients.queries', { n: int(r.total, locale.value) }),
    t('clients.blocked', { n: int(r.blocked, locale.value) }),
    t('clients.pctBlocked', { p: Math.round(r.pct) }),
  ].join(', ')
const rowTip = (r: (typeof rows.value)[number]) =>
  r.selected ? t('clients.unfilter', { name: r.label }) : t('clients.filter', { name: r.label })
</script>

<template>
  <Panel
    :title="t('clients.title')"
    icon="monitor"
    :state="state"
    :hint="t('clients.hint')"
    :empty-text="t('clients.empty')"
    :rows="4"
    :class="expanded ? 'flex-[3_1_0%]' : 'flex-none'"
  >
    <template #actions>
      <button
        v-if="nSel"
        class="chip h-6 gap-1 px-2 text-2xs"
        v-tip="t('plural.selected', nSel) + ' · ' + t('clients.clearSelection')"
        :aria-label="t('clients.clearSelection') + ', ' + t('plural.selected', nSel)"
        @click="store.clearClients()"
      >
        <span aria-hidden="true">{{ nSel }}</span><Icon name="close" class="size-3" />
      </button>
      <span v-else class="text-ink-3 text-2xs"
        ><span aria-hidden="true">{{ store.clientsTotal }}</span
        ><span class="sr-only">{{ t('plural.clients', store.clientsTotal) }}</span></span
      >
    </template>

    <div ref="root" class="flex flex-col gap-2" :class="expanded ? 'absolute inset-0' : ''">
      <!-- búsqueda y orden: con un solo cliente no aportan -->
      <div v-if="store.clientsTotal > 1" class="flex flex-col gap-1.5">
        <div class="relative">
          <label for="clients-search" class="sr-only">{{ t('clients.search') }}</label>
          <Icon
            name="search"
            class="text-ink-3 pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
          />
          <input
            id="clients-search"
            v-model="store.clientQuery"
            type="search"
            autocomplete="off"
            spellcheck="false"
            :placeholder="t('clients.searchPh')"
            class="border-line bg-ground focus:border-ink placeholder:text-ink-3 h-8 w-full rounded-md border pr-8 pl-8 text-xs"
            @keydown="onSearchKey"
          />
          <button
            v-if="searching"
            type="button"
            class="ico-mini absolute top-1/2 right-1 -translate-y-1/2"
            :aria-label="t('clients.searchClear')"
            v-tip="t('clients.searchClear')"
            @click="clearSearch"
          >
            <Icon name="close" class="size-3.5" />
          </button>
        </div>
        <div class="flex items-center gap-1.5">
          <label for="clients-sort" class="text-ink-3 text-2xs">{{ t('clients.sortBy') }}</label>
          <select
            id="clients-sort"
            v-model="store.clientSort"
            class="border-line bg-ground focus:border-ink h-7 min-w-0 flex-1 rounded-md border px-1.5 text-xs"
          >
            <option v-for="s in SORTS" :key="s" :value="s">{{ t('clients.sort.' + s) }}</option>
          </select>
          <button
            type="button"
            class="ico-mini border-line h-7 w-7 border"
            :aria-label="
              store.clientSortDir === 'desc' ? t('clients.dirDesc') : t('clients.dirAsc')
            "
            v-tip="store.clientSortDir === 'desc' ? t('clients.dirDesc') : t('clients.dirAsc')"
            @click="toggleDir"
          >
            <Icon :name="store.clientSortDir === 'desc' ? 'sortDesc' : 'sortAsc'" class="size-4" />
          </button>
        </div>
      </div>

      <p id="clients-keys" class="sr-only">{{ t('clients.keys') }}</p>

      <!-- sin resultados de búsqueda -->
      <div v-if="!rows.length" class="py-3 text-center" role="status">
        <p class="text-ink-2 text-xs">
          {{ t('clients.noResults', { q: store.clientQuery.trim() }) }}
        </p>
        <button class="btn mt-2" @click="clearSearch">{{ t('clients.clearSearch') }}</button>
      </div>

      <ul
        v-else
        class="clist -mx-1 flex min-h-0 flex-col gap-0.5 px-1 py-0.5"
        :class="expanded ? 'clist-long flex-1 overflow-y-auto' : ''"
        :aria-label="t('clients.list')"
        aria-describedby="clients-keys"
        @keydown="onListKey"
      >
        <li
          v-for="c in visible"
          :key="c.key"
          class="crow grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-1.5 rounded-md border px-1 py-0.5 transition-colors duration-150"
          :class="c.selected ? 'border-ink/35 bg-ink/10' : 'hover:bg-ink/5 border-transparent'"
        >
          <!-- casilla (suma) y detalle -->
          <div class="flex flex-col items-center justify-between">
            <label class="grid size-6 cursor-pointer place-items-center">
              <input
                type="checkbox"
                class="chk"
                :checked="c.selected"
                :tabindex="c.key === tabKey ? 0 : -1"
                :aria-label="t('clients.check', { name: c.label })"
                @change="store.toggleClient(c.ip, true)"
              />
            </label>
            <button
              type="button"
              class="ico-mini"
              :tabindex="c.key === tabKey ? 0 : -1"
              :aria-label="t('clients.info', { name: c.label })"
              aria-controls="client-drawer"
              :aria-expanded="store.openedClient === c.ip"
              :class="store.openedClient === c.ip ? 'border-ink bg-ink/15 border' : ''"
              v-tip="t('clients.info', { name: c.label })"
              @click="store.openClient(store.openedClient === c.ip ? null : c.ip)"
            >
              <Icon name="info" class="size-4" />
            </button>
          </div>

          <button
            type="button"
            data-main
            class="row-btn focus-visible:outline-offset-[-2px] grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 px-1 py-0.5"
            :tabindex="c.key === tabKey ? 0 : -1"
            :aria-pressed="c.selected"
            :aria-label="rowLabel(c)"
            v-tip="rowTip(c)"
            @focus="focusedKey = c.key"
            @keydown="onMainKey"
            @click="pick($event, c.ip)"
          >
            <span class="flex min-w-0 items-center gap-1.5 text-xs leading-4">
              <i
                class="size-1.5 shrink-0 rounded-full border"
                :class="c.active ? 'bg-ink border-ink' : 'border-ink-3'"
                aria-hidden="true"
              />
              <span class="truncate">{{ c.label }}</span>
            </span>
            <span class="text-ink text-xs leading-4">{{ int(c.total, locale) }}</span>

            <span class="text-ink-3 min-w-0 truncate text-2xs leading-4">{{ secondary(c) }}</span>
            <span class="text-ink-2 flex items-center justify-end gap-1.5 text-2xs">
              <Icon
                v-if="c.topCategory"
                :name="CATEGORY[c.topCategory].icon"
                class="size-3.5"
                :style="{ color: CATEGORY[c.topCategory].color }"
                v-tip="t('clients.topCat', { name: t('cat.' + c.topCategory) })"
              />
              <span class="text-mint">{{ Math.round(c.pct) }}%</span>
            </span>

            <!-- la barra es el total del cliente; la parte menta, lo bloqueado -->
            <span class="col-span-2 flex items-center gap-2" aria-hidden="true">
              <span class="bg-ink/10 flex h-1.5 min-w-0 flex-1 overflow-hidden rounded-full">
                <span
                  class="bg-ink/45 flex h-full overflow-hidden rounded-full transition-[width] duration-200"
                  :style="{ width: (c.total / maxTotal) * 100 + '%' }"
                  ><span class="bg-mint block h-full" :style="{ width: c.pct + '%' }"
                /></span>
              </span>
              <span class="text-ink-2 h-3 w-11 shrink-0"><MiniSpark :values="c.spark" /></span>
            </span>
          </button>
        </li>
      </ul>

      <p v-if="store.clientsTotal === 1" class="hint">{{ t('clients.single') }}</p>

      <button
        v-if="canExpand || expanded"
        type="button"
        class="btn h-8 min-h-8 w-full shrink-0 text-2xs"
        :aria-expanded="expanded"
        @click="toggleExpanded"
      >
        <Icon :name="expanded ? 'chevronUp' : 'chevronDown'" class="size-3.5" />{{
          expanded ? t('clients.showLess') : t('clients.showAll', { n: rows.length })
        }}
      </button>
    </div>
  </Panel>
</template>
