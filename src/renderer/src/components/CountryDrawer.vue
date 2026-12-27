<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Radar from '../charts/Radar.vue'
import Spark from '../charts/Spark.vue'
import { useFeedStore } from '../stores/feed'
import { CATEGORIES, CATEGORY, OUTCOME, SEV_COLOR } from './catalog'
import { clock, countryName, int } from './fmt'
import Icon from './Icon.vue'
import { vTip } from './tip'

/**
 * Cajón lateral sobre el globo (no empuja el layout, así el globo no se redimensiona). Muestra el detalle de la
 * consulta elegida en LIVE y/o los dominios del país seleccionado.
 */
const { t, locale } = useI18n()
const store = useFeedStore()

const q = computed(() => store.selected)
const cc = computed(() => store.filter.cc)
const open = computed(() => !!q.value || !!cc.value)
const data = computed(() => store.country)
const name = computed(() => (cc.value ? countryName(cc.value, locale.value) : ''))
const maxDom = computed(() => Math.max(1, ...(data.value?.domains.map((d) => d.n) ?? [1])))
</script>

<template>
  <aside
    class="border-line bg-ground absolute top-14 right-0 bottom-0 z-30 w-[min(20rem,100%)] overflow-y-auto border-l transition-transform duration-200 ease-out"
    :class="open ? 'translate-x-0' : 'pointer-events-none translate-x-full'"
    :inert="!open || undefined"
    :aria-label="t('drawer.queryTitle') + ' / ' + t('drawer.countryTitle')"
  >
    <div v-if="open" class="flex flex-col gap-4 p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="font-display text-[length:var(--text-fig-lg)] leading-none">{{ cc ?? '--' }}</p>
          <p class="text-ink-2 mt-1 truncate text-xs">{{ cc ? name : t('drawer.noGeo') }}</p>
        </div>
        <button
          class="btn-ico"
          :aria-label="t('drawer.close')"
          v-tip="t('drawer.close')"
          @click="store.closeDrawer()"
        >
          <Icon name="close" class="size-4" />
        </button>
      </div>

      <!-- detalle de la consulta elegida -->
      <section v-if="q" :aria-label="t('drawer.queryTitle')">
        <h3 class="cap mb-2">
          <Icon
            :name="CATEGORY[q.category].icon"
            class="size-4"
            :style="{ color: CATEGORY[q.category].color }"
          />{{ t('drawer.queryTitle') }}
        </h3>
        <dl class="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
          <dt class="text-ink-3">{{ t('drawer.domain') }}</dt>
          <dd class="break-all" :class="q.query.outcome === 'blocked' ? 'text-mint' : ''">
            {{ q.query.domain }}
          </dd>
          <dt class="text-ink-3">{{ t('drawer.client') }}</dt>
          <dd class="break-all">
            {{ q.query.clientName || q.query.client
            }}<span v-if="q.query.clientName" class="text-ink-3 block text-2xs">{{
              q.query.client
            }}</span>
          </dd>
          <dt class="text-ink-3">{{ t('drawer.type') }}</dt>
          <dd>{{ q.query.qtype }}</dd>
          <dt class="text-ink-3">{{ t('drawer.outcome') }}</dt>
          <dd class="flex items-center gap-1.5">
            <Icon
              :name="OUTCOME[q.query.outcome].icon"
              class="size-4"
              :style="{ color: OUTCOME[q.query.outcome].color }"
            />{{ t('outcome.' + q.query.outcome) }}
          </dd>
          <dt class="text-ink-3">{{ t('drawer.status') }}</dt>
          <dd class="break-all">{{ q.query.status }}</dd>
          <dt class="text-ink-3">{{ t('drawer.category') }}</dt>
          <dd class="flex items-center gap-1.5">
            <Icon
              :name="CATEGORY[q.category].icon"
              class="size-4"
              :style="{ color: CATEGORY[q.category].color }"
            />{{ t('cat.' + q.category) }}
          </dd>
          <dt class="text-ink-3">{{ t('drawer.severity') }}</dt>
          <dd class="flex items-center gap-2">
            <span class="inline-flex gap-0.5" aria-hidden="true"
              ><i
                v-for="n in 4"
                :key="n"
                class="h-3 w-1 rounded-sm"
                :style="{
                  background: n <= q.sev ? SEV_COLOR[q.sev] : 'currentColor',
                  opacity: n <= q.sev ? 1 : 0.18,
                }" /></span
            >{{ t('sev.s' + q.sev) }}
          </dd>
          <dt class="text-ink-3">{{ t('drawer.reply') }}</dt>
          <dd>
            {{
              q.query.replyMs == null ? t('drawer.unknown') : t('drawer.ms', { n: q.query.replyMs })
            }}
          </dd>
          <dt class="text-ink-3">{{ t('drawer.time') }}</dt>
          <dd>{{ clock(q.query.time) }}</dd>
          <dt class="text-ink-3">{{ t('drawer.location') }}</dt>
          <dd>
            <template v-if="!store.geoEnabled">{{ t('drawer.geoOffNote') }}</template>
            <template v-else-if="q.geo?.cc"
              >{{ countryName(q.geo.cc, locale)
              }}<span v-if="q.geo.approx" class="text-ink-3 block text-2xs">{{
                t('drawer.approx')
              }}</span></template
            >
            <template v-else>{{ t('drawer.noGeo') }}</template>
          </dd>
        </dl>
      </section>

      <!-- dominios del país -->
      <template v-if="cc && data">
        <p v-if="!data.count" class="hint">{{ t('drawer.empty') }}</p>
        <template v-else>
          <div class="bg-line grid grid-cols-2 gap-px overflow-hidden rounded-lg text-center">
            <div class="bg-panel p-3">
              <p class="font-display text-2xl leading-none">{{ int(data.count, locale) }}</p>
              <p class="cap mt-1 justify-center">{{ t('drawer.queries') }}</p>
            </div>
            <div class="bg-panel p-3">
              <p class="font-display text-mint text-2xl leading-none">{{ data.blockPct }}%</p>
              <p class="cap mt-1 justify-center">{{ t('drawer.blockedPct') }}</p>
            </div>
          </div>

          <div>
            <p class="hint mb-1">{{ t('drawer.series') }}</p>
            <div class="h-14 text-ink">
              <Spark :values="data.series" :label="t('drawer.series')" />
            </div>
          </div>

          <section :aria-label="t('drawer.domains')">
            <h3 class="cap">{{ t('drawer.domains') }}</h3>
            <p class="hint mb-2">{{ t('drawer.domainsHint') }}</p>
            <ol class="space-y-0.5">
              <li
                v-for="d in data.domains"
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

          <div>
            <p class="hint mb-1">{{ t('drawer.mix') }}</p>
            <div class="mx-auto aspect-square w-full max-w-[13rem] text-ink">
              <Radar
                :values="data.cats"
                :icons="CATEGORIES.map((c) => c.icon)"
                :colors="CATEGORIES.map((c) => c.color)"
                :names="CATEGORIES.map((c) => t('cat.' + c.id))"
                :label="t('drawer.mix')"
              />
            </div>
          </div>
        </template>
      </template>
    </div>
  </aside>
</template>
