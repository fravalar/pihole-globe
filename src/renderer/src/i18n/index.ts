import { createI18n } from 'vue-i18n'
import en from './en'
import es from './es'

/** es por defecto; la preferencia se guarda en los ajustes de la app (AppSettings.lang). */
export const i18n = createI18n({
  legacy: false,
  locale: 'es',
  fallbackLocale: 'es',
  messages: { es, en },
})

export function setLocale(lang: 'es' | 'en') {
  i18n.global.locale.value = lang
  if (typeof document !== 'undefined') document.documentElement.lang = lang
}
