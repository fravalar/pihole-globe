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

Barra de KPIs arriba (amenaza + 5 cifras + conexión y ajustes) · tres columnas: izquierda LIVE y clientes LAN, centro globo con filtros por categoría y controles, derecha consultas/s, top dominios, categorías y severidad. Los cajones de detalle y el panel de ajustes se deslizan sobre el globo sin empujar el layout (el globo no se redimensiona). En alturas <= 820 px los subtítulos de panel se ocultan para que quepan los datos y la lista de clientes muestra 3 filas en lugar de 6.

Componentes de clientes de red:

- `ClientsPanel` (columna izquierda, bajo LIVE): búsqueda (IP, nombre, MAC, fabricante), orden con dirección y lista de filas. Cada fila: punto de actividad (relleno = consulta en el último minuto), nombre o IP, IP y fabricante, total, barra total/bloqueadas (menta), % de bloqueo, glifo de la categoría dominante y mini línea de actividad de la sesión (`charts/MiniSpark.vue`). Selección múltiple: clic = única o alternar; Ctrl/Mayús-clic o casilla = suma. Foco itinerante (una parada de tabulador en la lista, flechas entre filas). "Ver los N" la expande a todos y reparte la columna 3:1 con LIVE; las listas largas usan `content-visibility`. Con un solo cliente se ocultan búsqueda y orden.
- Barra de filtros activos (`GlobeStage`, abajo en el globo): resumen "N clientes · X consultas · Y% bloqueadas" (totales de Pi-hole si los hay; si no, estimación de la sesión, y lo dice el tooltip), un chip por cliente (hasta 4, luego "+N más"), chips de categoría y país, "Limpiar todo". Se aparta de los cajones abiertos.
- `ClientDrawer`: cajón de cliente desde el borde izquierdo (el de consulta/país entra por la derecha, así conviven). Solo muestra lo que el Pi-hole sabe (MAC, fabricante, IPs, interfaz, primera vez visto, última consulta, consultas históricas): lo ausente se omite, nunca se rellena. Debajo, lo medido en la sesión: categorías, severidad, consultas/s, dominios, tipos de consulta, países y consultas recientes.
- `ViewTag`: etiqueta "filtrado: N clientes" en LIVE y KPIs; en las cabeceras estrechas va compacta (icono y número). Con clientes elegidos, KPIs y paneles leen las vistas `view*` del store. La caché y el pico anómalo son globales y no se muestran por cliente.
- `WelcomeSetup`: sin URL de Pi-hole (`store.needsSetup`) sustituye a los paneles: una frase, la leyenda del globo, "Buscar Pi-hole en mi red" (resultados que crean el perfil) y "Configurar a mano". Ningún texto asume Pi-hole, red ni país. Arriba a la derecha, `LangPicker` (Español/English, el mismo de ajustes) aplica y guarda el idioma al instante.

## Estados

Cada panel: cargando (esqueleto), vacío (explica cómo generar tráfico), error (texto corto + banner global con reintento y enlace a ajustes), pausado (etiqueta en LIVE y en el globo), geolocalización desactivada (aviso con acceso a ajustes).

## Atajos

Espacio pausa, 1/2/3 velocidad, R giro del globo, F pantalla completa, `/` o Ctrl+F enfocan la búsqueda de clientes, Esc cierra paneles y cajones (ajustes, cliente, consulta/país). En la lista de clientes: flechas entre filas, Espacio/Intro filtra, Ctrl o Mayús con Espacio/Intro suma a la selección.
