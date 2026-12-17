# PRODUCT: Pi-hole Globe

## Qué es
App de escritorio (Windows, Electron) que convierte las consultas DNS del Pi-hole del usuario en un dashboard visual: un globo 3D donde cada consulta es un arco, bloqueada o permitida, más paneles de actividad. Uso doméstico, un solo usuario.

## Modo
Operate (el usuario monitoriza), con acabado de portfolio. Se deja encendida en un segundo monitor, de noche, con poca luz.

## Dirección visual (pinada por el usuario)
Igual que el playground three.js del portfolio (`P:\Personales\portfolio\src\playground\threejs\cyber`): fondo casi negro `#0b0b0d`, tinta crema, acento naranja-rojo, Bebas Neue para cifras y JetBrains Mono para datos, globo de puntos con resplandor. No proponer otro mundo visual.

## Datos
- Origen: API v6 de Pi-hole en `http://192.168.1.33:8082` (Umbrel). Solo lectura (auth + GET).
- Pi-hole no da país: el origen de cada arco es el país de la IP del dominio consultado (resolución DNS aparte + DB-IP Lite offline). El destino es la casa del usuario (España por defecto).

## Semántica de color
Bloquear = la defensa funcionó. Arcos por categoría; anillo menta = bloqueada, neutro = permitida; el rojo-naranja solo para lo grave (malware/phishing, picos anómalos).

## Paneles
KPIs (consultas, % bloqueadas, clientes, dominios únicos, caché + medidor), LIVE, top dominios bloqueados/permitidos, ranking por IP cliente LAN (filtra el globo), consultas/s, categorías, detalle por país.

## Restricciones
- La contraseña del Pi-hole se guarda cifrada con `safeStorage`; nunca en repo, logs ni renderer.
- Electron: `contextIsolation`, `sandbox`, sin `nodeIntegration`, CSP estricta, IPC tipado.
- Dependencias: última estable con ≥ 7 días, sin deprecadas, `npm audit` limpio. Tests de Playwright siempre headless.
- Atribución obligatoria de DB-IP Lite (CC BY 4.0) en `CREDITS.md`.
- No tocar el repo del portfolio (solo lectura; se copia y adapta).
