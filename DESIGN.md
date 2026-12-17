# DESIGN: Pi-hole Globe

Dirección pinada por el usuario: la del playground three.js del portfolio (cyber). Este documento recoge lo que el código del dashboard ya decide; no propone otro mundo visual.

## Modo y escena
Operate. Segundo monitor, de noche, poca luz. Fondo casi negro, tinta crema, lectura de un vistazo.

## Tokens (src/renderer/src/style.css, `@theme`)
- Superficies: `ground #0b0b0d`, `panel #111114`, línea `line #26262b`.
- Tinta: `ink #efeae0` (crema), `ink-2 #b9b4a8` (9:1), `ink-3 #8f8b82` (5.6:1). Texto secundario siempre con estos sólidos, nunca opacidades bajas.
- Semántica: `mint #5eead4` = bloqueada (la defensa funcionó); crema tenue = permitida o en caché; `accent #ff5a1f` SOLO para lo grave (malware, severidad alta o crítica, picos anómalos, tramos altos del medidor). Foco y selección van en crema, no en acento.
- Categorías (color + glifo propio, `components/catalog.ts`): anuncios ámbar + megáfono, rastreo lavanda + ojo, malware acento + bicho, telemetría azul + onda, otros gris + globo.
- Tipo: Bebas Neue para cifras (`.fig`, 2.5rem; 3.5rem en el cajón), JetBrains Mono para todo lo demás. Escala fija en rem: 0.75 / 0.8125 / 0.875 / 0.9375. Cifras tabulares.
- Movimiento: 150-250 ms, solo para estado (fila nueva, cajón, tooltip, conmutadores). Sin animación decorativa; `prefers-reduced-motion` lo anula.

## Layout
Barra de KPIs arriba (amenaza + 5 cifras + conexión y ajustes) · tres columnas: izquierda LIVE y clientes LAN, centro globo con filtros por categoría y controles, derecha consultas/s, top dominios, categorías y severidad. El cajón de detalle (consulta/país) y el panel de ajustes se deslizan sobre el globo sin empujar el layout (el globo no se redimensiona). En alturas <= 820 px los subtítulos de panel se ocultan para que quepan los datos.

## Estados
Cada panel: cargando (esqueleto), vacío (explica cómo generar tráfico), error (texto corto + banner global con reintento y enlace a ajustes), pausado (etiqueta en LIVE y en el globo), geolocalización desactivada (aviso con acceso a ajustes).

## Atajos
Espacio pausa, 1/2/3 velocidad, F pantalla completa, Esc cierra paneles.
