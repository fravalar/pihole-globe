/** Iconos de trazo (viewBox 24, stroke currentColor, 1.8). Cada icono es una lista de trazados SVG. Mismo set que el portfolio, más los propios del Pi-hole. */
export const ICONS: Record<string, string[]> = {
  // categorías
  ads: ['M3 10v4h3l7 4V6L6 10z', 'M16.5 9a4 4 0 0 1 0 6', 'M6 14l1.5 5'],
  tracking: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  malware: ['M9 9a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z', 'M12 6V3', 'M5 9l4 2', 'M19 9l-4 2', 'M5 18l4-2', 'M19 18l-4-2', 'M3 13h6', 'M15 13h6'],
  telemetry: ['M2 12c2-8 4-8 6 0s4 8 6 0 4-8 6 0', 'M20 12h2'],
  other: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c3 3 3 15 0 18', 'M12 3c-3 3-3 15 0 18'],
  // resultado
  block: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M5.6 5.6l12.8 12.8'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  cached: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6'],
  // KPI y paneles
  chart: ['M4 20V4', 'M4 20h16', 'M8 16v-5', 'M12 16V8', 'M16 16v-3'],
  users: ['M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M3 20c0-3 2.5-5 6-5s6 2 6 5', 'M16 5.5a3 3 0 0 1 0 5.5', 'M18 15c2 .6 3 2.2 3 5'],
  monitor: ['M3 5h18v11H3z', 'M8 20h8', 'M12 16v4'],
  globe: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c3 3 3 15 0 18', 'M12 3c-3 3-3 15 0 18'],
  clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
  shield: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'],
  shieldok: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', 'M8.5 12l2.5 2.5 4.5-5'],
  alert: ['M12 3l10 18H2z', 'M12 10v5', 'M12 18h.01'],
  pulse: ['M2 12h3l2-6 4 12 3-9 2 3h6'],
  // interfaz
  close: ['M6 6l12 12', 'M18 6L6 18'],
  pause: ['M8 5v14', 'M16 5v14'],
  play: ['M7 4l13 8-13 8z'],
  rotate: ['M21 12a9 9 0 1 1-3-6.7', 'M21 4v5h-5'],
  refresh: ['M20 11a8 8 0 0 0-14-4L4 9', 'M4 4v5h5', 'M4 13a8 8 0 0 0 14 4l2-2', 'M20 20v-5h-5'],
  sliders: ['M4 8h7', 'M15 8h5', 'M13 5.5v5', 'M4 16h3', 'M11 16h9', 'M9 13.5v5'],
  fullscreen: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  home: ['M3 11l9-7 9 7', 'M5 10v10h14V10'],
  lock: ['M5 11h14v10H5z', 'M8 11V8a4 4 0 0 1 8 0v3', 'M12 15v2'],
  send: ['M3 11l18-8-8 18-2-8z'],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4-4'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'],
}
