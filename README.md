# Pi-hole Globe

App de escritorio (Windows, Electron) que convierte las consultas DNS de tu Pi-hole en un dashboard visual: un globo 3D donde cada consulta es un arco, bloqueada o permitida, más paneles de actividad. Pensada para dejarla encendida en un segundo monitor, de noche.

![Dashboard con el globo 3D, KPIs y paneles](docs/screenshots/dashboard.png)

> Las capturas usan el modo demo (datos ficticios). Aun así, IPs, MAC, nombres de cliente y fabricantes están ocultos con un mosaico para que no se filtre nada de una red real.

## Qué hace

- **Globo 3D** con un arco por consulta. Anillo menta = bloqueada, crema = permitida; el naranja queda para lo grave (malware, phishing, picos anómalos). Filtros por categoría, giro automático, pausa y velocidad x1/x2/x3.
- **KPIs**: consultas, % bloqueadas, clientes activos, dominios únicos y caché, con medidor de amenaza.
- **Clientes de la red**: búsqueda por IP, nombre, MAC o fabricante, ordenación y selección múltiple. Al elegir clientes, el globo y todos los paneles se filtran por ellos.
- **Cajón de cliente** con lo que el Pi-hole sabe de él (MAC, fabricante, IPs, interfaz, primera y última consulta) y lo medido en la sesión.
- **Paneles**: LIVE, consultas por segundo, top dominios bloqueados y permitidos, categorías, severidad y detalle por país.
- **Varios Pi-hole**: perfiles con descubrimiento automático en la red local.

| Cajón de cliente                                                | Filtrado por varios clientes                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| ![Cajón de detalle de un cliente](docs/screenshots/cliente.png) | ![Dashboard filtrado por dos clientes](docs/screenshots/filtro-clientes.png) |

## Origen de los datos

- Pi-hole **v6** (`/api/*`) y **v5** (`/admin/api.php`). Solo lectura: autenticación y peticiones GET.
- No hay ninguna URL fija en el código: en el primer arranque la app queda a la espera hasta que configures tu Pi-hole (a mano o con "Buscar Pi-hole en mi red").
- Pi-hole no informa del país de cada consulta. El origen del arco es el país de la IP del dominio consultado (resolución DNS aparte + base DB-IP Lite offline). El destino es tu casa, deducida al primer arranque de la zona horaria y el idioma del sistema; se cambia en ajustes.

## Privacidad y seguridad

- La contraseña del Pi-hole se guarda cifrada con `safeStorage` de Electron. Nunca va al repositorio, a los logs ni al renderer.
- Electron con `contextIsolation`, `sandbox`, sin `nodeIntegration`, CSP estricta e IPC tipado.
- Para ubicar el servidor de un dominio, la app resuelve su IP con un resolver DNS externo distinto del Pi-hole (por defecto Quad9, DoH). Cada dominio público nuevo que consulte cualquier equipo de la red sale a ese resolver; no se envía qué equipo lo consultó, pero el resolver ve tu IP pública. Los dominios locales no salen. Se puede desactivar con el ajuste `geoEnabled`, y entonces no se hace ninguna petición de red para geolocalizar.

## Requisitos

- Node.js (versión par, LTS) y npm.
- Un Pi-hole v5 o v6 accesible desde tu red.

## Puesta en marcha

```bash
npm install

# base de geolocalización DB-IP Lite (no se incluye en el repositorio)
node scripts/fetch-geo.mjs

# app de escritorio en desarrollo
npm run dev
```

Si tu Pi-hole bloquea `download.db-ip.com`, la descarga de la base fallará con un error de DNS: permítelo temporalmente o ejecuta el script desde otra red.

### Modo demo en el navegador

Sin Electron ni Pi-hole, con datos ficticios (`MockFeed`):

```bash
npm run dev:web   # http://127.0.0.1:5199/
```

El modo demo solo existe en este build; el de escritorio no incluye datos de ejemplo.

### Empaquetar para Windows

```bash
npm run dist      # genera release/pihole-globe-win32-x64
```

## Scripts

| Script            | Qué hace                                                     |
| ----------------- | ------------------------------------------------------------ |
| `npm run dev`     | Electron en desarrollo (electron-vite).                      |
| `npm run dev:web` | Solo el renderer en el navegador, con datos de demostración. |
| `npm run build`   | Compila main, preload y renderer.                            |
| `npm run dist`    | Compila y empaqueta con `@electron/packager` (Windows x64).  |
| `npm run icon`    | Regenera los iconos de `build/`.                             |
| `npm test`        | Tests con Vitest.                                            |

## Atajos de teclado

| Tecla          | Acción                    |
| -------------- | ------------------------- |
| `Espacio`      | Pausar o reanudar         |
| `1` `2` `3`    | Velocidad x1, x2, x3      |
| `R`            | Giro automático del globo |
| `F`            | Pantalla completa         |
| `/` o `Ctrl+F` | Buscar cliente            |
| `Esc`          | Cerrar paneles y cajones  |

## Stack

Electron, Vue 3 (Pinia, vue-i18n), three.js, Tailwind CSS 4, Vite (electron-vite), TypeScript y Vitest. Lector de geolocalización: `maxmind`.

## Documentación del proyecto

- [PRODUCT.md](PRODUCT.md): qué es, datos, semántica de color y restricciones.
- [DESIGN.md](DESIGN.md): tokens, layout, componentes y estados.
- [CREDITS.md](CREDITS.md): atribuciones, entre ellas DB-IP Lite (CC BY 4.0).

## Créditos

IP Geolocation by [DB-IP](https://db-ip.com), base "DB-IP Lite Country" bajo licencia [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Detalle completo en [CREDITS.md](CREDITS.md).
