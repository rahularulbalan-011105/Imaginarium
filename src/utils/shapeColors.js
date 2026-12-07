// One fixed colour per basic shape, so a shape lands in the scene looking
// exactly like its picture in the shape picker (Library → Shapes). The palette
// is the Constructa / Trix one (not Tinkercad's red-cube / orange-cylinder /
// blue-sphere set). Shapes not listed fall back to the palette in sceneStore.
export const SHAPE_COLORS = {
  box:          '#8726F6',  // Trix purple
  cylinder:     '#19BCCF',  // cyan
  sphere:       '#FF2191',  // pink
  cone:         '#FFC21A',  // sunflower
  rectprism:    '#2926DC',  // ultramarine
  pyramid:      '#1ECE21',  // green
  pentpyramid:  '#FF7104',  // orange
  tetrahedron:  '#2FADE7',  // sky
  octahedron:   '#FF0CD2',  // magenta
  dodecahedron: '#0E9AAA',  // teal
  torus:        '#FF2C11',  // tomato
  capsule:      '#B515D9',  // violet
  prism:        '#0E9BD8',  // ocean
  hexagon:      '#5B6472',  // graphite
  plane:        '#B0B8C4',  // light grey
  text:         '#8726F6',  // Trix purple
}
