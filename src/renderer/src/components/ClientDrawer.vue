<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Spark from '../charts/Spark.vue'
import { useFeedStore } from '../stores/feed'
import type { ClientDetail } from '../stores/clientsContract'
import { CATEGORIES, CATEGORY, OUTCOME, SEV_COLOR } from './catalog'
import { clock, countryName, dateOnly, dateTime, int, relTime } from './fmt'
import Icon from './Icon.vue'
import { vTip } from './tip'

/**
 * Cajón de detalle de un cliente, desde el borde izquierdo (junto a la lista que lo abre; el de consulta/país
 * entra por la derecha, así pueden convivir). No empuja el layout. Solo muestra lo que el Pi-hole sabe: los
 * campos que no da se omiten, no se rellenan con guiones ni con "desconocido".
 */
const { t, locale } = useI18n()
const store = useFeedStore()

const detail = computed(() => (store.openedClient ? store.clientDetail(store.openedClient) : null))
const open = computed(() => !!detail.value)
// durante la animación de cierre se conserva el último contenido
const shown = ref<ClientDetail | null>(null)
watch(
  detail,
  (d) => {
    if (d) shown.value = d
  },
  { immediate: true },
)

const row = computed(() => shown.value?.row)
const root = ref<HTMLElement>()
const closeBtn = ref<HTMLButtonElement>()
let opener: HTMLElement | null = null
watch(open, async (o) => {
  if (o) {
    opener = document.activeElement as HTMLElement | null
    await nextTick()
    closeBtn.value?.focus()
  } else if (opener?.isConnected) {
    opener.focus()
    opener = null
  }
})

const ips = computed(() =>
  row.value?.ips?.length ? row.value.ips : row.value ? [row.value.ip] : [],
)
const hasSession = computed(() => (row.value?.live ?? 0) > 0)
const catTotal = computed(() => (shown.value?.cats ?? []).reduce((a, b) => a + b, 0))
const cats = computed(() =>
  CATEGORIES.map((c, i) => ({ ...c, n: shown.value?.cats[i] ?? 0 })).filter((c) => c.n > 0),
)
const sevTotal = computed(() => (shown.value?.sev ?? []).reduce((a, b) => a + b, 0))
const maxDom = computed(() => Math.max(1, ...(shown.value?.domains.map((d) => d.n) ?? [1])))
const maxQ = computed(() => Math.max(1, ...(shown.value?.qtypes.map((q) => q.n) ?? [1])))
const maxCc = computed(() => Math.max(1, ...(shown.value?.countries.map((c) => c.n) ?? [1])))
const isSelected = computed(() => !!row.value?.selected)

function toggleSelect() {
  const r = row.value
  if (!r) return
  store.toggleClient(r.ip, r.selected)
}
</script>

<template>
  <aside
    id="client-drawer"
    ref="root"
    class="border-line bg-ground absolute top-14 bottom-0 left-0 z-30 w-[min(20rem,100%)] overflow-y-auto border-r transition-transform duration-200 ease-out"
    :class="open ? 'translate-x-0' : 'pointer-events-none -translate-x-full'"
    :inert="!open || undefined"
    :aria-label="row ? t('client.aria', { name: row.label }) : t('client.title')"
  >
    <div v-if="row && shown" class="flex flex-col gap-4 p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="font-display text-3xl leading-none break-words">{{ row.label }}</h2>
          <p v-if="row.name" class="text-ink-2 mt-1.5 truncate text-xs">{{ row.ip }}</p>
          <p v-if="row.active" class="text-ink-2 mt-1.5 flex items-center gap-1.5 text-xs">
            <i
              class="bg-ink border-ink size-1.5 shrink-0 rounded-full border"
              aria-hidden="true"
            />{{ t('client.activeNow') }}
          </p>
        </div>
        <button
          ref="closeBtn"
          class="btn-ico"
          :aria-label="t('drawer.close')"
          v-tip="t('drawer.close')"
          @click="store.openClient(null)"
        >
          <Icon name="close" class="size-4" />
        </button>
      </div>

      <button type="button" class="btn w-full" :aria-pressed="isSelected" @click="toggleSelect">
        <Icon name="filter" class="size-4" />{{
          isSelected ? t('client.unselect') : t('client.select')
        }}
      </button>

      <!-- lo que Pi-hole sabe del dispositivo; lo ausente no se muestra -->
      <dl class="grid grid-cols-[7.75rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        <template v-if="row.mac">
          <dt class="text-ink-3">{{ t('client.mac') }}</dt>
          <dd class="break-all select-all">{{ row.mac }}</dd>
        </template>
        <template v-if="row.vendor">
          <dt class="text-ink-3">{{ t('client.vendor') }}</dt>
          <dd class="break-words">{{ row.vendor }}</dd>
        </template>
        <dt class="text-ink-3">{{ t('client.ips') }}</dt>
        <dd>
          <span v-for="ip in ips" :key="ip" class="block break-all select-all">{{ ip }}</span>
        </dd>
        <template v-if="row.iface">
          <dt class="text-ink-3">{{ t('client.iface') }}</dt>
          <dd class="break-all">{{ row.iface }}</dd>
        </template>
        <template v-if="row.firstSeen">
          <dt class="text-ink-3">{{ t('client.firstSeen') }}</dt>
          <dd>
            <time
              :datetime="new Date(row.firstSeen).toISOString()"
              v-tip="dateTime(row.firstSeen, locale)"
              >{{ dateOnly(row.firstSeen, locale) }}</time
            >
          </dd>
        </template>
        <template v-if="row.lastQuery">
          <dt class="text-ink-3">{{ t('client.lastQuery') }}</dt>
          <dd>
            <time
              :datetime="new Date(row.lastQuery).toISOString()"
              v-tip="dateTime(row.lastQuery, locale)"
              >{{ relTime(row.lastQuery, locale) }}</time
            ><span class="sr-only"> ({{ dateTime(row.lastQuery, locale) }})</span>
          </dd>
        </template>
        <template v-if="row.numQueries != null">
          <dt class="text-ink-3">{{ t('client.numQueries') }}</dt>
          <dd>{{ int(row.numQueries, locale) }}</dd>
        </template>
      </dl>

      <div class="bg-line grid grid-cols-2 gap-px overflow-hidden rounded-lg text-center">
        <div class="bg-panel p-3">
          <p class="font-display text-2xl leading-none">{{ int(row.total, locale) }}</p>
          <p class="cap mt-1 justify-center">{{ t('client.queries') }}</p>
        </div>
        <div class="bg-panel p-3">
          <p class="font-display text-mint text-2xl leading-none">{{ Math.round(row.pct) }}%</p>
          <p class="cap mt-1 justify-center">{{ t('client.blockedPct') }}</p>
        </div>
      </div>

      <!-- lo medido desde que se abrió la app -->
      <section
        :aria-label="t('client.session')"
        class="border-line flex flex-col gap-4 border-t pt-3"
      >
        <h3 class="cap">{{ t('client.session') }}</h3>
        <p v-if="!hasSession" class="hint">{{ t('client.noSession') }}</p>
        <template v-else>
          <div v-if="catTotal">
            <p class="hint mb-1.5">{{ t('client.cats') }}</p>
            <div class="bg-ink/10 flex h-2 gap-px overflow-hidden rounded-full" aria-hidden="true">
              <span
                v-for="c in cats"
                :key="c.id"
                class="block h-full"
                :style="{ width: (c.n / catTotal) * 100 + '%', background: c.color }"
              />
            </div>
            <ul class="mt-2 space-y-0.5">
              <li
                v-for="c in cats"
                :key="c.id"
                class="grid h-6 grid-cols-[1.25rem_minmax(0,1fr)_auto_2.5rem] items-center gap-2 px-1 text-xs"
              >
                <Icon :name="c.icon" class="size-[18px]" :style="{ color: c.color }" />
                <span class="truncate">{{ t('cat.' + c.id) }}</span>
                <span class="text-ink-2">{{ int(c.n, locale) }}</span>
                <span class="text-ink-3 text-right text-2xs"
                  >{{ Math.round((c.n / catTotal) * 100) }}%</span
                >
              </li>
            </ul>
          </div>

          <div v-if="sevTotal">
            <p class="hint mb-1.5">{{ t('sev.title') }}</p>
            <ul class="grid grid-cols-4 gap-1.5">
              <li v-for="s in [1, 2, 3, 4] as const" :key="s" class="text-center">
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
                  class="font-display text-2xl leading-none"
                  :style="{ color: s >= 3 && shown.sev[s - 1]! > 0 ? SEV_COLOR[s] : undefined }"
                >
                  {{ int(shown.sev[s - 1]!, locale) }}
                </p>
                <p class="text-ink-2 text-2xs">{{ t('sev.s' + s) }}</p>
              </li>
            </ul>
          </div>

          <div>
            <p class="hint mb-1">{{ t('client.series') }}</p>
            <div class="text-ink h-14">
              <Spark :values="shown.series" :label="t('client.series')" />
            </div>
          </div>

          <section v-if="shown.domains.length" :aria-label="t('client.domains')">
            <h4 class="hint mb-1.5">{{ t('client.domains') }}</h4>
            <ol class="space-y-0.5">
              <li
                v-for="d in shown.domains.slice(0, 8)"
                :key="d.domain"
                class="grid h-6 grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-2 px-1"
                v-tip="d.domain"
              >
                <span class="relative min-w-0">
                  <span
                    class="absolute inset-y-0 left-0 rounded-sm"
                    :class="d.b > d.n / 2 ? 'bg-mint/20' : 'bg-ink/15'"
                    :style="{ width: (d.n / maxDom) * 100 + '%' }"
                    aria-hidden="true"
                  />
                  <span
                    class="relative block truncate px-1 text-xs"
                    :class="d.b > d.n / 2 ? 'text-mint' : 'text-ink'"
                    >{{ d.domain }}</span
                  >
                </span>
                <span class="text-ink-2 text-xs">{{ d.n }}</span>
                <Icon
                  :name="d.b > d.n / 2 ? OUTCOME.blocked.icon : OUTCOME.allowed.icon"
                  class="size-4"
                  :style="{ color: d.b > d.n / 2 ? OUTCOME.blocked.color : OUTCOME.allowed.color }"
                />
              </li>
            </ol>
          </section>

          <section v-if="shown.qtypes.length" :aria-label="t('client.qtypes')">
            <h4 class="hint mb-1.5">{{ t('client.qtypes') }}</h4>
            <ul class="space-y-0.5">
              <li
                v-for="q in shown.qtypes.slice(0, 6)"
                :key="q.qtype"
                class="grid h-6 grid-cols-[3.75rem_minmax(0,1fr)_auto] items-center gap-2 px-1 text-xs"
              >
                <span class="truncate">{{ q.qtype }}</span>
                <span class="bg-ink/10 block h-1.5 overflow-hidden rounded-full" aria-hidden="true"
                  ><span
                    class="bg-ink/45 block h-full rounded-full"
                    :style="{ width: (q.n / maxQ) * 100 + '%' }"
                /></span>
                <span class="text-ink-2">{{ int(q.n, locale) }}</span>
              </li>
            </ul>
          </section>

          <section
            v-if="store.geoEnabled && shown.countries.length"
            :aria-label="t('client.countries')"
          >
            <h4 class="hint mb-1.5">{{ t('client.countries') }}</h4>
            <ul class="space-y-0.5">
              <li
                v-for="c in shown.countries.slice(0, 6)"
                :key="c.cc"
                class="grid h-6 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-1"
                v-tip="countryName(c.cc, locale)"
              >
                <span class="relative min-w-0">
                  <span
                    class="bg-ink/15 absolute inset-y-0 left-0 rounded-sm"
                    :style="{ width: (c.n / maxCc) * 100 + '%' }"
                    aria-hidden="true"
                  />
                  <span class="relative block truncate px-1 text-xs">{{
                    countryName(c.cc, locale)
                  }}</span>
                </span>
                <span class="text-ink-2 text-xs">{{ int(c.n, locale) }}</span>
              </li>
            </ul>
          </section>

          <section v-if="shown.recent.length" :aria-label="t('client.recent')">
            <h4 class="hint mb-1.5">{{ t('client.recent') }}</h4>
            <ul class="space-y-px">
              <li v-for="e in shown.recent.slice(0, 8)" :key="e.query.id">
                <button
                  type="button"
                  class="row-btn grid-cols-[1.25rem_minmax(0,1fr)_auto] py-1"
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
                    class="size-[18px]"
                    :style="{ color: CATEGORY[e.category].color }"
                  />
                  <span
                    class="truncate text-xs"
                    :class="e.query.outcome === 'blocked' ? 'text-mint' : 'text-ink'"
                    >{{ e.query.domain }}</span
                  >
                  <span class="flex items-center gap-1.5">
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
          </section>
        </template>
      </section>
    </div>
  </aside>
</template>
