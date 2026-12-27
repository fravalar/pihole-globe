<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'

/** Selector de idioma (ajustes y primer arranque). Se guarda al instante; App.vue aplica el `locale`. */
const { t } = useI18n()
const store = useFeedStore()
// hay dos instancias montadas a la vez en el primer arranque
const labelId = useId()
const failed = ref(false)
// SettingsPanel sigue montado: el aviso no debe sobrevivir a reabrirlo ni a un guardado posterior
watch([() => store.settingsOpen, () => store.settings.lang], () => (failed.value = false))

// cada idioma se nombra en sí mismo: no se traduce
const LANGS = [
  { id: 'es', name: 'Español' },
  { id: 'en', name: 'English' },
] as const

async function setLang(lang: 'es' | 'en') {
  failed.value = false
  try {
    await store.saveSettings({ lang })
  } catch {
    failed.value = true
  }
}
</script>

<template>
  <div>
    <p :id="labelId" class="mb-1.5 text-xs">{{ t('settings.lang') }}</p>
    <div class="flex gap-1.5" role="group" :aria-labelledby="labelId">
      <button
        v-for="l in LANGS"
        :key="l.id"
        type="button"
        class="chip h-8"
        :lang="l.id"
        :aria-pressed="store.settings.lang === l.id"
        @click="setLang(l.id)"
      >
        {{ l.name }}
      </button>
    </div>
    <p v-if="failed" class="mt-2 flex items-center gap-2 text-xs" role="alert">
      <Icon name="alert" class="size-4" />{{ t('settings.saveError') }}
    </p>
  </div>
</template>
