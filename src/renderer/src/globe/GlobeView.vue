<script setup lang="ts">
/**
 * STUB: lo sustituye la rama feature/globo-ui (globo three.js adaptado de
 * P:\Personales\portfolio\src\playground\threejs\cyber\cyberGlobe.ts).
 * La API (props, emits, expose) es el contrato con feature/paneles: no cambiarla sin avisar.
 */
import type { CategoryId, FeedEvent } from '@shared/types'

export interface GlobeFilter {
  /** IP de cliente LAN */
  client: string | null
  category: CategoryId | null
  /** país seleccionado (ISO alfa-2) */
  cc: string | null
}

defineProps<{
  filter: GlobeFilter
  paused: boolean
  /** 1, 2 o 3 */
  speed: number
}>()

defineEmits<{
  /** el usuario hace clic en un país del globo (null = deseleccionar) */
  pickCountry: [cc: string | null]
}>()

/** El contenedor llama a esto por cada evento nuevo del feed. */
function pushEvent(_e: FeedEvent): void {}

defineExpose({ pushEvent })
</script>

<template>
  <div class="size-full grid place-items-center font-mono text-xs opacity-50">globo (stub)</div>
</template>
