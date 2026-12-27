# pihole-globe

Squad: desktop, vue, git
Stack: desktop: dependencia electron; vue: dependencia vue
Deps principales: @fontsource-variable/jetbrains-mono, @fontsource/bebas-neue, maxmind, pinia, three, vue, vue-i18n, world-atlas

## Comandos

- `npm run dev`
- `npm run build`
- `npm run preview`
- `npm run test`

## Flujo

- Tarea = rama + worktree propios (`git-pmo`). Cierre: commit + merge a `qa`. `qa` → `main` solo a petición del usuario.
- Sin tests por tarea: reviewer + lint/formato/typecheck. Suite completa + audit + reviewer al mergear `qa` en `main`.
- Lint `oxlint`, formato `oxfmt`. Deps: última estable ≥ 7 días.
