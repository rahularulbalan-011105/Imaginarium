# Constructa: UI redesign

This is the complete, updated Constructa project. It started from the `feature/ui-redesign` branch. The goal was a simpler, cleaner screen with fewer buttons, in Constructa orange.

## Run it

You need [Node.js](https://nodejs.org) (current LTS version).

```bash
npm install --legacy-peer-deps
npm run dev
```

Then open http://localhost:5173/Imaginarium/ (the `/Imaginarium/` part matters).

Other commands: `npm test` (tests), `npm run build` (production build into `dist/`).

## What changed

### Screen layout
- Editing tools are a compact three-column grid at the top left. They change with what you select, and stay out of the way in Electronics and Code.
- New orange icons for the Design, Electronics and Code rail and for the tool grid. "Build" is renamed **Electronics**.
- The floor is a light green grid mat.
- The right side can be hidden:
  - click the section you are in to close its panel;
  - use **›** to shrink the rail to a small floating bar;
  - press **Tab** to hide or show the whole right side.

### Editing tools
- Reworked attach, slice, shaft and ruler tools. Slice has a **Cancel** button.
- Clearer names: **Split** (let go of an attached part) and **Detach** (take a part off a shaft).
- The Ungroup button is removed.

### Wiring
- Wires are straight runs with rounded bends. Click empty space while drawing to add a bend.
- Drag a wire to add a bend, drag a bend to move it, double-click it to remove it, or press **Straighten**.
- Pins pull the wire end in when you get close.
- Works like Tinkercad Circuits:
  - pins stay hidden until you point at one, then show a red outline and the pin name;
  - double-click a wire to add a bend;
  - drag a selected wire's end onto another pin to move it;
  - number keys 0–9 recolour the selected wire (resistor colour code);
  - Delete removes the selected wire.
- Wires show only in the Wiring view, never in the 3D workspace.
- The Wiring view is a 3D bench: the real 3D parts (boards lie flat, motors and servos as they are) with 3D jumper wires. Right-drag turns it, scroll zooms, Fit shows everything.

### Simulation
- **Simulate** starts at once. The three-world "Choose a world" pop-up is gone.
- Cleaner simulation panel and problem messages.

### Test fields (new here)
- The **▾** beside Simulate picks the floor: Empty floor, Oval, Curves, Figure 8, Obstacles, Maze, Sumo ring, Colours, Light & dark.
- **Robot to start** moves your robot to the field's start mark.
- Field layouts come from the `feature/multi-purpose-environment` branch.
- The chosen field is remembered on that computer. It is **not** saved inside the project file.
- **Battle** is a placeholder button that says "coming soon".

### Learn, pop-ups and wording
- New style for the Learn menu, tour, beginner guide, shortcuts and first-robot lesson. Tour and guide text rewritten for the new screen.
- Simpler email and "Project saved" pop-ups. Emojis removed from the simulation panel.

## Known gaps

- One test fails, and it also fails on the original branch: `stacking > turning a stuck part into a hole frees it` (`tests/cad/editing.test.js`). The other 1413 pass.
- Test fields: the IR line reading and distance sensing of walls were checked in the browser. **A motor-driven robot has not been driven on them**, so stopping at walls, line following from code, and the colour and light sensors still need testing.
- The example sketches from the field branch were not brought over.
- The first-robot lesson was only checked on its opening screen.
- The Physics and Robot settings panels have no button that opens them (this was already so in the original branch), so terrain cannot be chosen.
- `claude.md` and `PROJECT_DOCUMENTATION.md` still describe parts of the old screen.

## Main new files

| File | What it does |
|---|---|
| `src/components/TopBar.jsx` | Top-left tool grid |
| `src/components/ui/CxIcon.jsx` | Orange icon set |
| `src/components/FieldMenu.jsx` | Test field picker |
| `src/managers/testField.js` | Field floor, walls and floor sensing |
| `src/utils/fields.js`, `src/utils/fieldMesh.js` | Field layouts and 3D meshes |

Removed: `src/components/EditBar.jsx` and `src/components/ViewportToolbox.jsx`, replaced by the new tool grid.
