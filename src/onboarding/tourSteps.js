// Product-tour steps. Each step points at a real element via its `data-tour`
// attribute. `panel` (optional) is the right-panel tab to switch to first, so
// the highlighted area is visible. Pure data — no behavior.

export const TOUR_STEPS = [
  { selector: 'header', title: 'Top bar',
    text: 'Name your project, undo, and save or open work from File. Lessons are in Learn.' },
  { selector: 'viewport', panel: 'library', title: 'Your workspace',
    text: 'Drag a part to move it. Drag empty space to turn the view, and scroll to zoom.' },
  { selector: 'toolbar', panel: 'library', title: 'Tools',
    text: 'Click a part and its tools show up at the top left.' },
  { selector: 'panel', panel: 'library', title: 'Design',
    text: 'Click a shape, then click the grid to place it.' },
  { selector: 'panel', panel: 'electronics', title: 'Electronics',
    text: 'Add boards, motors and sensors the same way.' },
  { selector: 'nav-elec', panel: 'wiring', title: 'Wiring',
    text: 'Click a pin, then the pin it should join. Click empty space on the way to bend the wire.' },
  { selector: 'nav-code', panel: 'library', title: 'Code',
    text: 'Tell your robot what to do with Blocks or C++.' },
  { selector: 'simulate-header', panel: 'library', title: 'Simulate',
    text: 'Runs your robot. The arrow beside it adds a test field, like a maze.' },
  { selector: 'nav-cad', panel: 'library', title: 'More room',
    text: 'Press Tab to hide the right side. Press it again to bring it back.' },
]
