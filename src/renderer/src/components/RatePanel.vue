<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Spark from '../charts/Spark.vue'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'
import Panel from './Panel.vue'
import { vTip } from './tip'
import ViewTag from './ViewTag.vue'

/** Consultas por segundo (60 s). Un pico anómalo pinta la serie en el acento y lo avisa con texto. */
const { t } = useI18n()
const store = useFeedStore()

const peak = computed(() => Math.max(0, ...store.viewQps))
const avg = computed(() => store.viewQps.reduce((a, b) => a + b, 0) / (store.viewQps.length || 1))
/** el pico anómalo se calcula sobre el tráfico global: con clientes elegidos no se muestra */
const spike = computed(() => store.spike && !store.filter.clients.length)
const state = computed(() =>
  store.phase === 'loading' ? 'loading' : store.phase === 'error' ? 'error' : 'ready',
)
</script>

<template>
  <Panel
    :title="t('rate.title')"
    icon="clock"
    :state="state"
    :hint="t('rate.hint')"
    :rows="3"
    class="min-h-[8.5rem] flex-1"
  >
    <template #actions>
      <ViewTag compact />
      <span
        v-if="spike"
        class="border-accent text-accent flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs uppercase"
        v-tip="t('rate.spikeTip')"
        role="status"
        ><Icon name="alert" class="size-3" />{{ t('rate.spike') }}</span
      >
    </template>
    <div class="flex h-full min-h-[4.5rem] flex-col gap-1.5">
      <div class="min-h-0 flex-1 text-ink">
        <Spark
          :values="store.viewQps"
          :color="spike ? 'var(--color-accent)' : 'var(--color-ink)'"
          :label="t('rate.aria')"
        />
      </div>
      <p class="text-ink-2 flex justify-between text-2xs">
        <span
          >{{ t('rate.now') }}
          <b class="text-ink font-medium">{{ store.viewQpsNow.toFixed(1) }}</b></span
        >
        <span>{{ t('rate.avg') }} {{ avg.toFixed(1) }}</span>
        <span>{{ t('rate.max') }} {{ peak }}</span>
      </p>
    </div>
  </Panel>
</template>
