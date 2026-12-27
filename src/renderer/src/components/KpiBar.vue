<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Gauge from '../charts/Gauge.vue'
import { useFeedStore } from '../stores/feed'
import { GAUGE_COLORS } from './catalog'
import { int, pct, short } from './fmt'
import Icon from './Icon.vue'
import { vTip } from './tip'
import ViewTag from './ViewTag.vue'

const { t, locale } = useI18n()
const store = useFeedStore()
const emit = defineEmits<{ settings: [] }>()

/** vistas filtradas: con clientes elegidos, las cifras son las de esos clientes */
const s = computed(() => store.viewSummary)
const filtered = computed(() => store.filter.clients.length > 0)
/** cargando: esqueleto; sin datos por error de conexión: guion */
const loading = computed(() => store.phase === 'loading')
const na = computed(() => !s.value && store.phase === 'error')
const level = computed(() => store.viewThreat.level)
const known = computed(() => !loading.value && !na.value)
const cached = computed(() => store.summary?.cached ?? 0)
const cachePct = computed(() =>
  store.summary && store.summary.total ? (cached.value / store.summary.total) * 100 : 0,
)

const cells = computed(() => [
  {
    key: 'queries',
    icon: 'chart',
    color: '',
    value: int(s.value?.total ?? 0, locale.value),
    sub: t('kpi.queriesSub', { n: (store.viewQpsNow || s.value?.qps || 0).toFixed(1) }),
    sk: 'w-28',
  },
  {
    key: 'blockedPct',
    icon: 'block',
    color: 'text-mint',
    value: (s.value?.percentBlocked ?? 0).toFixed(1) + '%',
    sub: t('kpi.blockedSub', { n: int(s.value?.blocked ?? 0, locale.value) }),
    sk: 'w-24',
  },
  {
    key: 'clients',
    icon: 'users',
    color: '',
    value: int(s.value?.clients ?? 0, locale.value),
    sub: filtered.value ? t('kpi.clientsSubFiltered') : t('kpi.clientsSub'),
    sk: 'w-16',
  },
  {
    key: 'domains',
    icon: 'globe',
    color: '',
    value: short(s.value?.uniqueDomains ?? 0, locale.value),
    sub: t('kpi.domainsSub'),
    sk: 'w-24',
  },
  {
    key: 'cache',
    icon: 'cached',
    color: '',
    value: filtered.value ? '–' : int(cached.value, locale.value),
    sub: filtered.value ? t('kpi.cacheNa') : t('kpi.cacheSub', { p: pct(cachePct.value) }),
    sk: 'w-24',
  },
])

const connKey = computed(
  () =>
    ({
      idle: 'idle',
      connecting: 'connecting',
      ok: 'ok',
      'auth-failed': 'authFailed',
      unreachable: 'unreachable',
      'cert-untrusted': 'certUntrusted',
      error: 'error',
    })[store.conn],
)
const connIcon = computed(() =>
  store.conn === 'ok' ? 'pulse' : store.isError ? 'alert' : 'refresh',
)
</script>

<template>
  <header
    class="border-line bg-line grid grid-cols-[12.5rem_repeat(5,minmax(0,1fr))_auto] gap-px border-b"
  >
    <h1 class="sr-only">Pi-hole Globe</h1>
    <!-- amenaza -->
    <div class="bg-ground flex items-center gap-3 px-4 py-3" v-tip="t('kpi.threatTip')">
      <div class="w-20 shrink-0" :class="known ? '' : 'opacity-40'">
        <Gauge
          :level="known ? (level - 0.5) / 5 : 0"
          :colors="GAUGE_COLORS"
          :label="known ? t('kpi.threatAria', { n: level }) : t('kpi.threat')"
        />
      </div>
      <div>
        <p v-if="known" class="fig" :style="{ color: GAUGE_COLORS[level - 1] }">
          {{ level }}<span class="text-ink-3 text-lg">/5</span>
        </p>
        <p v-else class="fig text-ink-3">–</p>
        <p class="cap mt-1">{{ t('kpi.threat') }}</p>
      </div>
    </div>

    <div v-for="c in cells" :key="c.key" class="bg-ground min-w-0 px-4 py-3">
      <p class="cap">
        <Icon :name="c.icon" class="size-4" :class="c.color" />{{ t('kpi.' + c.key) }}
      </p>
      <div v-if="loading" class="skel mt-1.5 h-10" :class="c.sk" role="status">
        <span class="sr-only">{{ t('state.loading') }}</span>
      </div>
      <p v-else class="fig mt-1.5" :class="na ? 'text-ink-3' : c.color">{{ na ? '–' : c.value }}</p>
      <p class="hint mt-1">{{ known ? c.sub : ' ' }}</p>
    </div>

    <!-- conexión y ajustes -->
    <div class="bg-ground flex flex-col items-end justify-between gap-2 px-4 py-3">
      <button
        class="btn-ico"
        :aria-expanded="store.settingsOpen"
        aria-controls="settings-panel"
        :aria-label="store.settingsOpen ? t('settings.close') : t('settings.open')"
        v-tip="store.settingsOpen ? t('settings.close') : t('settings.open')"
        @click="emit('settings')"
      >
        <Icon name="sliders" class="size-[18px]" />
      </button>
      <div class="flex flex-col items-end gap-1.5">
        <ViewTag compact />
        <p
          class="flex items-center gap-1.5 text-2xs whitespace-nowrap"
          :class="store.isError ? 'font-medium text-ink' : 'text-ink-2'"
          role="status"
        >
          <Icon
            :name="connIcon"
            class="size-3.5"
            :class="store.conn === 'connecting' ? 'blink' : ''"
          />{{ t('conn.' + connKey) }}
        </p>
      </div>
    </div>
  </header>
</template>
