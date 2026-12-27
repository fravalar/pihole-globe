import './tip.css'
import type { Directive } from 'vue'

/**
 * Tooltip propio (portado del portfolio): un único elemento `popover` en la capa superior, así queda por encima
 * de paneles con overflow. Se coloca encima del elemento con una flecha CSS; si no cabe arriba, pasa abajo.
 * Se muestra con ratón y con foco de teclado.
 */
const GAP = 9
const DELAY = 160
let el: HTMLDivElement | undefined
let current: HTMLElement | null = null
let timer = 0

function node() {
  if (el) return el
  el = document.createElement('div')
  el.className = 'cy-tip'
  el.setAttribute('popover', 'manual')
  el.setAttribute('role', 'tooltip')
  document.body.appendChild(el)
  return el
}

function place(target: HTMLElement, text: string) {
  const t = node()
  t.textContent = text
  const fresh = !t.matches(':popover-open')
  if (fresh) t.showPopover()
  const r = target.getBoundingClientRect()
  const w = t.offsetWidth
  const h = t.offsetHeight
  const vw = document.documentElement.clientWidth
  const cx = r.left + r.width / 2
  const left = Math.max(8, Math.min(vw - w - 8, cx - w / 2))
  const above = r.top - h - GAP >= 8
  t.dataset.side = above ? 'top' : 'bottom'
  t.style.left = `${left}px`
  t.style.top = `${above ? r.top - h - GAP : r.bottom + GAP}px`
  t.style.setProperty('--ax', `${Math.max(10, Math.min(w - 10, cx - left))}px`)
  if (fresh) requestAnimationFrame(() => t.classList.add('cy-tip-on'))
  else t.classList.add('cy-tip-on')
}

function hide(target?: HTMLElement) {
  if (target && current !== target) return
  clearTimeout(timer)
  current = null
  if (el?.matches(':popover-open')) {
    el.classList.remove('cy-tip-on')
    el.hidePopover()
  }
}

function show(target: HTMLElement, immediate = false) {
  const text = target.dataset.tip
  if (!text) return
  clearTimeout(timer)
  current = target
  const open = !!el?.matches(':popover-open')
  if (immediate || open) place(target, text)
  else
    timer = window.setTimeout(() => {
      if (current === target) place(target, text)
    }, DELAY)
}

/** `v-tip="texto"`: muestra el texto al pasar el ratón o al enfocar con teclado. */
export const vTip: Directive<HTMLElement | SVGElement, string | undefined> = {
  mounted(t, b) {
    const h = t as HTMLElement
    h.dataset.tip = b.value ?? ''
    h.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') show(h)
    })
    h.addEventListener('pointerleave', () => hide(h))
    h.addEventListener('pointerdown', () => hide(h))
    h.addEventListener('focus', () => {
      if (h.matches(':focus-visible')) show(h, true)
    })
    h.addEventListener('blur', () => hide(h))
  },
  updated(t, b) {
    const h = t as HTMLElement
    h.dataset.tip = b.value ?? ''
    if (current === h) {
      if (b.value) place(h, b.value)
      else hide(h)
    }
  },
  beforeUnmount(t) {
    hide(t as HTMLElement)
  },
}
