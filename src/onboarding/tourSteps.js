// Product-tour steps. Each step points at a real element via its `data-tour`
// attribute. `panel` (optional) is the right-panel tab to switch to first, so
// the highlighted area is visible. Pure data — no behavior.

export const TOUR_STEPS = [
  {
    selector: 'header',
    title: 'Project Bar',
    what: 'The bar across the top.',
    does: 'Name your project, Save it, and use the File menu to start New, Open, Import, or Export. The “?” opens this help.',
    when: 'Use it to keep your work safe and to switch between projects.',
  },
  {
    selector: 'toolbar',
    title: 'Edit tools',
    what: 'The toolbar at the top-left of the 3D view: move, rotate, resize, attach, extrude, slice, snapping and grid. Hover a button to see its name.',
    does: 'Switch Move / Rotate / Scale, use Surface / Extrude / Slice, and toggle grid, axes and snapping.',
    when: 'Use it while shaping objects. Add new objects from Design → Library (shapes + mechanical parts) and Build → Electronics.',
  },
  {
    selector: 'viewport',
    title: '3D Viewport',
    what: 'Your 3D workspace.',
    does: 'Shows your design. Click to select, drag a part to move it, drag empty space to select several, right-drag to orbit, scroll to zoom.',
    when: 'This is where you build and arrange everything.',
  },
  {
    selector: 'panel',
    panel: 'wiring',
    title: 'Build → Wiring',
    what: 'The electronics connector — a 2D Workbench and a Pin list, sharing the same wires.',
    does: 'Click a pin, then another pin, to run a wire (click empty space on the way to bend it). Click a wire to change its colour or delete it.',
    when: 'Use it after adding electronics and before writing code.',
  },
  {
    selector: 'panel',
    panel: 'blocks',
    title: 'Code → Blocks',
    what: 'Visual, drag-and-drop programming.',
    does: 'Snap blocks together to build Arduino logic with no typing — it generates real C++ for you.',
    when: 'Great when you are new to coding or want to prototype logic fast.',
  },
  {
    selector: 'panel',
    panel: 'code',
    title: 'Code → C++',
    what: 'The Arduino C++ editor.',
    does: 'Write or paste code, load a ready-made Template, press Run, and watch the Serial Monitor.',
    when: 'Use it to program exactly how your components behave.',
  },
  {
    selector: 'simulate-header',
    title: 'Simulate',
    what: 'The Simulate button in the top bar (also on the Simulate section’s first page).',
    does: 'Enters simulation mode and brings your robot to life with physics — then you can drive it around. Robot and Physics settings sit in the neighbouring Simulate tabs.',
    when: 'Use it once your build is wired up and programmed.',
  },
  {
    selector: 'panel',
    panel: 'library',
    title: 'Design → Library',
    what: 'A catalog of parts and models.',
    does: 'Add extra shapes, drop in your own GLB / GLTF / STL models, and reuse parts you saved earlier.',
    when: 'Start here to add shapes, text and models to your design.',
  },
]
