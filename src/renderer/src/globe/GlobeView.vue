<script setup lang="ts">
/**
 * Globo three.js adaptado del playground del portfolio (cyberGlobe). Cada FeedEvent geolocalizado es un arco
 * desde su país hasta casa. Color del arco = categoría (acento solo si sev >= 3); anillo de impacto: menta si
 * se bloqueó, neutro si pasó. La API (props, emits, expose) es el contrato con feature/paneles.
 */
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { CategoryId, FeedEvent } from '@shared/types'
import { DEFAULT_TOKENS } from './catalog'
import { GlobeScene } from './GlobeScene'
import { i18n } from '../i18n'
import { GlobeModel, HOME_DEFAULT } from './model'

export interface GlobeFilter {
  /** IPs de clientes LAN; vacío = todos */
  clients: string[]
  category: CategoryId | null
  /** país seleccionado (ISO alfa-2) */
  cc: string | null
}

const props = withDefaults(
  defineProps<{
    filter: GlobeFilter
    paused: boolean
    /** 1, 2 o 3 */
    speed: number
    /** giro automático; por defecto encendido */
    rotate?: boolean
    /** destino de los arcos; por defecto España */
    home?: { lat: number; lon: number }
  }>(),
  { home: () => HOME_DEFAULT, rotate: true },
)

const emit = defineEmits<{
  /** el usuario hace clic en un país del globo (null = deseleccionar) */
  pickCountry: [cc: string | null]
}>()

const canvas = ref<HTMLCanvasElement>()
const labels = ref<HTMLElement>()
const scene = shallowRef<GlobeScene>()
/** consultas sin país o sin coordenadas: no pintan arco, solo cuentan */
const unlocated = ref(0)
const model = new GlobeModel(props.home)

/** El contenedor llama a esto por cada evento nuevo del feed. En pausa se descartan (vista en vivo congelada). */
function pushEvent(e: FeedEvent): void {
  if (props.paused) return
  model.ingest(e)
  unlocated.value = model.unlocated
}

defineExpose({ pushEvent, unlocated })

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

let regions: Intl.DisplayNames | null = null
const locale = (): string => i18n.global.locale.value
let regionsLang = ''
const countryName = (cc: string): string => {
  try {
    if (regionsLang !== locale()) {
      regionsLang = locale()
      regions = new Intl.DisplayNames([regionsLang], { type: 'region' })
    }
    return regions?.of(cc) ?? cc
  } catch {
    return cc
  }
}

onMounted(() => {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const s = new GlobeScene(canvas.value!, labels.value!, model, {
    colors: {
      ground: token('--color-ground', DEFAULT_TOKENS.ground),
      ink: token('--color-ink', DEFAULT_TOKENS.ink),
      accent: token('--color-accent', DEFAULT_TOKENS.accent),
      mint: token('--color-mint', DEFAULT_TOKENS.mint),
    },
    reduced,
    onPickCountry: (cc) => emit('pickCountry', cc),
    countryName,
    homeName: () => i18n.global.t('globe.home'),
    labelText: (cc, n) =>
      `${cc === 'home' ? i18n.global.t('globe.homeLong') : countryName(cc)}: ${i18n.global.t('plural.queries', { n }, n)}`,
  })
  s.filter = { ...props.filter, clients: props.filter.clients.slice() }
  s.paused = props.paused
  s.speed = props.speed
  s.setRotate(props.rotate)
  s.setSelected(props.filter.cc)
  scene.value = s
  s.start()
  // hook de depuración para medir fps desde el navegador (solo lectura)
  ;(window as unknown as { __globe?: GlobeScene }).__globe = s
})

watch(
  () => props.filter,
  (f) => {
    if (!scene.value) return
    scene.value.filter = { ...f, clients: f.clients.slice() }
    scene.value.setSelected(f.cc)
  },
  { deep: true },
)
watch(
  () => props.paused,
  (v) => {
    if (scene.value) scene.value.paused = v
  },
)
watch(
  () => props.speed,
  (v) => {
    if (scene.value) scene.value.speed = v
  },
)
watch(
  () => props.rotate,
  (v) => {
    scene.value?.setRotate(v)
  },
)
watch(
  () => props.home,
  (h) => {
    model.setHome(h)
    scene.value?.setHome()
  },
  { deep: true },
)

onBeforeUnmount(() => {
  scene.value?.dispose()
  scene.value = undefined
  delete (window as unknown as { __globe?: GlobeScene }).__globe
})
</script>

<template>
  <div class="relative size-full overflow-hidden">
    <canvas
      ref="canvas"
      class="absolute inset-0 block size-full cursor-grab touch-none"
      aria-label="Globo 3D con las consultas DNS"
      role="img"
    ></canvas>
    <div ref="labels" class="pointer-events-none absolute inset-0 overflow-hidden"></div>
  </div>
</template>

<style>
.gl-label {
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.15rem 0.5rem 0.15rem 0.4rem;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-ink) 25%, transparent);
  background: color-mix(in srgb, var(--color-ground) 82%, transparent);
  backdrop-filter: blur(4px);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.2;
  color: var(--color-ink);
  cursor: pointer;
  white-space: nowrap;
  will-change: transform;
  pointer-events: auto;
}
.gl-label b {
  font-weight: 500;
  opacity: 0.6;
}
.gl-label .gl-n {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.gl-label .gl-dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 999px;
  background: color-mix(
    in srgb,
    var(--color-accent, #ff4a2b) calc(var(--risk, 0) * 100%),
    var(--color-ink)
  );
  box-shadow: 0 0 calc(var(--risk, 0) * 10px) var(--color-accent, #ff4a2b);
}
.gl-label.gl-home {
  cursor: default;
  border-color: color-mix(in srgb, var(--color-ink) 45%, transparent);
}
.gl-label.gl-sel {
  border-color: var(--color-accent, #ff4a2b);
}
.gl-label:focus-visible {
  outline: 2px solid var(--color-accent, #ff4a2b);
}
.gl-bump .gl-n {
  animation: gl-bump 0.4s ease-out;
}
@keyframes gl-bump {
  0% {
    transform: scale(1.5);
    color: var(--color-accent, #ff4a2b);
  }
  100% {
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .gl-bump .gl-n {
    animation: none;
  }
}
</style>
