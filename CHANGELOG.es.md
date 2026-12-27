# Changelog

Todos los cambios notables de este proyecto se documentan en este fichero.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [versionado semántico](https://semver.org/lang/es/).

Versión en inglés: [CHANGELOG.md](CHANGELOG.md).

## [0.1.0] - 2026-12-27

### Añadido

#### Instalación

- Instaladores para Windows (NSIS) y Linux (AppImage y deb) en GitHub Releases, con `SHA256SUMS.txt`.
- macOS: próximamente. Mientras tanto, se puede ejecutar desde el código.
- La base de geolocalización DB-IP Lite va incluida en los instaladores.

#### Globo y paneles

- Globo 3D con un arco por consulta DNS, bloqueada o permitida, con filtros por categoría, giro automático, pausa y velocidad x1/x2/x3.
- KPIs (consultas, % bloqueadas, clientes activos, dominios únicos y caché) y paneles LIVE, consultas por segundo, top dominios, categorías, severidad y detalle por país.
- Interruptor para detener o activar el giro del globo.
- Icono propio de la app.

#### Pi-hole

- Soporte de Pi-hole v6 y v5 en modo solo lectura, con detección automática de la versión.
- Varios perfiles de Pi-hole (hasta 10), cada uno con su contraseña cifrada.
- Descubrimiento de Pi-hole en la red local.
- Confianza por huella SHA-256 para certificados autofirmados.

#### Clientes de la red

- Lista de clientes con búsqueda, orden y selección múltiple.
- Cajón de cliente con los datos que el Pi-hole conoce y lo medido en la sesión.
- Globo y paneles filtrados por los clientes seleccionados.

#### Geolocalización

- Geolocalización de dominios con DNS sobre HTTPS y base DB-IP Lite sin conexión, con caché y cola de consultas.
- Puede desactivarse con el ajuste `geoEnabled`.

#### Primer arranque y ajustes

- Pantalla de conexión cuando no hay Pi-hole configurado, con selector de idioma.
- Destino de los arcos (casa) deducido de la zona horaria y el idioma del sistema, editable en ajustes.
- Ajustes de idioma (español e inglés), geolocalización y destino.

#### Otros

- Modo demo con datos ficticios en el navegador (`npm run dev:web`), solo en ese build.
- README en español e inglés con capturas, licencia MIT y este changelog.

### Cambiado

- Actualización de dependencias: `@types/node`, `vue`, `vue-i18n`, `pinia`, `@vitejs/plugin-vue`, TypeScript y Vite.

### Corregido

- Las consultas permitidas ya no se categorizan como bloqueos de Gravity.
- El globo usa la casa de los ajustes y las etiquetas traducidas.

### Seguridad

- Multi-Pi-hole endurecido: al cambiar la URL se borra la contraseña guardada, se bloquean hosts link-local (metadatos cloud), se valida el frame principal de las peticiones IPC y se corrige una carrera al fijar certificados.
