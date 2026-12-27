<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import GlobeView from '../globe/GlobeView.vue'
import { useFeedStore } from '../stores/feed'
import { CATEGORIES, CATEGORY } from './catalog'
import ClientDrawer from './ClientDrawer.vue'
import CountryDrawer from './CountryDrawer.vue'
import { countryName, int } from './fmt'
import Icon from './Icon.vue'
import { vTip } from './tip'

/** Centro: globo + filtros por categoría, controles, estados (vacío, conectando, pausa, geo off) y detalle. */
const { t, locale } = useI18n()
const store = useFeedStore()
const emit = defineEmits<{ settings: []; fullscreen: [] }>()

const globe = ref<InstanceType<typeof GlobeView>>()
const filter = computed(() => ({
  clients: store.filter.clients,
  category: store.filter.category,
  cc: store.filter.cc,
}))

onMounted(() => store.setGlobeSink((e) => globe.value?.pushEvent(e)))
onBeforeUnmount(() => store.setGlobeSink(undefined))

/** Chips de clientes: los primeros se nombran; el resto se resume en "+N más". */
const MAX_CLIENT_CHIPS = 4
const clientChips = computed(() => store.selectedClients.slice(0, MAX_CLIENT_CHIPS))
const clientsMore = computed(() => Math.max(0, store.selectedClients.length - MAX_CLIENT_CHIPS))
const otherChips = computed(() => {
  const out: { key: string; label: string; icon?: string; color?: string; clear: () => void }[] = []
  const c = store.filter.category
  if (c)
    out.push({
      key: 'category',
      label: t('cat.' + c),
      icon: CATEGORY[c].icon,
      color: CATEGORY[c].color,
      clear: () => store.toggleCategory(c),
    })
  if (store.filter.cc)
    out.push({
      key: 'cc',
      label: t('globe.filterCountry') + ' ' + countryName(store.filter.cc, locale.value),
      clear: () => store.closeDrawer(),
    })
  return out
})
const chipCount = computed(() => store.selectedClients.length + otherChips.value.length)

/** Resumen de la selección de clientes: dispositivos · consultas · % bloqueadas (totales de Pi-hole si los hay). */
const summary = computed(() => {
  const v = store.viewSummary
  if (!store.filter.clients.length || !v) return null
  const nClients = store.selectedClients.length || v.clients
  return {
    text: t('filters.summary', {
      clients: t('plural.clients', { n: int(nClients, locale.value) }, nClients),
      queries: t('plural.queries', { n: int(v.total, locale.value) }, v.total),
      pct: v.percentBlocked.toFixed(1),
    }),
    tip: v.fromPihole ? t('filters.fromPihole') : t('filters.fromSession'),
  }
})

// la barra inferior se aparta de los cajones abiertos para seguir a la vista
const drawerLeft = computed(() => !!store.openedClient)
const drawerRight = computed(() => !!store.selected || !!store.filter.cc)
</script>

<template>
  <div class="@container relative min-w-0 overflow-clip">
    <div class="absolute inset-0" role="img" :aria-label="t('globe.aria')">
      <GlobeView
        ref="globe"
        class="size-full"
        :home="store.settings.home"
        :filter="filter"
        :paused="store.paused"
        :speed="store.speed"
        :rotate="store.rotate"
        @pick-country="store.pickCountry"
      />
    </div>

    <!-- filtros por categoría: color + glifo + texto -->
    <div
      class="absolute top-3 left-3 z-10 flex max-w-[calc(100%-22rem)] flex-wrap gap-1.5"
      role="group"
      :aria-label="t('globe.filterGroup')"
    >
      <button
        v-for="c in CATEGORIES"
        :key="c.id"
        class="chip @max-[56rem]:px-2"
        :style="{ '--c': c.color }"
        :aria-pressed="store.filter.category === c.id"
        v-tip="t('cat.' + c.id)"
        @click="store.toggleCategory(c.id)"
      >
        <Icon :name="c.icon" class="size-[18px]" :style="{ color: c.color }" /><span
          class="@max-[56rem]:sr-only"
          >{{ t('cat.' + c.id) }}</span
        >
      </button>
    </div>

    <!-- controles -->
    <div
      class="absolute top-3 right-3 z-10 flex items-center gap-1.5"
      role="group"
      :aria-label="t('globe.controls')"
    >
      <button
        class="chip gap-2 px-2.5"
        role="switch"
        :aria-checked="store.rotate"
        :aria-label="t('globe.rotate')"
        v-tip="t('globe.rotate')"
        @click="store.rotate = !store.rotate"
      >
        <Icon name="rotate" class="size-4" :class="store.rotate ? 'text-ink' : 'text-ink-3'" />
        <span
          class="border-ink/40 relative h-5 w-9 shrink-0 rounded-full border transition-colors duration-150"
          :class="store.rotate ? 'bg-ink/25' : 'bg-ground'"
        >
          <span
            class="bg-ink absolute top-0.5 size-3.5 rounded-full transition-all duration-150"
            :class="store.rotate ? 'left-[1.1rem]' : 'left-0.5 opacity-60'"
          />
        </span>
        <span class="sr-only">{{ store.rotate ? t('globe.rotateOn') : t('globe.rotateOff') }}</span>
      </button>
      <button
        class="btn-ico"
        :aria-pressed="store.paused"
        :aria-label="store.paused ? t('globe.resume') : t('globe.pause')"
        v-tip="store.paused ? t('globe.resume') : t('globe.pause')"
        @click="store.paused = !store.paused"
      >
        <Icon :name="store.paused ? 'play' : 'pause'" class="size-4" />
      </button>
      <button
        v-for="n in [1, 2, 3]"
        :key="n"
        class="btn-ico text-xs"
        :aria-pressed="store.speed === n"
        v-tip="t('globe.speed', { n })"
        :aria-label="t('globe.speed', { n })"
        @click="store.speed = n"
      >
        x{{ n }}
      </button>
      <button
        class="btn-ico"
        :aria-label="t('globe.fullscreen')"
        v-tip="t('globe.fullscreen')"
        @click="emit('fullscreen')"
      >
        <Icon name="fullscreen" class="size-4" />
      </button>
    </div>

    <!-- pausa -->
    <div
      v-if="store.paused"
      class="bg-ground/90 border-ink/40 absolute top-16 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs tracking-widest whitespace-nowrap uppercase"
      role="status"
      v-tip="t('globe.pausedNote')"
    >
      <Icon name="pause" class="size-4" />{{ t('globe.paused') }}
    </div>

    <!-- vacío: sin tráfico -->
    <div
      v-if="store.phase === 'empty'"
      class="bg-ground/90 border-line absolute top-1/2 left-1/2 z-10 w-[min(24rem,80%)] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-5 text-center"
    >
      <Icon name="globe" class="text-ink-3 mx-auto size-8" />
      <p class="mt-3 text-sm">{{ t('globe.emptyTitle') }}</p>
      <p class="hint mt-1.5">{{ t('globe.emptyBody') }}</p>
    </div>

    <!-- conectando -->
    <p
      v-if="store.phase === 'loading'"
      class="bg-ground/90 border-line absolute top-1/2 left-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs"
      role="status"
    >
      <Icon name="refresh" class="blink size-4" />{{ t('globe.connecting') }}
    </p>

    <!-- abajo: filtros activos y leyenda; se desplazan para no quedar bajo los cajones -->
    <div
      class="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col items-start gap-2 transition-[padding] duration-200 ease-out"
      :style="{
        paddingLeft: drawerLeft ? 'min(20rem, 100%)' : undefined,
        paddingRight: drawerRight ? 'min(20rem, 100%)' : undefined,
      }"
    >
      <!-- filtros activos -->
      <div
        v-if="store.hasFilter"
        class="bg-ground/90 border-line pointer-events-auto max-w-full rounded-lg border p-2"
        role="group"
        :aria-label="t('globe.activeFilters')"
      >
        <p v-if="summary" class="mb-1.5 px-1 text-xs" v-tip="summary.tip" tabindex="0">
          {{ summary.text }}
        </p>
        <ul class="flex flex-wrap items-center gap-1.5">
          <li v-for="c in clientChips" :key="c.key">
            <button
              class="chip h-7 max-w-[11rem] gap-1.5 pr-2 pl-2 text-2xs"
              :aria-label="t('globe.clearFilter', { name: c.label })"
              v-tip="t('globe.clearFilter', { name: c.label })"
              @click="store.toggleClient(c.ip, true)"
            >
              <Icon name="monitor" class="size-3.5 shrink-0" /><span class="truncate">{{
                c.label
              }}</span
              ><Icon name="close" class="size-3 shrink-0" />
            </button>
          </li>
          <li v-if="clientsMore" class="text-ink-2 px-1 text-2xs">
            {{ t('filters.more', { n: clientsMore }) }}
          </li>
          <li v-for="c in otherChips" :key="c.key">
            <button
              class="chip h-7 gap-1.5 pr-2 pl-2 text-2xs"
              :aria-label="t('globe.clearFilter', { name: c.label })"
              v-tip="t('globe.clearFilter', { name: c.label })"
              @click="c.clear()"
            >
              <Icon
                v-if="c.icon"
                :name="c.icon"
                class="size-3.5 shrink-0"
                :style="{ color: c.color }"
              />{{ c.label }}<Icon name="close" class="size-3 shrink-0" />
            </button>
          </li>
          <li v-if="chipCount > 1">
            <button class="chip h-7 px-2.5 text-2xs" @click="store.clearFilters()">
              {{ t('filters.clearAll') }}
            </button>
          </li>
        </ul>
      </div>

      <!-- geolocalización desactivada -->
      <div
        v-if="!store.geoEnabled"
        class="bg-ground/90 border-ink/30 pointer-events-auto max-w-[17rem] rounded-lg border p-3"
      >
        <p class="flex items-center gap-2 text-xs">
          <Icon name="globe" class="text-ink-2 size-4 shrink-0" />{{ t('globe.geoOffTitle') }}
        </p>
        <p class="hint mt-1">{{ t('globe.geoOffBody') }}</p>
        <button class="btn mt-2 w-full" @click="emit('settings')">
          <Icon name="sliders" class="size-4" />{{ t('globe.geoOffAction') }}
        </button>
      </div>
      <!-- leyenda -->
      <div
        v-else
        class="bg-ground/80 border-line max-w-[20rem] space-y-1 rounded-lg border p-2.5 text-2xs"
        role="group"
        :aria-label="t('globe.legendTitle')"
      >
        <p class="text-ink-2 flex items-center gap-2">
          <span class="border-mint size-2.5 shrink-0 rounded-full border-2" />{{
            t('globe.legendBlocked')
          }}
        </p>
        <p class="text-ink-2 flex items-center gap-2">
          <span class="border-ink/70 size-2.5 shrink-0 rounded-full border-2" />{{
            t('globe.legendAllowed')
          }}
        </p>
        <p class="text-ink-2 flex items-center gap-2">
          <span class="bg-accent size-2.5 shrink-0 rounded-full" />{{ t('globe.legendGrave') }}
        </p>
        <p class="text-ink-3 flex items-center gap-2">
          <Icon name="home" class="size-2.5 shrink-0" />{{ t('globe.legendHome') }}
        </p>
      </div>
    </div>

    <ClientDrawer />
    <CountryDrawer />
  </div>
</template>
