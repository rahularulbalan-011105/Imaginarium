# Constructa battle weapons

![All 12 weapons](../all-12-weapons.png)

## Contents
- `public/presets/` : 15 project files (3 powered weapons, 12 static models)
- `public/thumbs/` : one picture per preset
- `preset-entries.js` : lines to add to the preset list
- `stl/` : the 12 weapons as STL, in millimetres, Y axis up (shape only)
- `source/` : Python that generated the models (build123d) and the powered presets

## Install
1. Copy the two `public/` folders into the editor's `public/` folder.
2. Add the lines in `preset-entries.js` to `PRESETS` in `src/utils/presets.js`.
3. Run the editor: Design > Starter projects.

## Powered presets
| Preset | Parts | Pins |
|---|---|---|
| Vertical spinner | BO motor, L298N, Arduino Uno | D5 IN1, D6 IN2 |
| Hammer | MG996R servo, Arduino Uno | D9 signal |
| Hammer saw | MG996R servo, BO motor, L298N, Arduino Uno | D9 servo, D5 IN1, D6 IN2 |

## Models
| No. | Weapon | Preset | STL |
|---|---|---|---|
| 01 | Vertical spinner | `model-vertical-spinner.json` | `01-vertical-spinner.stl` |
| 02 | Horizontal bar spinner | `model-horizontal-bar-spinner.json` | `02-horizontal-bar-spinner.stl` |
| 03 | Horizontal disc spinner | `model-horizontal-disc-spinner.json` | `03-horizontal-disc-spinner.stl` |
| 04 | Drum spinner | `model-drum-spinner.json` | `04-drum-spinner.stl` |
| 05 | Eggbeater | `model-eggbeater.json` | `05-eggbeater.stl` |
| 06 | Hammer | `model-hammer.json` | `06-hammer.stl` |
| 07 | Pickaxe sting | `model-pickaxe-sting.json` | `07-pickaxe-sting.stl` |
| 08 | Hammer saw | `model-hammer-saw.json` | `08-hammer-saw.stl` |
| 09 | Flipper | `model-flipper.json` | `09-flipper.stl` |
| 10 | Lifter forks | `model-lifter-forks.json` | `10-lifter-forks.stl` |
| 11 | Crusher jaw | `model-crusher-jaw.json` | `11-crusher-jaw.stl` |
| 12 | Grabber claws | `model-grabber-claws.json` | `12-grabber-claws.stl` |

## Tested
On a local copy of the editor's `feature-ui-redesign` branch:
- The 3 powered presets opened from the Design tab, compiled, and moved in Simulate.
- The 12 models loaded and passed the editor's print check (before being repackaged here).
- The STL files in `stl/` and the 12 model presets as packaged here have not been opened or printed.
- Not tested on the live site or any other branch.

## Still to build
1. **Add a weapon to an existing robot.** Opening a preset replaces the whole project. This needs a merge that
   gives parts new ids, remaps wiring to free pins, bonds the mounting parts to the chassis and merges code.
2. **Battle damage.** `src/combat/weaponRegistry.js` has ray, rocket and flame strategies. Contact weapons need a new one.
3. **Motion for the other 9 weapons.** Moving pieces must be separated and mounted on motors or servos.

## Known issues
- Reopening a preset whose part ids are already on screen can keep stale attachments.
- Servos are powered from the Arduino 5V pin, which is only acceptable in simulation.
- The hammer rocks its mounting plate on impact. The saw motor sits slightly off its arm.
- Weapon masses assume solid steel; battle balancing needs its own values.
