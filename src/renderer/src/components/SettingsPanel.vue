<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'
import { vTip } from './tip'

/**
 * Panel de ajustes deslizante (no modal: el globo y los paneles siguen vivos debajo). La contraseña es de solo
 * escritura: nunca se muestra, solo se reemplaza. Idioma y geolocalización se aplican al instante; URL, ubicación
 * y contraseña con "Guardar" (y "Probar conexión" guarda antes de probar).
 */
const { t } = useI18n()
const store = useFeedStore()

const root = ref<HTMLElement>()
const draft = reactive({ url: '', lat: '', lon: '', label: '', password: '' })
const saved = ref(false)
const testing = ref(false)
const result = ref<string | null>(null)
let opener: HTMLElement | null = null

const urlOk = computed(() => /^https?:\/\/\S+$/i.test(draft.url.trim()))
const lat = computed(() => Number(draft.lat))
const lon = computed(() => Number(draft.lon))
const coordsOk = computed(() => draft.lat.trim() !== '' && draft.lon.trim() !== '' && Number.isFinite(lat.value) && Number.isFinite(lon.value) && Math.abs(lat.value) <= 90 && Math.abs(lon.value) <= 180)
const valid = computed(() => urlOk.value && coordsOk.value)

watch(() => store.settingsOpen, async (open) => {
  if (open) {
    opener = document.activeElement as HTMLElement | null
    const s = store.settings
    Object.assign(draft, { url: s.piholeUrl, lat: String(s.home.lat), lon: String(s.home.lon), label: s.home.label, password: '' })
    saved.value = false
    result.value = null
    await nextTick()
    root.value?.querySelector<HTMLElement>('input')?.focus()
  } else if (opener?.isConnected) {
    opener.focus()
    opener = null
  }
})

async function persist() {
  await store.saveSettings({ piholeUrl: draft.url.trim(), home: { lat: lat.value, lon: lon.value, label: draft.label.trim() || 'ES' } })
  if (draft.password) {
    await store.savePassword(draft.password)
    draft.password = ''
  }
}

async function save() {
  if (!valid.value) return
  await persist()
  saved.value = true
}

async function test() {
  if (!valid.value || testing.value) return
  testing.value = true
  result.value = null
  await persist()
  const r = await store.testConnection()
  result.value = ({ ok: 'ok', 'auth-failed': 'authFailed', unreachable: 'unreachable', error: 'error', idle: 'idle', connecting: 'connecting' } as const)[r]
  testing.value = false
}

watch(draft, () => { saved.value = false })
const setLang = (lang: 'es' | 'en') => store.saveSettings({ lang })
const toggleGeo = () => store.saveSettings({ geoEnabled: !store.settings.geoEnabled })

const field = 'border-line bg-ground focus:border-ink h-9 w-full rounded-md border px-2.5 text-sm placeholder:text-ink-3'
</script>

<template>
  <aside
    id="settings-panel" ref="root"
    class="border-line bg-ground absolute inset-y-0 right-0 z-40 w-[min(24rem,100%)] overflow-y-auto border-l transition-transform duration-200 ease-out"
    :class="store.settingsOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full'"
    :inert="!store.settingsOpen || undefined"
    :aria-label="t('settings.title')"
  >
    <form class="flex flex-col gap-5 p-4" novalidate @submit.prevent="save">
      <div class="flex items-center justify-between">
        <h2 class="cap text-ink text-sm"><Icon name="sliders" class="size-[18px]" />{{ t('settings.title') }}</h2>
        <button type="button" class="btn-ico" :aria-label="t('settings.close')" v-tip="t('drawer.close')" @click="store.settingsOpen = false"><Icon name="close" class="size-4" /></button>
      </div>

      <fieldset class="space-y-3">
        <legend class="cap mb-2">{{ t('settings.connection') }}</legend>
        <div>
          <label for="set-url" class="mb-1 block text-xs">{{ t('settings.url') }}</label>
          <input id="set-url" v-model="draft.url" type="url" inputmode="url" autocomplete="off" spellcheck="false" :class="field" :aria-invalid="!urlOk" aria-describedby="set-url-h" />
          <p id="set-url-h" class="hint mt-1" :class="urlOk ? '' : 'text-ink'">{{ urlOk ? t('settings.urlHint') : t('settings.invalidUrl') }}</p>
        </div>
        <div>
          <label for="set-pw" class="mb-1 block text-xs">{{ t('settings.password') }}</label>
          <input id="set-pw" v-model="draft.password" type="password" autocomplete="new-password" :placeholder="store.hasPassword ? '••••••••' : t('settings.passwordPh')" :class="field" aria-describedby="set-pw-h" />
          <p id="set-pw-h" class="hint mt-1 flex items-start gap-1.5"><Icon name="lock" class="mt-px size-3.5 shrink-0" />{{ store.hasPassword ? t('settings.passwordSaved') : t('settings.passwordNone') }}</p>
        </div>
      </fieldset>

      <fieldset class="space-y-3">
        <legend class="cap mb-2">{{ t('settings.location') }}</legend>
        <p class="hint -mt-1">{{ t('settings.locationHint') }}</p>
        <div class="grid grid-cols-3 gap-2">
          <div><label for="set-lat" class="mb-1 block text-xs">{{ t('settings.lat') }}</label><input id="set-lat" v-model="draft.lat" inputmode="decimal" autocomplete="off" :class="field" :aria-invalid="!coordsOk" /></div>
          <div><label for="set-lon" class="mb-1 block text-xs">{{ t('settings.lon') }}</label><input id="set-lon" v-model="draft.lon" inputmode="decimal" autocomplete="off" :class="field" :aria-invalid="!coordsOk" /></div>
          <div><label for="set-lbl" class="mb-1 block text-xs">{{ t('settings.label') }}</label><input id="set-lbl" v-model="draft.label" maxlength="4" autocomplete="off" :class="field" /></div>
        </div>
        <p v-if="!coordsOk" class="hint text-ink">{{ t('settings.invalidCoords') }}</p>
      </fieldset>

      <div class="flex items-start justify-between gap-4">
        <div>
          <p id="set-geo-l" class="text-xs">{{ t('settings.geo') }}</p>
          <p class="hint mt-1">{{ t('settings.geoHint') }}</p>
        </div>
        <button type="button" role="switch" :aria-checked="store.settings.geoEnabled" aria-labelledby="set-geo-l" class="border-ink/40 relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-150" :class="store.settings.geoEnabled ? 'bg-ink' : 'bg-ground'" @click="toggleGeo">
          <span class="absolute top-0.5 left-0.5 size-4 rounded-full transition-transform duration-150" :class="store.settings.geoEnabled ? 'bg-ground translate-x-5' : 'bg-ink-2 translate-x-0'" />
        </button>
      </div>

      <div>
        <p id="set-lang-l" class="mb-1.5 text-xs">{{ t('settings.lang') }}</p>
        <div class="flex gap-1.5" role="group" aria-labelledby="set-lang-l">
          <button v-for="l in (['es', 'en'] as const)" :key="l" type="button" class="chip h-8 uppercase" :aria-pressed="store.settings.lang === l" @click="setLang(l)">{{ l }}</button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button type="submit" class="btn btn-primary" :disabled="!valid">{{ t('settings.save') }}</button>
        <button type="button" class="btn" :disabled="!valid || testing" @click="test"><Icon name="refresh" class="size-4" :class="testing ? 'blink' : ''" />{{ testing ? t('settings.testing') : t('settings.test') }}</button>
        <span v-if="saved" class="text-ink-2 text-xs" role="status">{{ t('settings.saved') }}</span>
      </div>
      <p v-if="result" class="flex items-center gap-2 text-xs" :class="result === 'ok' ? 'text-mint' : 'text-ink'" role="status">
        <Icon :name="result === 'ok' ? 'check' : 'alert'" class="size-4" />{{ t('settings.result.' + result) }}
      </p>

      <div class="border-line border-t pt-3">
        <p class="cap">{{ t('settings.shortcuts') }}</p>
        <p class="hint mt-1">{{ t('settings.shortcutsList') }}</p>
      </div>
    </form>
  </aside>
</template>
