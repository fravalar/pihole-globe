<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from './Icon.vue'

/**
 * Módulo con título y los estados comunes: cargando (esqueleto), vacío (explica qué hacer),
 * error de conexión y listo. El contenido real va en el slot por defecto.
 */
withDefaults(
  defineProps<{
    title: string
    icon: string
    state?: 'ready' | 'loading' | 'empty' | 'error'
    hint?: string
    emptyText?: string
    /** número de líneas del esqueleto */
    rows?: number
  }>(),
  { state: 'ready', rows: 3 },
)

const { t } = useI18n()
const id = useId()
</script>

<template>
  <section
    class="module flex min-h-0 flex-col"
    :aria-labelledby="id"
    :aria-busy="state === 'loading'"
  >
    <header class="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
      <h2 :id="id" class="cap whitespace-nowrap">
        <Icon :name="icon" class="size-4 shrink-0" />{{ title }}
      </h2>
      <slot name="actions" />
    </header>
    <!-- en pantallas bajas (1366x768) el subtítulo cede su sitio a los datos -->
    <p v-if="hint" class="hint mt-1 [@media(max-height:820px)]:hidden">{{ hint }}</p>

    <div v-if="state === 'loading'" class="mt-2.5 space-y-2" role="status">
      <span class="sr-only">{{ t('state.loading') }}</span>
      <i
        v-for="n in rows"
        :key="n"
        class="skel block h-4"
        :style="{ width: 100 - ((n * 17) % 40) + '%' }"
        aria-hidden="true"
      />
    </div>
    <div v-else-if="state === 'empty'" class="mt-2.5">
      <slot name="empty"><p class="hint">{{ emptyText }}</p></slot>
    </div>
    <p v-else-if="state === 'error'" class="hint mt-2.5">{{ t('state.error') }}</p>
    <div v-else class="relative mt-2.5 min-h-0 flex-1"><slot /></div>
  </section>
</template>
