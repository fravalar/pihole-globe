# Créditos

- three.js (MIT), Vue (MIT), Electron (MIT), Tailwind CSS (MIT).
- world-atlas (ISC), datos de Natural Earth (dominio público).
- Fuentes: Bebas Neue y JetBrains Mono (SIL OFL) vía `@fontsource`.
- Base de geolocalización IP: DB-IP Lite (https://db-ip.com), licencia CC BY 4.0. Se añade aquí la atribución concreta al incorporar la base.
- Diseño del globo y de los paneles adaptado del playground three.js del portfolio del autor.

## Geolocalización (GeoService)

- IP Geolocation by DB-IP (https://db-ip.com). Base "DB-IP Lite Country" bajo licencia Creative Commons Attribution 4.0 (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/). Se descarga con `scripts/fetch-geo.mjs` a `data/geo/` (no se incluye en el repositorio).
- Lector mmdb: `maxmind` (MIT).
- Privacidad: para ubicar el servidor de un dominio, la app resuelve su IP con un resolver DNS externo distinto del Pi-hole (por defecto Quad9, `https://9.9.9.9/dns-query`, DoH). Cada dominio público nuevo que consulte cualquier equipo de la red sale a ese resolver (no se envía qué equipo lo consultó, pero el resolver ve tu IP pública). Los dominios locales no salen. Se puede desactivar con el ajuste `geoEnabled` (entonces no se hace ninguna petición de red).
