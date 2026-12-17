<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeedStore } from '../stores/feed'
import Icon from './Icon.vue'

/** Banner de error de conexión o contraseña: explica el problema y ofrece reintentar o abrir ajustes. */
const { t } = useI18n()
const store = useFeedStore()
const emit = defineEmits<{ settings: [] }>()

const message = computed(() => {
  if (store.conn === 'auth-failed') return t('banner.authFailed')
  if (store.conn === 'unreachable') return t('banner.unreachable', { url: store.settings.piholeUrl })
  return t('banner.error')
})
const retrying = computed(() => store.conn === 'connecting')
</script>

<template>
  <div v-if="store.isError" role="alert" class="flex items-center gap-3 border-b border-ink/40 bg-[#1b1a1c] px-4 py-2 text-sm">
    <Icon name="alert" class="size-5 shrink-0" />
    <p class="min-w-0 flex-1">{{ message }}</p>
    <button class="btn" @click="store.retry()"><Icon name="refresh" class="size-4" />{{ t('banner.retry') }}</button>
    <button class="btn" @click="emit('settings')"><Icon name="sliders" class="size-4" />{{ t('banner.openSettings') }}</button>
  </div>
  <div v-else-if="retrying && store.loaded" class="sr-only" role="status">{{ t('conn.connecting') }}</div>
</template>
