<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'

/** Etiqueta discreta "filtrado: N clientes" para los paneles que ya reflejan la selección de clientes. */
const { t } = useI18n()
const store = useFeedStore()
const n = computed(() => (store.filter.clients.length ? store.selectedClients.length || store.filter.clients.length : 0))
</script>

<template>
  <span v-if="n" class="text-ink-2 border-line inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs whitespace-nowrap"><Icon name="filter" class="size-3" />{{ t('plural.filtered', n) }}</span>
</template>
