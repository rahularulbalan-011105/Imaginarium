# Battle weapons

Twelve contact weapons. All of them move and deal damage in the arena with no code and no wiring.

| Weapon | Space | Q | E | What it does |
|---|---|---|---|---|
| Vertical spinner | Spin on/off | Stop | | Big hit that lifts |
| Horizontal bar spinner | Spin on/off | Stop | | Hardest single hit, strong knock-back, recoils |
| Horizontal disc spinner | Spin on/off | Stop | | Keeps its speed |
| Drum spinner | Spin on/off | Stop | | Quick to spin up, throws upward |
| Eggbeater | Spin on/off | Stop | | Many smaller hits |
| Hammer | Strike | Raise | | One hit per swing |
| Pickaxe sting | Strike | Pull back | | Most damage goes straight to the core |
| Hammer saw | Blade on/off | Lower arm | Raise arm | Blade and arm are separate |
| Flipper | Flip | Reset | | Throws the opponent; physics decides how it lands |
| Lifter forks | Raise | Lower | | Lifts wheels off the floor for up to 3 s |
| Crusher jaw | Close | Open | | Up to 5 bites per close, grips 2.5 s |
| Grabber claws | Grab | Release | | Holds and drags for up to 4 s |

## How it is built

- `src/combat/contactWeapons.js`: each weapon as data (moving parts, pivots, damage) plus its actuators.
- `src/combat/weaponPhysics.js`: the weapon as solid Rapier bodies. Fixed parts are hulls on the robot; swinging parts are their own body on a revolute joint with a motor that can stall.
- `src/combat/weaponUnit.js`: what a contact does. Damage only follows a contact Rapier found.
- `src/combat/robotDynamics.js`: chassis shape, drive, tipping, recovery, collision groups.
- `src/combat/weaponHulls.json`: the solid shapes, built from the presets by `node tools/build-weapon-hulls.mjs`.
- `src/managers/ContactWeaponManager.js`: draws the parts at the angles the joints report.
- `server/match.js` runs the same four combat files, so online and practice cannot differ.

## Rules worth knowing

- Never animate a weapon mesh. Its angle comes from `WeaponPhysics.read()`.
- Nothing but the plate lifts a robot. `carriedUntil` only switches off the suspension help while it is being lifted.
- The chassis collider has cut-away bottom edges. A square block flush with the floor cannot be got under.
- Past 60° nothing rights a robot except its own player pressing Recover.
- Physics runs in steps of at most 1/120 s so a fast arm cannot pass through anything.
- To see the solid shapes: add `?physics=debug` to the address, or set `window.__physicsDebug = true` in a match.

## Not done

- A robot's chassis is one box, so there can be a small gap where its real shape is thinner than that.
- Replays show contact weapons at rest.
- Ctrl+D copies one part of a weapon, not the whole weapon.
- The powered rigs' servo and motor bodies stay still while the arm or disc moves.
- Online, parts do not break off, and cut or joined custom shapes appear to the other player as boxes.
