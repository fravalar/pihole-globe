# Pi-hole Globe

App de escritorio para Windows, macOS y Linux que convierte las consultas DNS de tu Pi-hole en un dashboard visual: un globo 3D donde cada consulta es un arco, bloqueada o permitida, más paneles de actividad. Pensada para dejarla encendida en un segundo monitor, de noche.

Versión en inglés: [README.md](README.md). Cambios por versión: [CHANGELOG.es.md](CHANGELOG.es.md).

![Dashboard con el globo 3D, KPIs y paneles](docs/screenshots/dashboard.png)

> Las capturas usan el modo demo (datos ficticios). Aun así, IPs, MAC, nombres de cliente y fabricantes están ocultos con un mosaico para que no se filtre nada de una red real.

## Descarga e instalación

Descarga los instaladores desde [GitHub Releases](https://github.com/fravalar/pihole-globe/releases). No necesitas Node.js para usarla.

| Sistema                | Fichero                                    | Notas                                    |
| ---------------------- | ------------------------------------------ | ---------------------------------------- |
| Windows (64 bits)      | `pihole-globe-0.1.0-win-x64.exe`           | Instalador NSIS                          |
| macOS (Intel)          | `pihole-globe-0.1.0-mac-x64.dmg`           |                                          |
| macOS (Apple Silicon)  | `pihole-globe-0.1.0-mac-arm64.dmg`         | Chip M1 o posterior                      |
| Linux (x86_64)         | `pihole-globe-0.1.0-linux-x86_64.AppImage` | Ver aviso de sandbox más abajo           |
| Linux (Debian, Ubuntu) | `pihole-globe-0.1.0-linux-amd64.deb`       | Recomendado, sobre todo en Ubuntu 24.04+ |

Los instaladores no están firmados con un certificado de pago, así que el sistema avisa la primera vez.

### Windows

1. Ejecuta `pihole-globe-0.1.0-win-x64.exe`.
2. Antes de seguir, [comprueba la descarga](#comprobar-la-descarga). SmartScreen mostrará «Windows protegió tu PC». Pulsa **Más información** y después **Ejecutar de todas formas**.

### macOS

1. Abre el `.dmg` que corresponda a tu Mac (Intel o Apple Silicon; en el menú Apple, «Acerca de este Mac» indica el chip) y arrastra la app a Aplicaciones.
2. Antes de abrirla, [comprueba la descarga](#comprobar-la-descarga). Al abrirla, Gatekeeper avisa de que no se ha podido verificar el desarrollador. Ve a **Ajustes del Sistema → Privacidad y seguridad**, busca el aviso de la app y pulsa **Abrir igualmente**.

La app va firmada de forma ad hoc y no está notarizada. Esto solo afecta a la primera apertura.

### Linux

- **Debian y Ubuntu (recomendado):** `sudo apt install ./pihole-globe-0.1.0-linux-amd64.deb`. El paquete incluye un perfil de AppArmor que permite el sandbox de Electron en Ubuntu 24.04 o posterior.
- **AppImage:** `chmod +x pihole-globe-0.1.0-linux-x86_64.AppImage` y ejecútalo. La app nunca se ejecuta sin el sandbox de Chromium: si tu sistema no lo permite (habitual en Ubuntu 24.04 o posterior, porque el AppImage no incluye el perfil de AppArmor), muestra un error y se cierra, o no llega a arrancar. En ese caso usa el `.deb`.

### Comprobar la descarga

Cada release incluye `SHA256SUMS.txt`. Compara la suma del instalador con la publicada:

- Linux: `sha256sum -c --ignore-missing SHA256SUMS.txt`
- macOS: `shasum -a 256 -c --ignore-missing SHA256SUMS.txt`
- Windows (PowerShell): `Get-FileHash .\pihole-globe-0.1.0-win-x64.exe -Algorithm SHA256`

### Actualizar y desinstalar

- **Actualizar:** no hay actualizador automático. Instala la versión nueva encima de la anterior. Tus ajustes y contraseñas se conservan, porque están en la carpeta de datos.
- **Desinstalar:** en Windows, desde Configuración → Aplicaciones; en macOS, arrastra la app a la papelera; en Linux, con el gestor de paquetes o borrando el AppImage. Desinstalar en Windows conserva la carpeta de datos. Para borrar también los ajustes, elimina la carpeta de datos (ver más abajo).

## Primer arranque

Sin Pi-hole configurado, la app no muestra datos: muestra la pantalla «Conecta tu Pi-hole» hasta que indiques uno. Esa pantalla tiene un selector de idioma (Español o English; español por defecto), que se aplica y se guarda al instante.

1. **Buscar Pi-hole en mi red:** escanea la red local solo cuando lo pulsas. Cada resultado muestra su URL, la versión (v5 o v6) y si el HTTPS es de confianza. **Usar este** crea el perfil; si el Pi-hole pide contraseña, se abre Ajustes para introducirla.
2. **Configurarlo a mano:** en Ajustes → Pi-holes, escribe la URL (por ejemplo `http://pi.hole` o `http://192.168.1.10:8080`) y la contraseña de la API de tu Pi-hole. Pulsa **Probar conexión** y después **Guardar**.
3. **Certificado no reconocido:** si el Pi-hole usa HTTPS con un certificado autofirmado, la app muestra su huella SHA-256. Compárala con la de tu Pi-hole antes de confiar. **Confiar en este certificado** fija solo esa huella; si el certificado cambia, la app avisa.
4. **Destino de los arcos (casa):** se deduce al primer arranque de la zona horaria y del idioma del sistema. Cámbialo en Ajustes → Destino de los arcos con latitud, longitud y etiqueta.

Ajustes también permite elegir idioma, activar o desactivar la geolocalización de dominios y configurar hasta 10 Pi-hole, cada uno con su propia contraseña.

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
- Pi-hole v5 está fuera de soporte: las categorías son aproximadas y no hay nombres de listas.
- No hay ninguna URL fija en el código: en el primer arranque la app queda a la espera hasta que configures tu Pi-hole (a mano o con «Buscar Pi-hole en mi red»).
- Pi-hole no informa del país de cada consulta. El origen del arco es el país de la IP del dominio consultado (resolución DNS aparte + base DB-IP Lite offline). El destino es tu casa, ver «Primer arranque».

## Privacidad y seguridad

- La contraseña del Pi-hole se guarda cifrada con el almacén de Electron (`safeStorage`) y nunca va al repositorio, a los logs ni a la interfaz. Si el sistema no ofrece cifrado, la app no guarda la contraseña y muestra un error al guardar.
- Electron con `contextIsolation`, `sandbox`, sin `nodeIntegration`, CSP estricta e IPC tipado. El AppImage se niega a arrancar sin el sandbox.
- Para ubicar el servidor de un dominio, la app resuelve su IP con un resolver DNS externo distinto del Pi-hole (por defecto Quad9, DoH). Cada dominio público nuevo que consulte cualquier equipo de la red sale a ese resolver; no se envía qué equipo lo consultó, pero el resolver ve tu IP pública. Los dominios locales no salen. Se puede desactivar con el ajuste `geoEnabled`, y entonces no se hace ninguna petición de red para geolocalizar.

## Atajos de teclado

| Tecla                   | Acción                                      |
| ----------------------- | ------------------------------------------- |
| `Espacio`               | Pausar o reanudar                           |
| `1` `2` `3`             | Velocidad x1, x2, x3                        |
| `R`                     | Giro automático del globo                   |
| `F`                     | Pantalla completa                           |
| `/`, `Ctrl+F` o `Cmd+F` | Buscar cliente (con un Pi-hole configurado) |
| `Esc`                   | Cerrar ajustes, cajones y paneles           |

## Carpeta de datos

Ajustes, perfiles y contraseñas cifradas se guardan en:

| Sistema | Ruta                                         |
| ------- | -------------------------------------------- |
| Windows | `%APPDATA%\pihole-globe`                     |
| macOS   | `~/Library/Application Support/pihole-globe` |
| Linux   | `~/.config/pihole-globe`                     |

Contiene `settings.json` y un fichero `pihole-password-<perfil>.bin` por cada contraseña guardada.

## Problemas comunes

- **Gatekeeper o SmartScreen bloquean la app:** es el aviso por falta de firma de pago, ver [Descarga e instalación](#descarga-e-instalación).
- **macOS no encuentra el Pi-hole:** la primera búsqueda pide permiso para la red local. Si lo rechazaste, actívalo en **Ajustes del Sistema → Privacidad y seguridad → Red local**.
- **Linux: la contraseña no se guarda:** la contraseña necesita un almacén de secretos, gnome-keyring (GNOME) o KWallet (KDE). Sin él, la app no guarda la contraseña y muestra un error. En algunos entornos, Electron puede usar un cifrado débil.
- **AppImage no arranca o dice que el sandbox no está disponible (Ubuntu 24.04+):** es deliberado, la app no se ejecuta sin sandbox. Usa el `.deb`, ver [Linux](#linux).
- **`download.db-ip.com` bloqueado:** solo afecta a `node scripts/fetch-geo.mjs`, que se usa al compilar desde el código. Si tu Pi-hole lo bloquea, falla con un error de DNS: permítelo temporalmente o ejecuta el script desde otra red. Los instaladores ya incluyen la base.

## Desde el código

Requisitos: Node.js de una versión par igual o superior a 22.12 (22, 24…) y npm.

```bash
git clone https://github.com/fravalar/pihole-globe.git
cd pihole-globe
npm ci

# base de geolocalización DB-IP Lite (no se incluye en el repositorio)
node scripts/fetch-geo.mjs

# app de escritorio en desarrollo
npm run dev

# instalador para el sistema actual, en release/
npm run dist
```

### Modo demo en el navegador

Sin Electron ni Pi-hole, con datos ficticios (`MockFeed`):

```bash
npm run dev:web   # http://127.0.0.1:5199/
```

El modo demo solo existe en este build; el de escritorio no incluye datos de ejemplo.

## Scripts

| Script            | Qué hace                                                             |
| ----------------- | -------------------------------------------------------------------- |
| `npm run dev`     | Electron en desarrollo (electron-vite).                              |
| `npm run dev:web` | Solo el renderer en el navegador, con datos de demostración.         |
| `npm run build`   | Compila main, preload y renderer.                                    |
| `npm run dist`    | Compila y empaqueta para el sistema actual; resultado en `release/`. |
| `npm run icon`    | Regenera los iconos de `build/`.                                     |
| `npm test`        | Tests con Vitest.                                                    |

## Stack

Electron, Vue 3 (Pinia, vue-i18n), three.js, Tailwind CSS 4, Vite (electron-vite), TypeScript y Vitest. Lector de geolocalización: `maxmind`.

## Documentación del proyecto

- [PRODUCT.md](PRODUCT.md): qué es, datos, semántica de color y restricciones.
- [DESIGN.md](DESIGN.md): tokens, layout, componentes y estados.
- [CHANGELOG.es.md](CHANGELOG.es.md): cambios por versión.
- [CREDITS.md](CREDITS.md): atribuciones, entre ellas DB-IP Lite (CC BY 4.0).

## Licencia

MIT. Ver [LICENSE](LICENSE).

## Créditos

IP Geolocation by [DB-IP](https://db-ip.com), base "DB-IP Lite Country" bajo licencia [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Detalle completo en [CREDITS.md](CREDITS.md).
