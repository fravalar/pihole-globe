import './tip.css'

/**
 * Tooltip propio: un único elemento `popover` (capa superior) que se coloca encima del elemento con una flecha CSS.
 * Si no cabe arriba, pasa a abajo. Adaptado del portfolio, sin directiva de Vue.
 */
const GAP = 9
const DELAY = 160
let el: HTMLDivElement | undefined
let current: HTMLElement | null = null
let timer = 0

function node(): HTMLDivElement {
  if (el) return el
  el = document.createElement('div')
  el.className = 'gl-tip'
  el.setAttribute('popover', 'manual')
  el.setAttribute('role', 'tooltip')
  document.body.appendChild(el)
  return el
}

function place(target: HTMLElement, text: string): void {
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
  if (fresh) requestAnimationFrame(() => t.classList.add('gl-tip-on'))
  else t.classList.add('gl-tip-on')
}

function hide(target?: HTMLElement): void {
  if (target && current !== target) return
  clearTimeout(timer)
  current = null
  if (el?.matches(':popover-open')) {
    el.classList.remove('gl-tip-on')
    el.hidePopover()
  }
}

function show(target: HTMLElement, text: string): void {
  if (!text) return
  clearTimeout(timer)
  current = target
  if (el?.matches(':popover-open')) place(target, text)
  else
    timer = window.setTimeout(() => {
      if (current === target) place(target, text)
    }, DELAY)
}

/** Tooltip para elementos creados a mano (las etiquetas del globo). Devuelve la función que lo desengancha. */
export function bindTip(t: HTMLElement, text: () => string): () => void {
  const enter = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') show(t, text())
  }
  const leave = () => hide(t)
  t.addEventListener('pointerenter', enter)
  t.addEventListener('pointerleave', leave)
  t.addEventListener('pointerdown', leave)
  return () => {
    hide(t)
    t.removeEventListener('pointerenter', enter)
    t.removeEventListener('pointerleave', leave)
    t.removeEventListener('pointerdown', leave)
  }
}
