<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import CategoriesPanel from './components/CategoriesPanel.vue'
import ClientsPanel from './components/ClientsPanel.vue'
import GlobeStage from './components/GlobeStage.vue'
import KpiBar from './components/KpiBar.vue'
import LivePanel from './components/LivePanel.vue'
import RatePanel from './components/RatePanel.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import SeverityPanel from './components/SeverityPanel.vue'
import StatusBanner from './components/StatusBanner.vue'
import TopDomainsPanel from './components/TopDomainsPanel.vue'
import WelcomeSetup from './components/WelcomeSetup.vue'
import { createBridge } from './feed'
import { setLocale } from './i18n'
import { useFeedStore } from './stores/feed'

const store = useFeedStore()
const { t } = useI18n()

watch(() => store.settings.lang, setLocale, { immediate: true })

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen().catch(() => {})
}

/** Atajos: espacio = pausa, F = pantalla completa, 1/2/3 = velocidad, Esc = cerrar paneles, / o Ctrl+F = buscar cliente. */
function focusClientSearch() {
  const el = document.getElementById('clients-search') as HTMLInputElement | null
  if (!el) return false
  el.focus()
  el.select()
  return true
}
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null
  const typing = !!el?.closest('input, textarea, select, [contenteditable]')
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'f' || e.key === 'F')) {
    if (focusClientSearch()) e.preventDefault()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Escape') {
    if (store.settingsOpen) store.settingsOpen = false
    else if (store.openedClient) store.openClient(null)
    else if (store.selected || store.filter.cc) store.closeDrawer()
    return
  }
  if (typing) return
  if (e.key === '/') {
    if (focusClientSearch()) e.preventDefault()
    return
  }
  if (e.key === ' ' || e.code === 'Space') {
    // sobre un botón, el espacio ya lo activa
    if (el?.closest('button, a, [role="switch"]')) return
    e.preventDefault()
    store.paused = !store.paused
  } else if (e.key === 'r' || e.key === 'R') store.rotate = !store.rotate
  else if (e.key === 'f' || e.key === 'F') toggleFullscreen()
  else if (e.key === '1' || e.key === '2' || e.key === '3') store.speed = Number(e.key)
}

onMounted(() => {
  store.attach(createBridge())
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  store.detach()
})
</script>

<template>
  <div class="bg-ground text-ink flex h-full flex-col">
    <!-- primer arranque: sin Pi-hole configurado no hay datos que enseñar -->
    <div v-if="store.needsSetup" class="relative min-h-0 flex-1 overflow-clip">
      <WelcomeSetup />
      <SettingsPanel />
    </div>

    <template v-else>
      <KpiBar class="shrink-0" @settings="store.settingsOpen = !store.settingsOpen" />
      <StatusBanner @settings="store.settingsOpen = true" />

      <div
        class="relative grid min-h-0 flex-1 grid-cols-[var(--col-w)_minmax(0,1fr)_var(--col-w)] grid-rows-[minmax(0,1fr)] overflow-clip"
      >
        <!-- izquierda: LIVE y clientes -->
        <aside
          class="border-line flex min-h-0 flex-col gap-3 border-r p-3"
          :aria-label="t('app.left')"
        >
          <LivePanel />
          <ClientsPanel />
        </aside>

        <!-- centro: globo -->
        <main class="min-h-0 min-w-0">
          <GlobeStage
            class="size-full"
            @settings="store.settingsOpen = true"
            @fullscreen="toggleFullscreen"
          />
        </main>

        <!-- derecha: series y reparto -->
        <aside
          class="border-line flex min-h-0 flex-col gap-3 border-l p-3"
          :aria-label="t('app.right')"
        >
          <RatePanel />
          <TopDomainsPanel />
          <CategoriesPanel />
          <SeverityPanel />
        </aside>

        <SettingsPanel />
      </div>
    </template>
  </div>
</template>
