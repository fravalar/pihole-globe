<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DiscoveredPihole } from '../../../shared/types'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'
import LangPicker from './LangPicker.vue'

/**
 * Primer arranque (o perfil sin dirección): en lugar de paneles vacíos, explica la app en una frase y ofrece
 * buscar el Pi-hole en la red o configurarlo a mano. No presupone ningún Pi-hole, red ni país.
 */
const { t } = useI18n()
const store = useFeedStore()

const discovering = ref(false)
const found = ref<DiscoveredPihole[] | null>(null)
const failed = ref(false)
const creating = ref<string | null>(null)
const createFailed = ref(false)
let run = 0

async function find() {
  if (discovering.value) return
  const mine = ++run
  discovering.value = true
  found.value = null
  failed.value = false
  createFailed.value = false
  try {
    const list = await store.discover()
    if (mine === run) found.value = list
  } catch {
    if (mine === run) failed.value = true
  } finally {
    if (mine === run) discovering.value = false
  }
}

async function cancel() {
  if (!discovering.value) return
  run++
  discovering.value = false
  try {
    await store.cancelDiscover()
  } catch {
    /* ya no hay búsqueda en curso */
  }
}

onBeforeUnmount(() => {
  void cancel()
})

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.slice(0, 40)
  } catch {
    return 'Pi-hole'
  }
}
const tlsLabel = (tls: DiscoveredPihole['tls']) =>
  tls === 'ok'
    ? t('settings.tlsOk')
    : tls === 'untrusted'
      ? t('settings.tlsUntrusted')
      : t('settings.tlsHttp')

/** Crea el perfil con el Pi-hole elegido (sobre el perfil vacío activo), conecta y abre ajustes por si pide contraseña. */
async function use(d: DiscoveredPihole) {
  if (creating.value) return
  creating.value = d.url
  createFailed.value = false
  try {
    const id = await store.saveProfile({
      id: store.activeProfile.id,
      name: hostOf(d.url),
      url: d.url,
      apiVersion: d.version,
    })
    if (!id) throw new Error('sin id')
    void store.testProfile()
    store.settingsOpen = true
  } catch {
    createFailed.value = true
  } finally {
    creating.value = null
  }
}
</script>

<template>
  <div class="grid h-full min-h-0 place-items-center overflow-y-auto p-6">
    <div class="flex w-full max-w-[34rem] flex-col gap-6">
      <div>
        <div class="flex flex-wrap items-end justify-between gap-3">
          <p class="cap"><Icon name="globe" class="size-4" />Pi-hole Globe</p>
          <LangPicker />
        </div>
        <h1 class="font-display mt-3 text-[length:var(--text-fig-lg)] leading-none">
          {{ t('welcome.title') }}
        </h1>
        <p class="text-ink-2 mt-3 max-w-[60ch] text-sm leading-relaxed text-pretty">
          {{ t('welcome.body') }}
        </p>
      </div>

      <ul
        class="border-line flex flex-wrap gap-x-5 gap-y-1.5 border-y py-3 text-xs"
        :aria-label="t('globe.legendTitle')"
      >
        <li class="text-ink-2 flex items-center gap-2">
          <span class="border-mint size-2.5 rounded-full border-2" />{{ t('globe.legendBlocked') }}
        </li>
        <li class="text-ink-2 flex items-center gap-2">
          <span class="border-ink/70 size-2.5 rounded-full border-2" />{{
            t('globe.legendAllowed')
          }}
        </li>
        <li class="text-ink-2 flex items-center gap-2">
          <span class="bg-accent size-2.5 rounded-full" />{{ t('globe.legendGrave') }}
        </li>
      </ul>

      <div class="flex flex-wrap items-center gap-2">
        <button v-if="!discovering" type="button" class="btn btn-primary" @click="find">
          <Icon name="search" class="size-4" />{{ t('welcome.find') }}
        </button>
        <button v-else type="button" class="btn" @click="cancel">
          <Icon name="close" class="size-4" />{{ t('welcome.cancel') }}
        </button>
        <button type="button" class="btn" @click="store.settingsOpen = true">
          <Icon name="sliders" class="size-4" />{{ t('welcome.manual') }}
        </button>
      </div>

      <div aria-live="polite" class="min-h-[1.5rem]">
        <p v-if="discovering" class="text-ink-2 flex items-center gap-2 text-xs">
          <Icon name="refresh" class="blink size-4" />{{ t('welcome.finding') }}
        </p>
        <p v-else-if="failed" class="flex items-center gap-2 text-xs">
          <Icon name="alert" class="size-4" />{{ t('settings.discoverError') }}
        </p>
        <p v-else-if="found && !found.length" class="hint">{{ t('settings.discoverEmpty') }}</p>
        <div v-else-if="found" class="space-y-2">
          <p class="hint">{{ t('plural.found', found.length) }}</p>
          <ul class="space-y-1" :aria-label="t('welcome.results')">
            <li
              v-for="d in found"
              :key="d.url"
              class="border-line flex min-h-12 items-center gap-3 rounded-md border px-3 py-1.5"
            >
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm">{{ d.url }}</span>
                <span class="hint block">Pi-hole {{ d.version }} · {{ tlsLabel(d.tls) }}</span>
              </span>
              <button
                type="button"
                class="btn"
                :disabled="!!creating"
                :aria-label="t('settings.discoverUseAria', { url: d.url })"
                @click="use(d)"
              >
                {{ creating === d.url ? t('welcome.creating') : t('settings.discoverUse') }}
              </button>
            </li>
          </ul>
          <p class="hint">{{ t('welcome.next') }}</p>
        </div>
        <p v-if="createFailed" class="mt-2 flex items-center gap-2 text-xs" role="alert">
          <Icon name="alert" class="size-4" />{{ t('welcome.createError') }}
        </p>
      </div>

      <p class="hint flex items-center gap-1.5">
        <Icon name="lock" class="size-3.5 shrink-0" />{{ t('welcome.readonly') }}
      </p>
    </div>
  </div>
</template>
