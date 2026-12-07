// Product-tour steps. Each step points at a real element via its `data-tour`
// attribute. `panel` (optional) is the right-panel tab to switch to first, so
// the highlighted area is visible. Pure data — no behavior.

export const TOUR_STEPS = [
  { selector: 'header', title: 'Top bar',
    text: 'Name your project, undo and redo, open the File menu to save or open work, and find Learn here.' },
  { selector: 'viewport', panel: 'library', title: 'Your workspace',
    text: 'Click a part to select it and drag it to move it. Drag empty space to turn the view, Shift + right-drag to slide it, and scroll to zoom.' },
  { selector: 'toolbar', panel: 'library', title: 'Tools',
    text: 'The tools at the top left change with what you click: color, cut shapes, slice, attach, snap and more.' },
  { selector: 'panel', panel: 'library', title: 'Design',
    text: 'Shapes and mechanical parts. Click one, then click the grid to place it.' },
  { selector: 'panel', panel: 'electronics', title: 'Electronics',
    text: 'Boards, motors and sensors. Add them the same way as shapes.' },
  { selector: 'nav-elec', panel: 'wiring', title: 'Wiring',
    text: 'In Electronics, open Wiring. Click a pin, then another pin. Click empty space on the way to bend the wire.' },
  { selector: 'nav-code', panel: 'library', title: 'Code',
    text: 'Make your robot do things with drag-and-drop Blocks, or write C++.' },
  { selector: 'simulate-header', panel: 'library', title: 'Simulate',
    text: 'Press Simulate to run your robot. The arrow beside it picks a test field, such as a line track or a maze.' },
  { selector: 'nav-cad', panel: 'library', title: 'More room',
    text: 'Click the section you are in to close its panel. Press Tab to hide the whole right side, and Tab again to bring it back.' },
]
