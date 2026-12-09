// ─────────────────────────────────────────────────────────────────────────────
// Icon — a single inline-SVG icon set (Lucide/Phosphor-style: rounded, 1.75px
// stroke, `currentColor` so it inherits the theme). No external dependency, so
// it is safe under the app's offline / strict-CSP (Electron + static) runtime.
//
// Usage:  <Icon name="move" />                 // inherits text color + 1em size
//         <Icon name="cube" size={18} />
//         <Icon name="play" className="text-green-500" />
//
// Every glyph draws with `stroke="currentColor"`; the few solid glyphs (play /
// stop) set their own fill. Purely presentational — no state, no side effects.
// ─────────────────────────────────────────────────────────────────────────────

// Inner SVG markup per icon name. viewBox is 0 0 24 24 for all.
//
// One family, drawn to one spec:
//   · 24 grid, drawing kept inside 3…21 (round shapes may reach 2.5)
//   · one line weight (1.75), round ends and joins, corner radius 2–3
//   · the "body" of a picture carries a soft tint ({...T}); a selected button
//     deepens that tint, so the same drawing has a resting and an active state
//   · every action has its own picture — none is borrowed from another action
const T = { fill: 'currentColor', style: { fillOpacity: 'var(--ic-tint, 0.14)' } }
const S = { fill: 'currentColor', stroke: 'none' }   // small solid details
const dash = { strokeDasharray: '2.2 2.6' }

export const PATHS = {
  // ── Transform ─────────────────────────────────────────────────────────────
  move:   <><path d="M12 3.5v17M3.5 12h17" /><path d="M9.5 6 12 3.5 14.5 6M9.5 18l2.5 2.5 2.5-2.5M6 9.5 3.5 12 6 14.5M18 9.5l2.5 2.5-2.5 2.5" /></>,
  rotate: <><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M17.8 3v4.2h-4.2" /><circle cx="12" cy="12" r="2.5" {...T} /></>,
  scale:  <><rect x="3.5" y="11.5" width="9" height="9" rx="2" {...T} /><path d="M14.5 3.5h6v6M20.5 3.5 13 11" /><path d="M3.5 8V5.500a2 2 0 0 1 2-2H8M16 20.5h2.500a2 2 0 0 0 2-2V16" /></>,
  pointer: <><path d="M5 3.5 19 10l-6 2-2 6.5z" {...T} /><path d="m13 12 6 6.500" /></>,

  // ── Edit actions ──────────────────────────────────────────────────────────
  // two of the same thing, with a plus: "one more like this"
  copy:      <><rect x="8.500" y="8.500" width="12" height="12" rx="3" {...T} /><path d="M15.5 5.5v-.0a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2" /><path d="M14.500 11.8v5.4M11.8 14.500h5.4" /></>,
  paste:     <><rect x="5" y="5" width="14" height="16" rx="3" {...T} /><rect x="9" y="3" width="6" height="4" rx="1.500" /><path d="M9 12.500h6M9 16h4" /></>,
  duplicate: <><rect x="8.500" y="8.500" width="12" height="12" rx="3" {...T} /><path d="M15.500 5.500a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2" /></>,
  // two shapes melted into one outline
  merge:     <><path d="M5.500 3.500h7a2 2 0 0 1 2 2v4h4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-4h-4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z" {...T} /></>,
  group:     <><path d="M5.500 3.500h7a2 2 0 0 1 2 2v4h4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-4h-4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z" {...T} /></>,
  ungroup:   <><rect x="3.500" y="3.500" width="9" height="9" rx="2" {...T} /><rect x="11.500" y="11.500" width="9" height="9" rx="2" {...T} /><path d="m16 8 3.500-3.500M16 4.500h3.500V8" /></>,
  align:     <><path d="M4 3.500v17" /><rect x="7.500" y="5" width="13" height="5" rx="1.500" {...T} /><rect x="7.500" y="14" width="8" height="5" rx="1.500" {...T} /></>,
  mirror:    <><path d="M12 3v18" {...dash} /><path d="M8.500 7 3.500 17h5z" /><path d="m15.500 7 5 10h-5z" {...T} /></>,
  flip:      <><path d="M4 9a8 8 0 0 1 14-3M20 15a8 8 0 0 1-14 3" /><path d="M18.500 2.500V6.500h-4M5.500 21.500v-4h4" /></>,
  lock:      <><rect x="4.500" y="10.500" width="15" height="10" rx="3" {...T} /><path d="M8 10.500v-3a4 4 0 0 1 8 0v3" /><path d="M12 14.500v2" /></>,
  unlock:    <><rect x="4.500" y="10.500" width="15" height="10" rx="3" {...T} /><path d="M8 10.500v-3a4 4 0 0 1 7.600-1.700" /><path d="M12 14.500v2" /></>,
  eye:       <><path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z" {...T} /><circle cx="12" cy="12" r="2.800" /></>,
  eyeOff:    <><path d="M3.500 9.500c1.800 3 4.900 5 8.500 5s6.700-2 8.500-5" /><path d="M5.500 12.500 4 15M10 14.400 9.500 17.500M14 14.400l.5 3.100M18.500 12.500 20 15" /></>,

  // ── Sticking and shafts ───────────────────────────────────────────────────
  // two blocks pressed face to face
  attach:   <><rect x="3.500" y="5.500" width="7" height="13" rx="2" {...T} /><rect x="13.500" y="5.500" width="7" height="13" rx="2" /><path d="M10.500 9.500h3M10.500 14.500h3" /></>,
  // the same two blocks, pulled apart
  unstick:  <><rect x="2.500" y="6" width="6" height="12" rx="2" {...T} /><rect x="15.500" y="6" width="6" height="12" rx="2" /><path d="M12 3.500v3M12 10.500v3M12 17.500v3" /></>,
  // pin two parts so they move as one
  stick:    <><path d="M9 3.500h6l-.800 6 3.300 3.500v1.500h-11V13l3.300-3.500z" {...T} /><path d="M12 14.500v6" /></>,
  // a wheel pushed onto a shaft
  wheelAttach: <><circle cx="15" cy="12" r="7.500" {...T} /><circle cx="15" cy="12" r="3" /><path d="M15 4.500V9M15 15v4.500M18 12h4.500M2.500 12H9M5 9l3 3-3 3" /></>,
  // a servo with its horn
  hornAttach: <><rect x="3.500" y="13" width="13" height="7.500" rx="2" {...T} /><path d="M8 13v-2.500M16.500 16.500h4" /><path d="M7.200 5.400 18.600 3.800a1.900 1.900 0 0 1 .500 3.700L8.700 10.500a2.600 2.600 0 1 1-1.500-5.100z" {...T} /><circle cx="8" cy="8" r="1" {...S} /></>,
  // a part lifted off its shaft
  takeoff:  <><rect x="6" y="3.500" width="12" height="7" rx="2" {...T} /><path d="M12 20.500v-6M9 17.500v3h6v-3" /><path d="m9.500 15.500 2.500-2.500 2.500 2.500" /></>,
  mount:    <><rect x="6" y="3.500" width="12" height="7" rx="2" {...T} /><path d="M12 13v6.500M9 16.500l3 3 3-3" /></>,

  // ── Cutting ───────────────────────────────────────────────────────────────
  // one shape takes a bite out of another
  cutShapes: <><path d="M5.500 3.500h10a2 2 0 0 1 2 2v4a6 6 0 0 0-8 8h-4a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2z" {...T} /><circle cx="15.500" cy="15.500" r="5" {...dash} /></>,
  // a line drawn straight through one shape
  slice:     <><path d="M10.500 5.500h-5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2" {...T} /><path d="M16.500 5.500h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-5" /><path d="M15 2.500 9 21.500" /></>,
  scissors:  <><circle cx="6" cy="6.500" r="2.800" {...T} /><circle cx="6" cy="17.500" r="2.800" {...T} /><path d="M8.300 8.100 20 17M8.300 15.900 20 7" /></>,
  // set square and pencil: the box of shaping tools
  tools:     <><path d="M3.500 20.500v-13l13 13z" {...T} /><path d="M7 17v-2l2 2z" /><path d="m14 12.500-.5-3 7-7 3 3-7 7z" transform="translate(-2.500 0.500)" /></>,

  // ── View ──────────────────────────────────────────────────────────────────
  zoomIn:  <><circle cx="10.500" cy="10.500" r="7" {...T} /><path d="m15.700 15.700 4.800 4.800M10.500 7.500v6M7.500 10.500h6" /></>,
  zoomOut: <><circle cx="10.500" cy="10.500" r="7" {...T} /><path d="m15.700 15.700 4.800 4.800M7.500 10.500h6" /></>,
  fit:     <><path d="M3.500 8.500v-3a2 2 0 0 1 2-2h3M15.500 3.500h3a2 2 0 0 1 2 2v3M20.500 15.500v3a2 2 0 0 1-2 2h-3M8.500 20.500h-3a2 2 0 0 1-2-2v-3" /><rect x="8.500" y="8.500" width="7" height="7" rx="2" {...T} /></>,
  persp:   <><path d="m12 3 8 4.500v9L12 21l-8-4.500v-9z" /><path d="m4 7.500 8 4.500 8-4.500L12 3z" {...T} /><path d="M12 12v9" /></>,
  flat: <><rect x="6" y="6" width="12" height="12" rx="2" {...T} /><path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5" /></>,

  // ── Shapes ────────────────────────────────────────────────────────────────
  cube:      <><path d="m12 3 8 4.500v9L12 21l-8-4.500v-9z" /><path d="m4 7.500 8 4.500 8-4.500L12 3z" {...T} /><path d="M12 12v9" /></>,
  rectprism: <><path d="m12 4.500 9 4v7l-9 4-9-4v-7z" /><path d="m3 8.500 9 4 9-4-9-4z" {...T} /><path d="M12 12.500v7" /></>,
  sphere:    <><circle cx="12" cy="12" r="9" {...T} /><path d="M3 12c0 2 4 3.600 9 3.600s9-1.600 9-3.600" /></>,
  cylinder:  <><ellipse cx="12" cy="6" rx="7" ry="2.800" {...T} /><path d="M5 6v12c0 1.500 3.100 2.800 7 2.800s7-1.300 7-2.800V6" /></>,
  cone:      <><path d="M12 3 4 18c0 1.500 3.600 2.800 8 2.800s8-1.300 8-2.800z" {...T} /></>,
  pyramid:   <><path d="m12 3-9 14 9 4 9-4z" /><path d="M12 3v18l9-4z" {...T} /></>,
  tetrahedron: <><path d="M12 3 3 19h18z" /><path d="m12 3 3 16h6z" {...T} /></>,
  octahedron:  <><path d="m12 2.500 9 9.500-9 9.500L3 12z" /><path d="M3 12h18L12 2.500z" {...T} /></>,
  dodecahedron: <><path d="m12 3 9 6.500-3.500 11h-11L3 9.500z" /><path d="m12 8 4 3-1.500 5h-5L8 11z" {...T} /></>,
  text: <><path d="M5 7V4.500h14V7M12 4.500v15M9 19.500h6" /></>,
  svg:  <><path d="M15.500 3.500 20.500 8.500 9 20H4v-5z" {...T} /><path d="m13.500 5.500 5 5" /></>,

  // ── Electronics ───────────────────────────────────────────────────────────
  cpu:  <><rect x="6" y="6" width="12" height="12" rx="3" {...T} /><rect x="10" y="10" width="4" height="4" rx="1" /><path d="M9.500 3v3M14.500 3v3M9.500 18v3M14.500 18v3M3 9.500h3M3 14.500h3M18 9.500h3M18 14.500h3" /></>,
  motor: <><rect x="3" y="7.500" width="12" height="10" rx="2.500" {...T} /><path d="M15 12.500h6M7 7.500v-3M11 7.500v-3" /></>,
  led:  <><path d="M12 3a6.500 6.500 0 0 0-3.700 11.800c.5.400.7 1 .7 1.700h6c0-.7.2-1.300.7-1.700A6.500 6.500 0 0 0 12 3z" {...T} /><path d="M9.500 19.500h5M11 21.500h2" /></>,
  gear: <><path d="M10.300 3h3.400l.5 2.300 1.500.9 2.300-.7 1.700 3-1.800 1.600v1.800l1.800 1.600-1.700 3-2.300-.7-1.500.9-.5 2.300h-3.4l-.5-2.3-1.500-.9-2.3.7-1.7-3 1.8-1.6v-1.8L4.300 8.500l1.7-3 2.300.7 1.5-.9z" {...T} /><circle cx="12" cy="11" r="2.800" /></>,
  bolt: <><path d="m12 3 8 4.500v9L12 21l-8-4.500v-9z" {...T} /><circle cx="12" cy="12" r="3.200" /></>,
  screw: <><path d="M7 3.500h10l-2 3.500H9z" {...T} /><path d="M12 7v14M9.500 10l5 1.800M9.500 13.500l5 1.800M10 17l4 1.400" /></>,

  // ── Solid-editing / workspace tools ───────────────────────────────────────
  surface: <><rect x="3.500" y="5.500" width="7" height="13" rx="2" {...T} /><rect x="13.500" y="5.500" width="7" height="13" rx="2" /><path d="M10.500 9.500h3M10.500 14.500h3" /></>,
  extrude: <><path d="M12 11V3.500M8.500 7 12 3.500 15.500 7" /><rect x="4" y="13.500" width="16" height="7" rx="2" {...T} /></>,
  hole:    <><rect x="3.500" y="3.500" width="17" height="17" rx="3" {...T} /><circle cx="12" cy="12" r="4.500" {...dash} /></>,
  magnet:  <><path d="M4 4.500h5V12a3 3 0 0 0 6 0V4.500h5V12a8 8 0 0 1-16 0z" {...T} /><path d="M4 9h5M15 9h5" /></>,
  grid:    <><rect x="3.500" y="3.500" width="17" height="17" rx="3" {...T} /><path d="M9.200 3.500v17M14.800 3.500v17M3.500 9.200h17M3.500 14.800h17" /></>,
  axes:    <><path d="M8 16V3.500M8 16h12.500M8 16l-4.500 4.500" /><path d="M5.500 6 8 3.500 10.500 6M18 13.500l2.500 2.500-2.500 2.500" /></>,
  guides:  <><path d="M12 2.500v4M12 17.500v4M2.500 12h4M17.500 12h4" /><rect x="7.500" y="7.500" width="9" height="9" rx="2" {...T} /></>,
  printer: <><path d="M7 8.500v-5h10v5" /><path d="M7 17.500H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="7" y="14" width="10" height="7" rx="1.500" {...T} /></>,
  front:   <><path d="M12 3.500l6.500 8.500h-4v8.500h-5V12h-4z" {...T} /></>,

  // ── Playback ──────────────────────────────────────────────────────────────
  play: <path d="M8 5.200a1 1 0 0 1 1.500-.900l10 6.800a1 1 0 0 1 0 1.800l-10 6.800A1 1 0 0 1 8 18.800z" {...S} />,
  stop: <rect x="6" y="6" width="12" height="12" rx="3" {...S} />,
  gauge: <><path d="M4 17a8.500 8.500 0 1 1 16 0z" {...T} /><path d="m12 15 4-4.500" /><circle cx="12" cy="15" r="1.300" {...S} /></>,
  chart: <><path d="M4 4v14a2 2 0 0 0 2 2h14" /><path d="M8.500 16v-4M12.500 16V8M16.500 16v-6" /></>,
  sparkles: <><path d="m11 4 1.700 4.800L17.500 10.500l-4.800 1.700L11 17l-1.700-4.8-4.8-1.7 4.8-1.7z" {...T} /><path d="M18 15.500v5M15.500 18h5" /></>,
  physics: <><circle cx="12" cy="12" r="1.600" {...S} /><ellipse cx="12" cy="12" rx="9.500" ry="3.800" /><ellipse cx="12" cy="12" rx="9.500" ry="3.800" transform="rotate(60 12 12)" /><ellipse cx="12" cy="12" rx="9.500" ry="3.800" transform="rotate(120 12 12)" /></>,

  // ── Sections ──────────────────────────────────────────────────────────────
  ruler:   <><rect x="2.500" y="8" width="19" height="8" rx="2" {...T} /><path d="M6.500 8v3.500M10 8v2.500M13.500 8v3.500M17 8v2.500" /></>,
  sliders: <><path d="M3.500 7h8M16.500 7h4M3.500 17h3M11.500 17h9" /><circle cx="14" cy="7" r="2.500" {...T} /><circle cx="9" cy="17" r="2.500" {...T} /></>,
  layers:  <><path d="M12 3 3 8l9 5 9-5z" {...T} /><path d="m3 12.500 9 5 9-5M3 16.500l9 5 9-5" /></>,
  package: <><path d="m12 3 8 4.500v9L12 21l-8-4.500v-9z" {...T} /><path d="m4 7.500 8 4.500 8-4.500M12 12v9M8 5.300l8 4.500" /></>,
  zap:     <path d="M13 2.500 4.500 13.500H11l-1 8 8.500-11H12z" {...T} />,
  link:    <><path d="M10 13.500a4.500 4.500 0 0 0 6.400 0l3-3a4.500 4.500 0 0 0-6.4-6.400L11.500 5.600" /><path d="M14 10.500a4.500 4.500 0 0 0-6.4 0l-3 3A4.500 4.500 0 0 0 11 19.900l1.500-1.500" /></>,
  robot:   <><rect x="4" y="8" width="16" height="12" rx="4" {...T} /><path d="M12 8V4.500M2.500 13v2M21.500 13v2M9.500 16.500h5" /><circle cx="12" cy="3.500" r="1.200" {...S} /><circle cx="9" cy="12.500" r="1.200" {...S} /><circle cx="15" cy="12.500" r="1.200" {...S} /></>,
  puzzle:  <><path d="M9.500 5a2.500 2.500 0 0 1 5 0H18a1 1 0 0 1 1 1v3.500a2.500 2.500 0 0 0 0 5V19a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-4.500a2.500 2.500 0 0 1 0-5V6a1 1 0 0 1 1-1z" {...T} /></>,
  code:    <><path d="M8.500 6.500 3 12l5.500 5.500M15.500 6.500 21 12l-5.500 5.500" /><path d="m13.500 4.500-3 15" /></>,
  swords:  <><path d="M14.500 17.500 3.500 6.500v-3h3l11 11M13 19l6-6M16 16l4 4M9.500 14.500l-3 3M5 13l6 6M8 16l-4 4M14 7l3.500-3.500h3v3L17 10" /></>,
  boolean: <><circle cx="9" cy="12" r="6" {...T} /><circle cx="15" cy="12" r="6" {...T} /></>,

  // ── Chrome / misc ─────────────────────────────────────────────────────────
  sun:     <><circle cx="12" cy="12" r="4.200" {...T} /><path d="M12 2.500v2M12 19.500v2M5.300 5.300l1.400 1.400M17.300 17.300l1.4 1.4M2.500 12h2M19.500 12h2M5.300 18.700l1.4-1.4M17.300 6.700l1.4-1.4" /></>,
  moon:    <path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z" {...T} />,
  help:    <><circle cx="12" cy="12" r="9" {...T} /><path d="M9.300 9.300a2.800 2.800 0 0 1 5.500.700c0 1.900-2.800 2.300-2.800 4" /><circle cx="12" cy="17.200" r="1.100" {...S} /></>,
  more:    <><circle cx="5.500" cy="12" r="1.700" {...S} /><circle cx="12" cy="12" r="1.700" {...S} /><circle cx="18.500" cy="12" r="1.700" {...S} /></>,
  chevronDown:  <path d="m6.500 9.500 5.500 5.500 5.500-5.500" />,
  chevronRight: <path d="m9.500 6.500 5.500 5.500-5.500 5.500" />,
  plus:    <path d="M12 5v14M5 12h14" />,
  close:   <path d="M17.500 6.500 6.500 17.500M6.500 6.500l11 11" />,
  search:  <><circle cx="10.500" cy="10.500" r="7" {...T} /><path d="m15.700 15.700 4.800 4.800" /></>,
  home:    <><path d="m3.500 11 8.500-7.500 8.500 7.500" /><path d="M5.500 9.500v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9L12 3.800z" {...T} /><path d="M10 20.500v-5h4v5" /></>,
  undo:    <><path d="M8.500 4.500 4 9l4.500 4.500" /><path d="M4 9h10.500a5.500 5.500 0 0 1 0 11H10" /></>,
  redo:    <><path d="M15.500 4.500 20 9l-4.500 4.500" /><path d="M20 9H9.500a5.500 5.500 0 0 0 0 11H14" /></>,
  minus:   <path d="M5 12h14" />,
  wrench:  <path d="M14.700 6.300a1 1 0 0 0 0 1.400l1.600 1.6a1 1 0 0 0 1.4 0l3.5-3.5a5.500 5.500 0 0 1-7.3 7.3l-6.600 6.6a2.100 2.100 0 0 1-3-3l6.600-6.600a5.500 5.500 0 0 1 7.3-7.3z" {...T} />,
  grip:    <><circle cx="9" cy="6" r="1.100" {...S} /><circle cx="15" cy="6" r="1.100" {...S} /><circle cx="9" cy="12" r="1.100" {...S} /><circle cx="15" cy="12" r="1.100" {...S} /><circle cx="9" cy="18" r="1.100" {...S} /><circle cx="15" cy="18" r="1.100" {...S} /></>,
  split:   <><rect x="3.500" y="4.500" width="17" height="15" rx="3" {...T} /><path d="M12 4.500v15" /></>,
  trash:   <><path d="M6 7.500l.9 11a2 2 0 0 0 2 1.900h6.200a2 2 0 0 0 2-1.9l.9-11z" {...T} /><path d="M4 7.500h16M9 7.500V5a1.500 1.500 0 0 1 1.500-1.5h3A1.500 1.500 0 0 1 15 5v2.500M10.200 11v6M13.800 11v6" /></>,
  edit:    <><path d="M16 4a2.100 2.100 0 0 1 3 3L8 18l-4 1.500L5.500 15z" {...T} /><path d="M13 20.500h7.500" /></>,
}

export default function Icon({ name, size = '1em', className = '', strokeWidth = 1.75, style, title, ...rest }) {
  const glyph = PATHS[name]
  if (!glyph) return null
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ display: 'block', flexShrink: 0, ...style }}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {glyph}
    </svg>
  )
}

// Named export of the available icon keys — handy for tooling / sanity checks.
export const ICON_NAMES = Object.keys(PATHS)
