// Iconos de la ventana: trazos de 24×24 que toman el color del texto. Son adorno: el nombre siempre va escrito.
const PATHS = {
  all: 'M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M12 4v10M8 10.5l4 4 4-4',
  active: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v8M8.8 12.8 12 16l3.2-3.2',
  queued: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2',
  paused: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM10 9v6M14 9v6',
  done: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.2 12.3l2.6 2.6 5-5.4',
  error: 'M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.1',
  Video: 'M4 6.5h11A1.5 1.5 0 0 1 16.5 8v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 16V8A1.5 1.5 0 0 1 4 6.5zM16.5 10.5l5-2.5v8l-5-2.5',
  'Música': 'M9 17.5v-12l10-2v12M9 17.5a2.7 2.2 0 1 1-5.4 0 2.7 2.2 0 0 1 5.4 0zM19 15.5a2.7 2.2 0 1 1-5.4 0 2.7 2.2 0 0 1 5.4 0z',
  'Imágenes': 'M5 4.5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM3 16l5-5 8 8M14 13.5l2.5-2.5 4.5 4.5M15.5 8v.1',
  Documentos: 'M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5M8.5 13h7M8.5 16.5h5',
  Otros: 'M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5',
  Comprimidos: 'M4.5 8.5V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5M3 4h18v4.5H3zM10 12.5h4',
  Programas: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9h18M6 6.5v.1M9 6.5v.1',
  manager: 'M5.5 4.5h13A1.5 1.5 0 0 1 20 6v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 9V6a1.5 1.5 0 0 1 1.5-1.5zM5.5 13.5h13A1.5 1.5 0 0 1 20 15v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18v-3a1.5 1.5 0 0 1 1.5-1.5zM7.5 7.5v.1M7.5 16.5v.1',
  remote: 'M8.5 2.5h7a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.5h2',
  extension: 'M9.5 5a2 2 0 0 1 4 0v1.5H18V11h1a2 2 0 0 1 0 4h-1v5h-4.7v-1a1.8 1.8 0 0 0-3.6 0v1H5v-5h1a2 2 0 0 0 0-4H5V6.5h4.5z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  add: 'M12 5v14M5 12h14',
  grab: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  pause: 'M9 6v12M15 6v12',
  play: 'M8 5.5v13L18.5 12z',
  clear: 'M4 7h11M4 12h7M4 17h5M13.5 16l2.5 2.5 5-5.5',
  fold: 'M7 9.5l5 5 5-5',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', PATHS[name] ?? PATHS.Otros);
  s.append(p);
  return s;
}
