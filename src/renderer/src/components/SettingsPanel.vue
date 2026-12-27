<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { MAX_PROFILES } from '../../../shared/types'
import type { ApiVersionSetting, DiscoveredPihole, TestResult } from '../../../shared/types'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'
import { vTip } from './tip'

/**
 * Panel de ajustes deslizante (no modal: el globo y los paneles siguen vivos debajo). Arriba, los Pi-holes
 * configurados: pulsar uno lo activa y reconecta. El formulario edita el Pi-hole activo (o uno nuevo). La
 * contraseña es de solo escritura y va por perfil: nunca se muestra, solo se reemplaza. Idioma y geolocalización
 * se aplican al instante; el resto con "Guardar" (y "Probar conexión" guarda antes de probar).
 */
const { t, locale } = useI18n()
const store = useFeedStore()

const root = ref<HTMLElement>()
const draft = reactive({
  name: '',
  url: '',
  apiVersion: 'auto' as ApiVersionSetting,
  lat: '',
  lon: '',
  label: '',
  password: '',
})
/** 'edit' = edita el Pi-hole activo; 'new' = formulario de un Pi-hole todavía sin crear */
const mode = ref<'edit' | 'new'>('edit')
const saved = ref(false)
const saveError = ref(false)
const testing = ref(false)
const result = ref<TestResult | null>(null)
const trusting = ref(false)
const trustError = ref(false)
const confirmRemove = ref(false)
const removeNo = ref<HTMLButtonElement>()
const resultBox = ref<HTMLElement>()
let opener: HTMLElement | null = null

const apiVersions: { id: ApiVersionSetting; label: string }[] = [
  { id: 'auto', label: 'settings.apiAuto' },
  { id: 'v5', label: 'v5' },
  { id: 'v6', label: 'v6' },
]

const profiles = computed(() => store.settings.profiles)
const active = computed(() => store.activeProfile)
const canAdd = computed(() => profiles.value.length < MAX_PROFILES)
const nameOk = computed(() => draft.name.trim().length >= 1 && draft.name.trim().length <= 40)
const urlOk = computed(() => /^https?:\/\/\S+$/i.test(draft.url.trim()))
const lat = computed(() => Number(draft.lat))
const lon = computed(() => Number(draft.lon))
const coordsOk = computed(
  () =>
    draft.lat.trim() !== '' &&
    draft.lon.trim() !== '' &&
    Number.isFinite(lat.value) &&
    Number.isFinite(lon.value) &&
    Math.abs(lat.value) <= 90 &&
    Math.abs(lon.value) <= 180,
)
/** (0, 0, '—') es el marcador "sin elegir": el destino de los arcos aún no lo ha fijado nadie */
const homeUnset = computed(() => store.settings.home.lat === 0 && store.settings.home.lon === 0)
const valid = computed(() => nameOk.value && urlOk.value && coordsOk.value)
const title = computed(() =>
  mode.value === 'new'
    ? t('settings.newProfile')
    : t('settings.editProfile', { name: active.value.name }),
)
/** Aviso permanente mientras se use (o se haya detectado) Pi-hole v5. */
const isV5 = computed(
  () =>
    draft.apiVersion === 'v5' ||
    (draft.apiVersion === 'auto' && mode.value === 'edit' && result.value?.version === 'v5'),
)

function loadDraft() {
  const p = active.value
  Object.assign(draft, {
    name: p.name,
    url: p.url,
    apiVersion: p.apiVersion,
    lat: String(store.settings.home.lat),
    lon: String(store.settings.home.lon),
    label: store.settings.home.label,
    password: '',
  })
}

function resetFeedback() {
  saved.value = false
  saveError.value = false
  result.value = null
  trustError.value = false
  confirmRemove.value = false
}

watch(
  () => store.settingsOpen,
  async (open) => {
    if (open) {
      opener = document.activeElement as HTMLElement | null
      mode.value = 'edit'
      loadDraft()
      resetFeedback()
      await nextTick()
      root.value?.querySelector<HTMLElement>('input')?.focus()
    } else {
      void cancelDiscover()
      if (opener?.isConnected) {
        opener.focus()
        opener = null
      }
    }
  },
)

// Al cambiar de Pi-hole activo se carga su formulario (salvo si se está creando uno nuevo).
watch(
  () => store.settings.activeProfileId,
  () => {
    if (mode.value === 'edit') {
      loadDraft()
      resetFeedback()
    }
  },
)

// ------------------------------------------------------------------ perfiles

async function pick(id: string) {
  if (id === active.value.id && mode.value === 'edit') return
  mode.value = 'edit'
  try {
    if (id === active.value.id) {
      loadDraft()
      resetFeedback()
    } else await store.selectProfile(id)
  } catch {
    saveError.value = true
  }
}

function startNew(preset: { name?: string; url?: string; apiVersion?: ApiVersionSetting } = {}) {
  if (!canAdd.value) return
  mode.value = 'new'
  Object.assign(draft, {
    name: preset.name ?? '',
    url: preset.url ?? '',
    apiVersion: preset.apiVersion ?? 'auto',
    password: '',
  })
  resetFeedback()
  void nextTick(() => root.value?.querySelector<HTMLElement>('#set-name')?.focus())
}

function cancelNew() {
  mode.value = 'edit'
  loadDraft()
  resetFeedback()
}

async function askRemove() {
  confirmRemove.value = true
  await nextTick()
  removeNo.value?.focus()
}

async function doRemove() {
  confirmRemove.value = false
  try {
    await store.removeProfile(active.value.id)
  } catch {
    saveError.value = true
  }
}

// ------------------------------------------------------------------ descubrimiento

const discovering = ref(false)
const found = ref<DiscoveredPihole[] | null>(null)
const discoverFailed = ref(false)
let discoverRun = 0

async function runDiscover() {
  if (discovering.value) return
  const run = ++discoverRun
  discovering.value = true
  found.value = null
  discoverFailed.value = false
  try {
    const list = await store.discover()
    if (run === discoverRun) found.value = list
  } catch {
    if (run === discoverRun) discoverFailed.value = true
  } finally {
    if (run === discoverRun) discovering.value = false
  }
}

async function cancelDiscover() {
  if (!discovering.value) return
  discoverRun++
  discovering.value = false
  found.value = null
  try {
    await store.cancelDiscover()
  } catch {
    /* ya no hay búsqueda en curso */
  }
}

const known = (url: string) =>
  profiles.value.some((p) => p.url.replace(/\/$/, '') === url.replace(/\/$/, ''))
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

function useFound(d: DiscoveredPihole) {
  if (known(d.url) || !canAdd.value) return
  startNew({ name: hostOf(d.url), url: d.url, apiVersion: d.version })
  found.value = null
}

// ------------------------------------------------------------------ guardar y probar

/** Guarda perfil, contraseña y ubicación. En modo nuevo crea el perfil y lo activa (con su contraseña ya puesta). */
async function persist(): Promise<boolean> {
  saveError.value = false
  try {
    const input = { name: draft.name.trim(), url: draft.url.trim(), apiVersion: draft.apiVersion }
    const id = await store.saveProfile(
      mode.value === 'new' ? input : { id: active.value.id, ...input },
    )
    if (!id) throw new Error('sin id')
    if (draft.password) {
      await store.savePassword(draft.password, id)
      draft.password = ''
    }
    await store.saveSettings({
      home: { lat: lat.value, lon: lon.value, label: draft.label.trim() || '—' },
    })
    if (mode.value === 'new') {
      mode.value = 'edit'
      await store.selectProfile(id)
    }
    return true
  } catch {
    saveError.value = true
    return false
  }
}

async function save() {
  if (!valid.value) return
  if (await persist()) saved.value = true
}

async function test() {
  if (!valid.value || testing.value) return
  testing.value = true
  result.value = null
  trustError.value = false
  if (await persist()) result.value = await store.testProfile()
  testing.value = false
}

async function trust() {
  const cert = result.value?.cert
  if (!cert || trusting.value) return
  trusting.value = true
  trustError.value = false
  try {
    await store.trustCert(active.value.id, cert.fingerprint)
    result.value = await store.testProfile()
  } catch {
    trustError.value = true
  }
  trusting.value = false
}

watch(draft, () => {
  saved.value = false
})
// El resultado (y la tarjeta del certificado) quedan al final del panel: se lleva a la vista al aparecer.
watch(result, async (r) => {
  if (!r) return
  await nextTick()
  // Con tarjeta de certificado, se baja hasta el final para verla entera; si no, basta con ver el resultado.
  if (r.state === 'cert-untrusted' && root.value)
    root.value.scrollTo({ top: root.value.scrollHeight })
  else resultBox.value?.scrollIntoView({ block: 'nearest' })
})
const setLang = (lang: 'es' | 'en') => store.saveSettings({ lang })
const toggleGeo = () => store.saveSettings({ geoEnabled: !store.settings.geoEnabled })

// ------------------------------------------------------------------ presentación

const RESULT_KEY = {
  ok: 'ok',
  'auth-failed': 'authFailed',
  unreachable: 'unreachable',
  'cert-untrusted': 'certUntrusted',
  error: 'error',
  idle: 'idle',
  connecting: 'connecting',
} as const
const resultKey = computed(() => (result.value ? RESULT_KEY[result.value.state] : null))
const resultOk = computed(() => result.value?.state === 'ok')

/** AB:CD:… en mayúsculas, como lo muestran los navegadores y el router */
const prettyFp = (fp: string) => fp.toUpperCase().replace(/(..)(?!$)/g, '$1:')
const shortFp = (fp: string) => prettyFp(fp.slice(0, 8))
const cert = computed(() => (result.value?.state === 'cert-untrusted' ? result.value.cert : null))
const certChanged = computed(
  () =>
    !!cert.value &&
    !!active.value.tlsFingerprint &&
    active.value.tlsFingerprint !== cert.value.fingerprint,
)
const expiry = computed(() => {
  if (!cert.value) return null
  const d = new Date(cert.value.validTo)
  if (Number.isNaN(d.getTime())) return { text: cert.value.validTo, expired: false }
  return {
    text: d.toLocaleDateString(locale.value, { year: 'numeric', month: 'long', day: 'numeric' }),
    expired: d.getTime() < Date.now(),
  }
})

const field =
  'border-line bg-ground focus:border-ink h-9 w-full rounded-md border px-2.5 text-sm placeholder:text-ink-3'
</script>

<template>
  <aside
    id="settings-panel"
    ref="root"
    class="border-line bg-ground absolute inset-y-0 right-0 z-40 w-[min(24rem,100%)] overflow-y-auto border-l transition-transform duration-200 ease-out"
    :class="store.settingsOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full'"
    :inert="!store.settingsOpen || undefined"
    :aria-label="t('settings.title')"
  >
    <form class="flex flex-col gap-5 p-4" novalidate @submit.prevent="save">
      <div class="flex items-center justify-between">
        <h2 class="cap text-ink text-sm">
          <Icon name="sliders" class="size-[18px]" />{{ t('settings.title') }}
        </h2>
        <button
          type="button"
          class="btn-ico"
          :aria-label="t('settings.close')"
          v-tip="t('drawer.close')"
          @click="store.settingsOpen = false"
        >
          <Icon name="close" class="size-4" />
        </button>
      </div>

      <!-- Pi-holes configurados -->
      <section aria-labelledby="set-profiles-l" class="space-y-2">
        <h3 id="set-profiles-l" class="cap">{{ t('settings.profiles') }}</h3>
        <p class="hint">{{ t('settings.profilesHint') }}</p>
        <ul class="space-y-1" :aria-label="t('settings.profileList')">
          <li v-for="p in profiles" :key="p.id">
            <button
              type="button"
              class="row-btn border-line min-h-11 grid-cols-[1.25rem_1fr_auto] rounded-md border"
              :class="p.id === active.id && mode === 'edit' ? 'border-ink/60' : ''"
              :aria-current="p.id === active.id ? 'true' : undefined"
              :aria-label="
                p.id === active.id ? undefined : t('settings.profileSwitch', { name: p.name })
              "
              @click="pick(p.id)"
            >
              <Icon
                :name="p.id === active.id ? 'check' : 'globe'"
                class="size-4"
                :class="p.id === active.id ? 'text-mint' : 'text-ink-3'"
              />
              <span class="min-w-0">
                <span class="block truncate text-sm">{{ p.name }}</span>
                <span class="hint block truncate">{{ p.url }}</span>
              </span>
              <span class="hint flex items-center gap-1.5">
                <Icon v-if="p.tlsFingerprint" name="lock" class="size-3.5" />
                <span
                  v-if="p.apiVersion !== 'auto'"
                  class="border-line rounded border px-1 uppercase"
                  >{{ p.apiVersion }}</span
                >
                <span v-if="p.id === active.id" class="text-ink-2">{{
                  t('settings.profileActive')
                }}</span>
              </span>
            </button>
          </li>
        </ul>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            class="btn"
            :disabled="!canAdd || mode === 'new'"
            @click="startNew()"
          >
            <Icon name="plus" class="size-4" />{{ t('settings.add') }}
          </button>
          <button v-if="!discovering" type="button" class="btn" @click="runDiscover">
            <Icon name="search" class="size-4" />{{ t('settings.discover') }}
          </button>
          <button v-else type="button" class="btn" @click="cancelDiscover">
            <Icon name="close" class="size-4" />{{ t('settings.discoverCancel') }}
          </button>
        </div>
        <p v-if="!canAdd" class="hint">{{ t('settings.maxProfiles', { n: MAX_PROFILES }) }}</p>

        <!-- resultado del barrido de la red -->
        <div aria-live="polite">
          <p v-if="discovering" class="text-ink-2 flex items-center gap-2 text-xs">
            <Icon name="refresh" class="blink size-4" />{{ t('settings.discovering') }}
          </p>
          <p v-else-if="discoverFailed" class="flex items-center gap-2 text-xs">
            <Icon name="alert" class="size-4" />{{ t('settings.discoverError') }}
          </p>
          <p v-else-if="found && found.length === 0" class="hint">
            {{ t('settings.discoverEmpty') }}
          </p>
          <div v-else-if="found" class="space-y-1">
            <p class="hint">{{ t('settings.discoverFound', { n: found.length }) }}</p>
            <ul class="space-y-1">
              <li
                v-for="d in found"
                :key="d.url"
                class="border-line flex min-h-11 items-center gap-2 rounded-md border px-2 py-1"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm">{{ d.url }}</span>
                  <span class="hint block">Pi-hole {{ d.version }} · {{ tlsLabel(d.tls) }}</span>
                </span>
                <span v-if="known(d.url)" class="hint">{{ t('settings.discoverAdded') }}</span>
                <button
                  v-else
                  type="button"
                  class="btn"
                  :disabled="!canAdd"
                  :aria-label="t('settings.discoverUseAria', { url: d.url })"
                  @click="useFound(d)"
                >
                  {{ t('settings.discoverUse') }}
                </button>
              </li>
            </ul>
          </div>
        </div>
      </section>

      <!-- Conexión del Pi-hole activo o nuevo -->
      <fieldset class="space-y-3">
        <legend class="cap mb-2">{{ title }}</legend>
        <div>
          <label for="set-name" class="mb-1 block text-xs">{{ t('settings.name') }}</label>
          <input
            id="set-name"
            v-model="draft.name"
            maxlength="40"
            autocomplete="off"
            :placeholder="t('settings.namePh')"
            :class="field"
            :aria-invalid="!nameOk"
            :aria-describedby="nameOk ? undefined : 'set-name-h'"
          />
          <p v-if="!nameOk" id="set-name-h" class="hint text-ink mt-1">
            {{ t('settings.invalidName') }}
          </p>
        </div>
        <div>
          <label for="set-url" class="mb-1 block text-xs">{{ t('settings.url') }}</label>
          <input
            id="set-url"
            v-model="draft.url"
            type="url"
            inputmode="url"
            autocomplete="off"
            spellcheck="false"
            :class="field"
            :aria-invalid="!urlOk"
            aria-describedby="set-url-h"
          />
          <p id="set-url-h" class="hint mt-1" :class="urlOk ? '' : 'text-ink'">
            {{ urlOk ? t('settings.urlHint') : t('settings.invalidUrl') }}
          </p>
        </div>
        <div>
          <p id="set-api-l" class="mb-1.5 text-xs">{{ t('settings.apiVersion') }}</p>
          <div
            class="flex gap-1.5"
            role="group"
            aria-labelledby="set-api-l"
            aria-describedby="set-api-h"
          >
            <button
              v-for="v in apiVersions"
              :key="v.id"
              type="button"
              class="chip h-8"
              :aria-pressed="draft.apiVersion === v.id"
              @click="draft.apiVersion = v.id"
            >
              {{ v.id === 'auto' ? t(v.label) : v.label }}
            </button>
          </div>
          <p id="set-api-h" class="hint mt-1">{{ t('settings.apiHint') }}</p>
        </div>
        <p
          v-if="isV5"
          class="border-line flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs"
          role="note"
        >
          <Icon name="alert" class="mt-px size-4 shrink-0" />{{ t('settings.v5Warning') }}
        </p>
        <div>
          <label for="set-pw" class="mb-1 block text-xs">{{ t('settings.password') }}</label>
          <input
            id="set-pw"
            v-model="draft.password"
            type="password"
            autocomplete="new-password"
            :placeholder="
              mode === 'edit' && store.hasPassword ? '••••••••' : t('settings.passwordPh')
            "
            :class="field"
            aria-describedby="set-pw-h"
          />
          <p id="set-pw-h" class="hint mt-1 flex items-start gap-1.5">
            <Icon name="lock" class="mt-px size-3.5 shrink-0" />{{
              mode === 'edit' && store.hasPassword
                ? t('settings.passwordSaved')
                : t('settings.passwordNone')
            }}
          </p>
        </div>
        <p v-if="mode === 'edit' && active.tlsFingerprint" class="hint flex items-start gap-1.5">
          <Icon name="shield" class="mt-px size-3.5 shrink-0" />{{
            t('settings.pinned', { fp: shortFp(active.tlsFingerprint) })
          }}
        </p>

        <div v-if="mode === 'new'" class="flex">
          <button type="button" class="btn" @click="cancelNew">
            {{ t('settings.cancelNew') }}
          </button>
        </div>
        <div v-else>
          <button
            v-if="!confirmRemove"
            type="button"
            class="btn"
            :disabled="profiles.length <= 1"
            @click="askRemove"
          >
            <Icon name="trash" class="size-4" />{{ t('settings.remove') }}
          </button>
          <p v-if="profiles.length <= 1" class="hint mt-1">{{ t('settings.lastProfile') }}</p>
          <div
            v-if="confirmRemove"
            role="group"
            :aria-label="t('settings.remove')"
            class="border-line space-y-2 rounded-md border p-2.5"
          >
            <p class="text-xs">{{ t('settings.removeConfirm', { name: active.name }) }}</p>
            <div class="flex gap-2">
              <button type="button" class="btn btn-primary" @click="doRemove">
                {{ t('settings.removeYes') }}
              </button>
              <button ref="removeNo" type="button" class="btn" @click="confirmRemove = false">
                {{ t('settings.removeNo') }}
              </button>
            </div>
          </div>
        </div>
      </fieldset>

      <fieldset class="space-y-3">
        <legend class="cap mb-2">{{ t('settings.location') }}</legend>
        <p class="hint -mt-1">{{ t('settings.locationHint') }}</p>
        <p
          v-if="homeUnset"
          class="border-ink/40 flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs"
          role="note"
        >
          <Icon name="home" class="mt-px size-4 shrink-0" />{{ t('settings.homeUnset') }}
        </p>
        <div class="grid grid-cols-3 gap-2">
          <div>
            <label for="set-lat" class="mb-1 block text-xs">{{ t('settings.lat') }}</label
            ><input
              id="set-lat"
              v-model="draft.lat"
              inputmode="decimal"
              autocomplete="off"
              :placeholder="t('settings.latPh')"
              :class="field"
              :aria-invalid="!coordsOk"
            />
          </div>
          <div>
            <label for="set-lon" class="mb-1 block text-xs">{{ t('settings.lon') }}</label
            ><input
              id="set-lon"
              v-model="draft.lon"
              inputmode="decimal"
              autocomplete="off"
              :placeholder="t('settings.lonPh')"
              :class="field"
              :aria-invalid="!coordsOk"
            />
          </div>
          <div>
            <label for="set-lbl" class="mb-1 block text-xs">{{ t('settings.label') }}</label
            ><input
              id="set-lbl"
              v-model="draft.label"
              maxlength="4"
              autocomplete="off"
              :placeholder="t('settings.labelPh')"
              :class="field"
            />
          </div>
        </div>
        <p v-if="!coordsOk" class="hint text-ink">{{ t('settings.invalidCoords') }}</p>
      </fieldset>

      <div class="flex items-start justify-between gap-4">
        <div>
          <p id="set-geo-l" class="text-xs">{{ t('settings.geo') }}</p>
          <p class="hint mt-1">{{ t('settings.geoHint') }}</p>
        </div>
        <button
          type="button"
          role="switch"
          :aria-checked="store.settings.geoEnabled"
          aria-labelledby="set-geo-l"
          class="border-ink/40 relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-150"
          :class="store.settings.geoEnabled ? 'bg-ink' : 'bg-ground'"
          @click="toggleGeo"
        >
          <span
            class="absolute top-0.5 left-0.5 size-4 rounded-full transition-transform duration-150"
            :class="
              store.settings.geoEnabled ? 'bg-ground translate-x-5' : 'bg-ink-2 translate-x-0'
            "
          />
        </button>
      </div>

      <div>
        <p id="set-lang-l" class="mb-1.5 text-xs">{{ t('settings.lang') }}</p>
        <div class="flex gap-1.5" role="group" aria-labelledby="set-lang-l">
          <button
            v-for="l in ['es', 'en'] as const"
            :key="l"
            type="button"
            class="chip h-8 uppercase"
            :aria-pressed="store.settings.lang === l"
            @click="setLang(l)"
          >
            {{ l }}
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button type="submit" class="btn btn-primary" :disabled="!valid">
          {{ t('settings.save') }}
        </button>
        <button type="button" class="btn" :disabled="!valid || testing" @click="test">
          <Icon name="refresh" class="size-4" :class="testing ? 'blink' : ''" />{{
            testing ? t('settings.testing') : t('settings.test')
          }}
        </button>
        <span v-if="saved" class="text-ink-2 text-xs" role="status">{{ t('settings.saved') }}</span>
      </div>
      <p v-if="saveError" class="flex items-center gap-2 text-xs" role="alert">
        <Icon name="alert" class="size-4" />{{ t('settings.saveError') }}
      </p>

      <!-- resultado de la prueba -->
      <div v-if="result" ref="resultBox" class="space-y-2" role="status">
        <p class="flex items-center gap-2 text-xs" :class="resultOk ? 'text-mint' : 'text-ink'">
          <Icon :name="resultOk ? 'check' : 'alert'" class="size-4" />{{
            t('settings.result.' + resultKey)
          }}
        </p>
        <p v-if="result.version" class="hint">
          {{ t('settings.detected', { v: result.version }) }}
        </p>
      </div>

      <!-- certificado no fiable: el usuario compara la huella y decide -->
      <section v-if="cert" class="module space-y-2.5" :aria-label="t('settings.cert.title')">
        <h3 class="cap text-ink">
          <Icon name="shield" class="size-4" />{{ t('settings.cert.title') }}
        </h3>
        <p class="hint">{{ t('settings.cert.body') }}</p>
        <p
          v-if="certChanged"
          class="border-accent/60 text-ink flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs"
          role="alert"
        >
          <Icon name="alert" class="text-accent mt-px size-4 shrink-0" />{{
            t('settings.cert.changed', { fp: shortFp(active.tlsFingerprint ?? '') })
          }}
        </p>
        <dl class="space-y-2 text-xs">
          <div>
            <dt class="hint">{{ t('settings.cert.fingerprint') }}</dt>
            <dd class="mt-0.5 font-mono text-[0.8125rem] leading-snug break-all select-all">
              {{ prettyFp(cert.fingerprint) }}
            </dd>
          </div>
          <div>
            <dt class="hint">{{ t('settings.cert.subject') }}</dt>
            <dd class="mt-0.5 break-words">{{ cert.subject }}</dd>
          </div>
          <div v-if="expiry">
            <dt class="hint">{{ t('settings.cert.expires') }}</dt>
            <dd class="mt-0.5">
              {{ expiry.text
              }}<span v-if="expiry.expired" class="text-accent">
                · {{ t('settings.cert.expired') }}</span
              >
            </dd>
          </div>
        </dl>
        <button type="button" class="btn btn-primary w-full" :disabled="trusting" @click="trust">
          <Icon name="lock" class="size-4" />{{
            trusting ? t('settings.cert.trusting') : t('settings.cert.trust')
          }}
        </button>
        <p class="hint">{{ t('settings.cert.trustHint') }}</p>
        <p v-if="trustError" class="flex items-center gap-2 text-xs" role="alert">
          <Icon name="alert" class="size-4" />{{ t('settings.cert.trustError') }}
        </p>
      </section>

      <div class="border-line border-t pt-3">
        <p class="cap">{{ t('settings.shortcuts') }}</p>
        <p class="hint mt-1">{{ t('settings.shortcutsList') }}</p>
      </div>
    </form>
  </aside>
</template>
