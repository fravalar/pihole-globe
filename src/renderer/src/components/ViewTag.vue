<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'
import { vTip } from './tip'

/**
 * Etiqueta discreta "filtrado: N clientes" para los paneles que ya reflejan la selección de clientes.
 * `compact` deja solo el icono y el número (el texto completo va en el tooltip y para lectores de pantalla)
 * donde la cabecera no tiene sitio para más texto.
 */
const props = defineProps<{ compact?: boolean }>()
const { t } = useI18n()
const store = useFeedStore()
const n = computed(() =>
  store.filter.clients.length ? store.selectedClients.length || store.filter.clients.length : 0,
)
const text = computed(() => t('plural.filtered', n.value))
</script>

<template>
  <span
    v-if="n"
    class="text-ink-2 border-line inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs whitespace-nowrap"
    v-tip="props.compact ? text : undefined"
  >
    <Icon name="filter" class="size-3" />
    <template v-if="props.compact"
      ><span aria-hidden="true">{{ n }}</span><span class="sr-only">{{ text }}</span></template
    >
    <template v-else>{{ text }}</template>
  </span>
</template>
