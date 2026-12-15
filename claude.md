# Constructa (Imaginarium) — Project Documentation

> **What it is:** a browser-based 3D robotics design → simulation → combat-gaming platform.
> Started as a Tinkercad-style 3D editor; grew into a full robotics studio with electronics
> wiring, Arduino/Blockly programming, physics simulation, wheeled + legged robots, a
> Robo-Sumo game, and a physics-driven co-op **Combat Arena** with a third-person PvP layer.
> **Brand = Constructa**; internal repo/build name = **Imaginarium**.

**Stack:** React 18 · Three.js 0.168 · Zustand 5 · Tailwind 3.4 · Vite 5 · Electron shell.
**No login / no backend** — projects persist to IndexedDB; sharing is URL-hash / Google Drive.
**Status:** post-MVP full robotics platform · studio UI · light/dark theme · onboarding.
**Platform:** desktop web (responsive) + Electron; base path `/Imaginarium/`.

---

## Table of Contents
1. [Technology Stack](#technology-stack)
2. [Complete File Structure](#complete-file-structure)
3. [UI Shell & Layout](#ui-shell--layout)
4. [Design System / Theme](#design-system--theme)
5. [State Management (stores)](#state-management-stores)
6. [Managers](#managers)
7. [Utilities](#utilities)
8. [Subsystems](#subsystems) — CAD · Electronics · Arduino/Blockly · Sensors · Physics · Robots · Battle · **Combat Arena** · Onboarding · Alignment · Analytics
9. [Data Models](#data-models)
10. [Key Architecture Decisions](#key-architecture-decisions)
11. [Controls & Keyboard Shortcuts](#controls--keyboard-shortcuts)
12. [Setup, Build & Deploy](#setup-build--deploy)
13. [MCP Asset Tooling](#mcp-asset-tooling-blender--falai)
14. [Troubleshooting](#troubleshooting)

---

## Technology Stack

| Package | Purpose |
|---|---|
| **React 18** | Component UI |
| **Three.js** (0.168) | 3D rendering (`three-stdlib` for OrbitControls/TransformControls/loaders) |
| **Zustand** (5) | State stores |
| **Tailwind CSS** (3.4) | Styling (theme-token driven; `postcss.config.js`, `tailwind.config.js`) |
| **three-bvh-csg** / **three-mesh-bvh** | Boolean CSG + BVH acceleration |
| **@dimforge/rapier3d-compat** | WASM rigid-body physics |
| **blockly** (11) | Visual Arduino programming |
| **peerjs** | WebRTC P2P (online Robo-Sumo) |
| **uuid** | IDs |
| **Vite** (5) | Dev server + bundler |
| **electron** / **electron-builder** (dev) | Desktop shell / packaging |
| **playwright** (dev) | Headless UI/theme verification |
| **vitest** (dev) | Headless physics tests — real Rapier WASM under Node (`npm test`) |
| **gh-pages** (dev) | GitHub Pages deploy |

> **Install:** new deps sometimes need `npm install --legacy-peer-deps` (three-bvh-csg peer conflict).
> **Icons:** no external icon lib — every icon is an inline SVG (`components/ui/Icon.jsx`) or an emoji. Offline / strict-CSP / Electron safe.

---

## Complete File Structure

```
toolsapp/
├── index.html                      # App entry (Vite); boot shell (BootOverlay takes over)
├── assets-src/models/              # ORIGINAL GLBs (editable source of truth; backup/ = old SUBO variants)
├── assets-src/sounds/              # ORIGINAL weapon SFX (editable source of truth)
├── tools/
│   ├── optimize-models.mjs         # assets-src/models → public/models (prune/1024² textures/webp/meshopt) — `npm run optimize:models`
│   ├── optimize-sounds.mjs         # assets-src/sounds → public/sounds (mono/≤96k/trim silence) — `npm run optimize:sounds`
│   ├── check-bundle.mjs            # startup-JS / lazy-chunk / model-size budget — `npm run check:bundle` (after build)
│   ├── thumbs/render-thumbs.cjs    # renders public/thumbs/<type>.webp + shape_<type>.webp (part/shape picker pictures) from the real models — needs `npm run dev`
│   ├── models/                     # CODE-AUTHORED models: <name>.model.js (three.js source) → export-model.cjs (browser, needs `npm run dev`) → assets-src/models/<name>.glb
│   │                               #   e.g. l298n: `node tools/models/export-model.cjs l298n` then `npm run optimize:models l298n`
│   └── bench/ (startup.cjs · runtime.cjs)  # Playwright benchmarks (throttled startup; drag/idle/scale/churn)
├── utm-dashboard.html              # 2nd Vite page — key-protected analytics dashboard + campaign-link generator (src/dashboard/)
├── vite.config.js                  # base path /Imaginarium/, 2 HTML inputs, VITE_BASE override
├── tailwind.config.js              # remaps gray→--g-*, indigo→--a-* (accent), slate→text channels
├── vitest.config.js                # headless physics tests (tests/physics/*.test.js)
├── postcss.config.js · package.json · netlify.toml · vercel.json
│
├── electron/
│   ├── main.cjs                    # Electron main process (desktop window)
│   └── preload.cjs                 # preload bridge
│
├── docs/
│   ├── UTM-SETUP.md                # analytics setup + metric definitions (landing → sign-up → workshop funnel)
│   └── utm-collector.gs            # Google Apps Script collector — cx_events / cx_links tabs, dedupe, key-protected reads
│
├── public/
│   ├── favicon.svg                 # robot-head tab icon
│   ├── constructa-logo.png         # brand wordmark
│   ├── CNAME                       # custom domain constructa.atumx.in
│   ├── sounds/                     # weapon SFX — GENERATED by optimize-sounds; fetched on arena entry, never at startup
│   │   └── weapon_cannon · weapon_shotgun · weapon_flame · rocket_launch · rocket_explosion  (.mp3, ~157 KB total)
│   └── models/                     # built-in GLBs — GENERATED by optimize-models (meshopt); loaded on demand, never at startup
│       ├── arduino_uno.glb · subo.glb · esp32.glb · servo.glb · motor_dc.glb · motor_bo.glb · led.glb · free_wheels.glb
│       ├── ultrasonic.glb · ir_sensor.glb · gas_sensor.glb · oled.glb · buzzer.glb · ldr.glb · dht11.glb
│       ├── tft28.glb               # Waveshare 2.8" capacitive touch LCD — GENERATED from tools/models/tft28.model.js (mm-accurate, scene units)
│       ├── l298n.glb               # generated from tools/models/l298n.model.js (scene units, no size target — pins in L298N_PINS line up)
│       ├── stepper.glb · uln2003.glb # generated from tools/models/{stepper,uln2003}.model.js (28BYJ-48 + its driver; same rules as l298n)
│       ├── pca9685.glb             # generated from tools/models/pca9685.model.js (16-ch servo driver; PCA9685_PINS line up)
│       ├── weapon_autocannon.glb · weapon_shotgun.glb · weapon_rocket.glb · weapon_flame.glb   # combat weapons (lazy)
│       └── subo.glb is generated from tools/models/subo.model.js (traced from a board photo; SUBO_PINS line up; old variants in assets-src/models/backup/)
│
└── src/
    ├── App.jsx                     # Root shell: layout, render-loop hook, keyboard shortcuts, bond propagation,
    │                               #   right icon-rail; onAnimationTick drives sim (Battle/Arena unmounted since f80a8b1)
    ├── main.jsx                    # React root
    │
    ├── components/                 # ── React UI ───────────────────────────────────────────────
    │   ├── Viewport.jsx            # Three.js canvas, raycasting, gizmo wiring, attachment sync; hosts toolbox + view cube
    │   ├── ViewportToolbox.jsx     # docked edit toolbar (top-left of the 3D view, one icon row): transform / attach-extrude-slice / snap-guides / grid-axes
    │   ├── ViewGizmo.jsx           # Interactive View Cube (top-right); fades under overlays
    │   ├── Header.jsx              # Top bar: project name, theme toggle, Help, Save, File menu, Drive/share/STL
    │   ├── StatusBar.jsx           # Bottom bar: object count + shortcut cheat-sheet
    │   ├── PerfOverlay.jsx         # F9 / Settings → Performance: FPS, render ms, draw calls, tris, GPU mem, DPR, heap, Rapier counts, physics ms (2 Hz sampling)
    │   ├── Toolbar.jsx             # DEPRECATED old left sidebar (kept, unmounted)
    │   ├── PropertiesPanel.jsx     # Selected-object editor (transform/color/material/bend/fillet/dims/save-as-asset)
    │   ├── DimensionEditorPanel.jsx# Typed W/H/D bounding-box resize (center / locked-face)
    │   ├── DimensionOverlay.jsx    # On-canvas size labels
    │   ├── ObjectList.jsx          # Scene hierarchy, multi-select, visibility
    │   ├── AssetLibrary.jsx        # Library section: shapes + Text + Models + import(GLB/GLTF/STL/SVG) + saved assets
    │   ├── ElectronicsLibrary.jsx  # Electronics section: MCUs (Arduino/SUBO/ESP32) + actuators + sensors + weapons; elec-* anchors
    │   ├── MechanicalLibrary.jsx   # Gear / Bolt / Screw / Star creation
    │   ├── BooleanPanel.jsx        # CSG union/subtract/intersect (injected when 2 selected)
    │   ├── FilletPanel.jsx         # Chamfer/fillet edges
    │   ├── ExtrudePanel.jsx        # Face-extrude tool UI (Merge / Keep both / Cancel)
    │   ├── SurfaceAttachPrompt.jsx # Surface-patch selection / bonding prompt
    │   ├── SlicePolylineOverlay.jsx# Editable cut-line overlay for Slice
    │   ├── WiringPanel.jsx         # Pin-to-pin wiring UI (state machine, PIN_DEFS per component)
    │   ├── WiringWorkbench.jsx     # Drag-to-connect 2D wiring workbench (Fritzing-style); shares electronicsStore.connections
    │   ├── ElectronicsPanel.jsx    # Legacy wire-connections editor (kept)
    │   ├── JointPanel.jsx          # Mechanical joint editor + feature-pick
    │   ├── RobotPanel.jsx          # Robot blueprint / module UI
    │   ├── BlocksPanel.jsx         # Blockly workspace → Arduino C++ (lazy-loaded)
    │   ├── CodeEditor.jsx          # Arduino C++ editor + Templates + Run (code-run anchor); pre-flight compiler diagnostics gate
    │   ├── CompilerOutput.jsx      # Arduino-IDE-style compiler report panel (errors/warnings/success + snippet+caret + clickable jump)
    │   ├── SimulationPanel.jsx     # Start/Stop sim (simulate anchor), environment, battle entry
    │   ├── PhysicsPanel.jsx        # Physics section: world/terrain/debug + body/actuator/joint/thermal/encoder + robot gait/balance/power/IMU + live telemetry
    │   ├── DrivePanel.jsx          # In-viewport sim HUD (wheeled + legged drive controls, serial log)
    │   ├── BattlePanel.jsx         # Robo-Sumo HUD + setup (local/online) + Physics-Arena launch (You vs AI)
    │   ├── SettingsPanel.jsx       # Theme, grid/axes, snap, print bed, Performance (profile Auto/Low/Medium/High + advanced overrides)
    │   ├── PanelErrorBoundary.jsx  # Wraps each panel so a crash can't kill the editor
    │   ├── WelcomeOverlay.jsx      # First-run card (Teach me / Tour / Explore)
    │   ├── OverlayBridge.jsx       # Headless: mirrors onboarding flags into overlay coordinator
    │   ├── ConstructaLogo.jsx      # Brand wordmark (img w/ text fallback), BASE_URL-aware
    │   ├── DiscordGate.jsx         # "Join beta community" card (post-load, localStorage-gated) → UTM popup_action
    │   ├── combat/
    │   │   └── CombatHUD.jsx       # Third-person PvP HUD: player L / enemy R cards, crosshair, hit marker, ability bar, camera legend
    │   ├── ui/
    │   │   ├── Icon.jsx            # ~45-glyph inline-SVG icon set (currentColor) — the only iconography source
    │   │   ├── surfaces.js         # GLASS glassmorphism tokens + icon-button styles
    │   │   ├── overlay.js          # useOverlay / useAnyOverlay — overlay-priority registry
    │   │   └── zIndex.js           # central z-index hierarchy (Z.*)
    │   └── onboarding/             # GuidedCoach · ProductTour · HelpMenu · KeyboardShortcutsModal · BeginnerGuideModal · PanelHint · MissionTracker(legacy)
    │
    ├── stores/                     # ── Zustand state (declarative) ───────────────────────────
    │   ├── sceneStore.js           # Objects, selection, CSG objects, grid/axes, project meta
    │   ├── uiStore.js              # activePanel, transformMode, simActive, snap, print bed, tool flags
    │   ├── electronicsStore.js     # Components, connections, servo/motor attachments, Arduino code, sensorValues, simulation.running
    │   ├── physicsStore.js         # Environment, gravity, wind, ground, legged control state
    │   ├── rigidStore.js           # Rigid-body / surface-bond definitions (relativeMatrix)
    │   ├── surfaceStore.js         # Surface-patch relationships
    │   ├── jointStore.js           # Mechanical joints (type/axis/limits/motor)
    │   ├── assetStore.js           # User-saved assets (localStorage)
    │   ├── gameStore.js            # Robo-Sumo + remappable controls (P1/P2 keys + fire + front)
    │   ├── combatStore.js          # Physics-Arena actors (armor/core/heat/stability/team/state) + player/enemy ids + camera mode
    │   ├── gearStore.js            # Gear mesh pairings (meshPairs)
    │   ├── robotStore.js           # Robot blueprint / module state
    │   └── historyStore.js         # Reactive mirror of undo/redo stacks
    │
    ├── managers/                   # ── Imperative logic (Three.js / physics / net) ───────────
    │   ├── SceneManager.js         # Scene/renderer/camera/lights/grid, render loop (onAnimationTick), named views, gizmo, snap, print bed
    │   ├── ObjectManager.js        # Add/remove/update meshes; animateServo/Motor/Led, setBend, reattachLocal, gear chains, bonds
    │   ├── AlignmentManager.js     # Smart alignment + dynamic guide lines while dragging (Canva/Figma/Fusion-style, placement-only)
    │   ├── DriveManager.js         # Enter/exit simulation; routes wheeled vs legged
    │   ├── SimulationManager.js    # Runs Arduino/SUBO code via arduinoParser transpiler; motorSpeeds/servoAngles/ledBrightness; sensor + SUBO shims
    │   ├── WireManager.js          # Pin spheres + hidden-until-needed reveal; 3D wires OFF (SHOW_3D_WIRES=false)
    │   ├── JointManager.js         # Joint markers + constraint solving / child driving; createFeatureJoint
    │   ├── ExtrudeTool.js          # Face extrusion on BufferGeometry
    │   ├── FilletTool.js           # Vertex-chamfer / bevel
    │   ├── PatchManager.js         # Surface patches, face picking, extrude hover preview
    │   ├── StorageManager.js       # IndexedDB persistence + auto-save
    │   ├── BattleManager.js        # Robo-Sumo sim (arcade 2D disc physics, HP, ring-out) + WebRTC netcode
    │   ├── NetworkManager.js       # WebRTC P2P transport (PeerJS) for online battles; ICE resolved per connect (no hardcoded TURN)
    │   ├── iceConfig.js            # resolveIce() — TURN credentials from the `turn-credentials` Supabase Edge Function, STUN-only fallback; checkConnectivity() = the in-app "can I play someone far away?" diagnostic. See docs/ONLINE-PLAY.md
    │   ├── NetworkManager.js       # WebRTC P2P transport (PeerJS) for online battles
    │   ├── GripperSystem.js        # gripper runtime: jaws at servo speed, stop on a LOOSE part (obj.loose), hold/slip/drop; resets to design pose when sim + code stop
    │   ├── CombatManager.js        # Physics-Arena orchestrator: 1 Rapier body/robot, player-vs-AI, drive, ram damage, camera+effects+audio wiring, chassis lean
    │   ├── WeaponManager.js        # Per-robot weapons — primary+secondary SLOTS (ray/rocket/flame), reload/heat, mounts GLB, VFX, onFire hook
    │   ├── arena/                  # ── Third-person PvP layer (arena-only) ──
    │   │   ├── ArenaCameraManager.js   # Camera lifecycle, F1–F4 mode keys, F3 orbit mouse, owns CameraShake; snapshots+restores editor camera
    │   │   ├── ArenaCameraRig.js       # Spring-arm chase: smoothed follow → arm → collision raycast → SmoothDamp → look target + drive bob
    │   │   ├── ArenaCameraModes.js     # Data: Default / F1 Shoulder / F2 Tactical / F3 Orbit / F4 Top-Down (300ms blends)
    │   │   ├── CameraShake.js          # trauma² procedural shake (small=recoil, medium=explosion, heavy=destruction)
    │   │   ├── smoothing.js            # critically-damped SmoothDamp (scalar/vec3/angle), frame-rate independent
    │   │   ├── ArenaAIController.js     # Easy 1v1 AI → {fwd,turn,primary,secondary} (seek/face/fire, ~70% acc, reaction cadence)
    │   │   ├── CombatEffectsManager.js  # Feedback seam: fans damage/fire/detonate → HitEffects + DamageNumbers + audio + shake
    │   │   ├── HitEffects.js           # Pooled sparks/smoke/debris/hit-flash/armor-shards/destroyed fire+smoke
│   │   ├── MeshDeformer.js         # battle damage: vertex dents + per-mesh damage features (copy-on-write, restored in clear())
│   │   ├── damageShader.js         # PBR damage shader: cracks/scratches/dents/pits/soot in the mesh's own lit material
    │   │   ├── SpriteSheets.js        # sprite-sheet player: SHEETS config (grid/fps/loop/anchor), one shared GPU texture array + one instanced draw per sheet
    │   │   ├── SheetEffects.js        # dust() / burn() / scrape() over SpriteSheets + the replay log; owned by HitEffects
    │   │   ├── DamageNumbers.js        # Floating damage numbers (imperative DOM overlay, same-target aggregation)
    │   │   └── ArenaAudio.js           # Combat sounds: SAMPLED mp3s for the 5 weapon events (`SAMPLES` = per-event window/release/rate-jitter, tuned to each weapon's fireRateHz; the flamethrower is a HELD LOOP via `hold()`, not a 14 Hz retrigger) + synth generators for everything else AND as the load-failure fall-back
    │   ├── history/
    │   │   ├── HistoryManager.js   # Command-stack undo/redo (transactions, 1000-cap)
    │   │   ├── Command.js          # Command / CompositeCommand / SnapshotCommand
    │   │   └── editorDispatch.js   # Single sanctioned mutation facade
    │   ├── physics/
    │   │   ├── PhysicsManager.js   # Rapier WASM world; bodies/joints; combat: createCombatBody/impulse/raycast/contact events
    │   │   ├── PhysicsIntegrator.js# Kinematic fallback (inertia, drag, friction, wind)
    │   │   ├── MassCalculator.js   # Volume×density mass, inertia, frontal area
    │   │   ├── EnvironmentConfig.js# Earth/Moon/Mars/Zero-G presets
    │   │   └── robotics/           # ── ARTICULATED PHYSICS (legged robots; see "Articulated physics") ──
    │   │       ├── ArticulatedRobot.js  # Physics graph → 1 Rapier body/link + impulse joints; servos, contacts, sensors, stability, power
    │   │       ├── RoboticsRuntime.js   # Fixed-timestep orchestrator (multi-robot, terrain, render interpolation)
    │   │       ├── ArticulatedSession.js# App lifecycle: scene → graph → runtime; mesh reparent/restore; Servo.write routing
    │   │       ├── sceneGraph.js        # Scene (servo pivots, attachments, bonds, jointStore) → PhysicsGraph
    │   │       ├── PhysicsGraph.js      # Pure-data graph format + validation/topology helpers
    │   │       ├── ServoActuator.js     # Servo model: profile, PD, DC torque-speed, backlash, deadband, electrical; presets
    │   │       ├── ThermalModel.js · BatteryModel.js   # actuator heating/derate/cut-out · OCV/sag/current-limit/brownout
    │   │       ├── sensors.js           # IMU (noise/bias/drift/complementary filter) · joint encoder (quantised)
    │   │       ├── kinematics.js        # Generic PoE FK + DLS IK (3-D/6-D, limits, failure states)
    │   │       ├── gait.js · balance.js # Generic gait (crawl/walk/trot/pace/bound/gallop/tripod/wave/custom, COM sway) · IMU/COM balance
    │   │       ├── stability.js         # COM, support polygon (convex hull), margin → stable/marginal/unstable
    │   │       ├── materials.js · terrain.js  # friction/restitution/density presets · slope/stairs/uneven/rocks/gaps/platform
    │   │       ├── DebugDraw.js · telemetry.js # debug overlay · non-React telemetry bus + sketch hardware bridge
    │   │       ├── config.js            # defaults, per-object/robot/world resolution, project migration
    │   │       └── robotTemplates.js · units.js  # reference quadruped/hexapod graphs · SI ↔ scene-unit bridge
    │   └── robot/
    │       ├── LeggedSystem.js     # Auto-detect + drive hexapod/quadruped/biped
    │       ├── GaitEngine.js       # Tripod/trot/alternating gaits
    │       ├── IKSolver.js         # Leg IK foot targets
    │       └── DifferentialDrive.js# Wheeled diff-drive math
    │
    ├── combat/                     # ── Combat framework (physics-independent logic) ──────────
    │   ├── CombatStats.js          # Robot class (light/medium/heavy) + stat block from real mass (HP/mobility/resist)
    │   ├── DamageManager.js        # THE single damage funnel (armor→core, crit, stability/heat, friendly-fire hook)
    │   ├── StabilitySystem.js      # Stability meter → stumble/stagger
    │   ├── HeatSystem.js           # Heat meter → overheat (hysteresis)
    │   ├── StatusEffectSystem.js   # Timed debuffs (burning/slow/disabled)
    │   ├── weaponRegistry.js       # Data-driven weapon defs (autocannon/shotgun/rocket/flame + built-in melee)
    │   ├── ProjectileManager.js    # Pooled swept-raycast rockets → ExplosionSystem
    │   └── ExplosionSystem.js      # Radial damage + impulse falloff + flash + onDetonate hook
    │
    ├── robot/                      # ── Robot blueprint / module / AI runtime ────────────────
    │   ├── RobotBlueprint.js · RobotRuntime.js · ModuleLoader.js · ModuleHost.js
    │   ├── PowerSystem.js · componentRegistry.js · modules.js
    │   ├── autoBlueprint.js · blueprintBuilder.js   # derive a blueprint from the scene
    │   └── ai/ (AIRuntime.js · behaviors.js)
    │
    ├── blockly/
    │   ├── arduinoBlocks.js        # Custom Arduino hardware blocks + toolbox
    │   └── arduinoGenerator.js     # Blockly → Arduino C++ generator
    │
    ├── arduino/                    # ── Simulator sensor libs + genuine Arduino sources ───────
    │   ├── sensorSim.js            # Single reusable sensor-reading interface (scene-driven / manual values)
    │   ├── sensorLibs.js           # Runtime LDR/DHT11/ColorSensor/RGB classes injected into sketches (like Servo)
    │   └── libraries/              # REAL Arduino library sources (source of truth, shipped for users)
    │       ├── Subo/ (Subo.h/.cpp, MotorExpansion.h/.cpp, pitches.h, keywords.txt, library.properties, README)
    │       ├── LDR/ · DHT11/ · ColorSensor/ (each .h/.cpp)
    │       └── examples/ (*.ino per library)
    │
    ├── onboarding/
    │   ├── onboardingStore.js      # UI-only onboarding state (welcome/tour/coach/modal flags), localStorage
    │   ├── coachSteps.js           # 27 guided-coach steps (selector + copy + read-only detect rule)
    │   ├── tourSteps.js            # 10 passive product-tour highlights
    │   └── missions.js             # Legacy mission checklist (superseded)
    │
    ├── hooks/
    │   ├── useHistory.js           # Delegates to editorDispatch (legacy snapshot() bridge)
    │   ├── useScene.js · useSelection.js
    │
    ├── theme/theme.js              # getTheme/toggleTheme — data-theme on <html>, persisted, default dark
    │
    ├── utils/
    │   ├── geometryFactory.js      # Primitive geometry + applyBendDeform
    │   ├── csg.js                  # runBoolean() — CSG with gizmo-correct positioning
    │   ├── arduinoParser.js        # Full Arduino C++ lexer + parser + JS transpiler
    │   ├── arduinoDiagnostics.js   # Compiler-style pre-flight analyzer (Arduino-IDE diagnostics: errors/warnings/suggestions/stats)
    │   ├── electronicsFactory.js   # Electronics component meshes + pin spheres/labels
    │   ├── modelLoader.js          # GLTF/GLB/STL import + on-demand deduped GLB cache (loadModel/ensureModels/prefetchModels, MeshoptDecoder, MODEL_SCALE_TARGET)
    │   ├── devicePerformance.js    # capability read → LOW/MEDIUM/HIGH profile, QUALITY_PRESETS, resolveQuality, AdaptiveResolution (EMA + hysteresis)
    │   ├── bootProgress.js         # boot stages core → renderer → workspace (BootOverlay)
    │   ├── csgLib.js               # lazy three-bvh-csg: await loadCSG() before csg.js/sliceTool.js
    │   ├── svgImport.js            # svgTextToGeometry — extrude SVG → solid
    │   ├── sliceTool.js            # Plane/polyline mesh slice
    │   ├── robotAssembly.js        # Union-find grouping of bonded/attached parts → robots (rootId, robotOptions)
    │   ├── l298n.js · stepper.js   # motor drivers as pure logic: L298N H-bridge · ULN2003 + 28BYJ-48 coil-field stepper model (Stepper.h runs in the sandbox)
    │   ├── continuousServo.js      # FS90R-style 360° servo (type servo_cr): Servo.write angle → signed drive speed; wires/codes like a servo, drives like a motor
    │   ├── gearMotor.js            # BO motor gearbox (obj.gearRatio 48/90/120/220): speed↔torque + rolling-load model → per-side DifferentialDrive speedScale
    │   ├── encoderMotor.js         # TT motor + Hall encoder (type motor_enc): real shaft speed → signed quadrature count; sandbox replays A/B edges into attachInterrupt()/Encoder(a,b)
    │   ├── pca9685.js              # 16-ch I2C servo driver: Adafruit_PWMServoDriver register maths → pulse µs → servo angle; I2C bus/VCC/V+ wiring (nets, chaining), address jumpers 0x40–0x47
    │   ├── gripper.js              # servo claw (type gripper): jaw geometry, servo squeeze force, hold check 2·μ·F ≥ m·g; coded/wired like a servo (write(0)=open)
    │   ├── mecanum.js              # mecanum wheels (Wheel part, wheelStyle 'mecanum', rollerHand A/B): roller axes shared by model + physics; least-squares twist (vx, vy, ω) from every wheel → DriveManager strafes; X/O/mixed layout check
    │   ├── export.js               # JSON/STL/GLTF export + import
    │   ├── printExport.js          # STL export + printability analysis
    │   ├── share.js                # Share-link build/read (project packed into URL hash)
    │   ├── utmTracking.js          # Workshop analytics: vid/email/attribution on every event → Apps Script collector
    │   └── helpers.js              # buildProjectSnapshot (save/load), snapRotationToAxes, misc
    │
    └── styles/globals.css          # Theme CSS variables (--g-*/--a-*), scrollbars, focus rings, theme-anim
```

---

## UI Shell & Layout

The app is **viewport-first**. `App.jsx` renders a vertical shell:

```
┌───────────────────────────────────────────────────────────────┐
│  Header  (logo · project name · ☀/🌙 · ? Help · Save · File)     │  z-40
├───────────────────────────────────────────────────────────────┤
│  ┌──────────┐          VIEWPORT           ┌──────────────┐ ┌────┐│
│  │ floating │        (largest area)       │ active right │ │icon││
│  │ toolbox  │          + View Cube ↗      │   section    │ │rail││
│  └──────────┘                             └──────────────┘ └────┘│
├───────────────────────────────────────────────────────────────┤
│  StatusBar  (object count · shortcut cheat-sheet)               │
└───────────────────────────────────────────────────────────────┘
```

- **No permanent left sidebar** (old `Toolbar` unmounted). Tools live in the docked **ViewportToolbox** (top-left, one row of icon buttons, names in tooltips): transform (W/E/R) · attach/extrude/slice · snap/turn-snap/guides · grid/axes.
- **Primary journeys (UX structure):**
  - *Start* — `WelcomeOverlay` is the start screen (first visit, and File → New project): Build my first robot (guided coach) · Empty project · starter projects with pictures (`utils/presets.js`, `public/thumbs/preset_*.webp` from `tools/thumbs/render-preset-thumbs.cjs`). Never auto-opens over `?project=` / `?share=` / `?mcp` links.
  - *Run* — the header's **Simulate / Stop** (`managers/simControl.js` `useSimToggle`) is the one primary action, reachable from every section; Simulate → Run uses the same toggle. Save is secondary (autosave runs anyway). Coach/tour steps target `data-tour="simulate-header"`.
  - *Edit a part* — selecting shows the floating `SelectionInspector` (rename · solid/hole · colour · duplicate · delete · More settings → Design → Edit); hidden while simulating, under overlays, or when the Edit tab is already open. The app opens on Design → Library (not Edit). The Edit tab leads with "Shape and position"; bonding ("Attach to other parts") comes after.
  - *Add a part* — click-to-place (`managers/placement.js`): a library card (Shapes / Electronics / Mechanical / Models, via `placeCardProps`) picks the part up, an orange ring follows the mouse on the workplane (snapped to the move-snap step, else 0.5), a click places it (Shift = keep placing, Esc / Cancel puts it back, "Put in the middle" for keyboard users); dragging a card onto the 3D view does the same. A click that moved >5 px is an orbit, not a placement. Only x/z come from the click — the part keeps its default height. Keys 1–0 and the MCP `add_part` still add instantly.
  - *Edit actions* — `managers/editActions.js` is the ONE implementation of copy/paste/duplicate (smart repeat)/delete/group (N parts, folded pairwise)/ungroup/align/mirror/lock/hide/show-all; the `EditBar` (second toolbar row), the inspector and the keyboard all call it. `ViewControls` (left edge): home · fit · zoom ± · flat view (`sceneManager.setFlatView` narrows the FOV to 4° and steps back — no second camera, since several managers hold the camera).
  - *Multi-select* — `sceneStore` keeps `selectedId` (primary) + `secondaryId` for every one/two-part feature; parts beyond that live in `extraIds`, valid only while `extraFor === selectedId`. Read the whole selection with `selectedIdsOf(state)`; change it with `setSelectionList` / `toggleSelect`. A locked part (`obj.locked`) gets no gizmo/handles and can't be dragged.
  - *Feedback* — tool-mode hints are ONE bottom-centre toast in `Viewport` (with Done/Cancel/Combine actions), never a top pill over the toolbar. Selecting two shapes no longer auto-switches to Combine; the toast offers it.
  - *Navigation* — clicking the rail item you're in keeps the panel open (close with ×).
- **Visual language (Tinkercad-inspired):** flat white panels, hairline borders, small radii, no glass/glow/gradients, no emoji in chrome. Orange marks only the one primary action (Save, Run) and "you are here" (active rail item, active tab underline, active tool). On/off settings use a grey "on". Pickers are picture grids (`public/thumbs/`), labels are plain words with the model number in the tooltip. Shared primitives in `globals.css`: `ui-btn(-primary/-quiet)`, `ui-tabs/ui-tab`, `ui-seg`, `ui-tool`, `ui-lib-card`. `globals.css` also carries a scoped **side-panel migration layer** (`.ui-context-panel …`): legacy ALL-CAPS 9–10 px labels render as sentence-case 11 px and legacy solid indigo/purple states render as the quiet tinted state — new UI should use the primitives instead of relying on it.
- **View Cube** (`ViewGizmo`, top-right): turns with the camera; **drag it to orbit** (unlimited sideways, top to bottom vertically — `sceneManager.orbitBy`), clickable faces snap the camera; passive — fades out under any overlay.
- **Right workspace** = full-height section panel + slim grouped **icon rail** (drag-resizable 224–560 px). One section at a time.

**Right-panel sections** (`shell/nav.js`; rail label → tabs → panel ids):
Design → Library (shapes + Mechanical parts) · Edit (`properties`, + Joints) · Combine (`boolean`) — Build → Electronics · Wiring (Workbench / Pin list) — Code → Blocks · C++ — Simulate → Run (`sim`) · Robot · Physics — Settings. Internal ids (`cad`, `elec`, panel ids, `data-tour` anchors) are unchanged; only labels changed. Basic shapes get a fixed colour per type (`utils/shapeColors.js`) so they match their picture.
The **⊕ Boolean** section is injected only when two boolean-capable objects are selected.

---

## Design System / Theme

CSS-variable token system in `globals.css` (not a Tailwind ramp hack):
- Neutrals `--g-50…--g-950` (space-separated RGB so `<alpha-value>` opacity works); Accent `--a-*` = **orange `#F97316`** both themes.
- `tailwind.config.js` remaps `gray-*`→`--g-*`, `indigo-*`→`--a-*`, `slate-*`→text channels, so existing classes flip between themes with **no markup edits**.
- **Light/Dark** in `theme/theme.js` — stamps `data-theme` on `<html>`, persists to localStorage, default dark; `.theme-anim` fades colours ~200 ms.
- Shared **glass** tokens in `ui/surfaces.js`; inline-SVG icons in `ui/Icon.jsx`.
- **Caveat:** text drawn directly on the always-white 3D canvas uses fixed hex, not the flipping tokens.

**Overlay layering** (`ui/overlay.js` + `ui/zIndex.js` + `OverlayBridge`): passive widgets (View Cube) defer to any open popup. Register a new overlay with one line — `useOverlay('id', open)`. Z-scale: viewport 0 · toolbox 20 · viewCube 30 · dropdown 40 · dialog 50 · coach 120 · modal 130 · toast 200. (CombatHUD sits at z-90, its damage-number layer at z-95.)

---

## State Management (stores)

~13 Zustand stores hold declarative state; managers hold imperative logic; components subscribe + call managers. Key stores:

- **sceneStore** — `objects[]`, selection (`selectedId`/`secondaryId`), CSG add/group/ungroup, grid/axes, project meta, `standaloneIds`.
- **uiStore** — `activePanel` (free-form string), `transformMode`, `simActive`, snap, print bed, surface/extrude/slice tool flags.
- **electronicsStore** — components, `connections`, servo/motor `attachments`, Arduino `code`, `sensorValues` (manual/scene sensor inputs), `simulation.running`.
- **physicsStore** — environment, gravity, air density, friction, wind, `isLeggedRobot`, `leggedControl`.
- **rigidStore** / **surfaceStore** — surface bonds (`relativeMatrix`) + patch relationships.
- **jointStore** — mechanical joints. **gearStore** — gear mesh pairings. **robotStore** — blueprint/modules.
- **gameStore** — Robo-Sumo state + **remappable controls** (`p1`/`p2` keys + `front` + `fire`), persisted to `localStorage['subo.controls']`.
- **combatStore** — Arena actors keyed by rootId `{armor,core,heat,stability,staggered,overheated,state,team,effects}` + `playerId`/`enemyId`/`hitMarkerAt`/`cameraMode`.
- **historyStore** / **assetStore** — undo-stack mirror / saved assets.

---

## Managers

Managers own all Three.js / physics / network mutation. The render loop lives in **SceneManager** (`onAnimationTick`, injected by App). Highlights:

- **ObjectManager** — the mesh registry; animation of servos/motors/LEDs, gear chains, bond propagation, `reattachLocal`.
- **AlignmentManager** — magnetic snap + fading guide lines during a Move drag (placement-only).
- **DriveManager** — enters sim; picks wheeled (≥2 motors wired) vs legged (servo+arm leg pairs) path.
- **SimulationManager** — transpiles + runs Arduino/SUBO/Blockly-generated C++; exposes motorSpeeds/servoAngles/ledBrightness; injects SUBO library API + sensor libraries.
- **WireManager** — pin spheres; 3D wire tubes + 3D drag-to-connect are switched OFF (`SHOW_3D_WIRES = false`: wiring is made and shown only in ELEC → Wiring); **hidden-until-needed pin reveal** (pins show only when the Wiring panel is open or the board is selected).
- **BattleManager / NetworkManager** — Robo-Sumo (local + online WebRTC, split-authority, geometry streaming).
- **CombatManager + arena/** — Physics-Arena (see [Combat Arena](#combat-arena--physics-arena)).
- **physics/** — Rapier world + kinematic fallback + mass/env config.
- **history/** — command-stack undo/redo via the single `editorDispatch` facade.

---

## Utilities

Pure helpers: `geometryFactory` (primitives + bend), `csg` (boolean w/ gizmo centering), `arduinoParser` (C++ lexer→parser→JS transpiler), `electronicsFactory` (component meshes + pins), `modelLoader` (GLB/GLTF/STL + preloading + `MODEL_SCALE_TARGET`), `svgImport`, `sliceTool`, `robotAssembly` (union-find → robots), `export`/`printExport`/`share`, `utmTracking`, `helpers` (save/load snapshot).

---

## Subsystems

### CAD / Solid editing
Primitives + polyhedra + Text + SVG→solid + GLB/GLTF/STL import. **Boolean CSG** (union/subtract/intersect, gizmo-correct via `csg.js`), **Extrude** (pick face → walls → merge), **Fillet/Chamfer** (vertex bevel), **Slice** (draw a cut line), **geometry bending** (cylindrical `applyBendDeform`), typed **Dimension Editor**, **mechanical joints** (fixed/hinge/revolute/slider/ball/servo), **surface bonding** (`relativeMatrix`, propagated each frame), **gear pairing**.

**Attached parts stay together until Split / Detach** (`managers/bondCarry.js`): moving or turning any member moves the whole welded assembly (`moveAssemblyTo` — typed position, Align, gizmo, slide, arrow keys); resizing a member keeps every contact face where it was (`beginBondResize` / `refitBondResize` — handles, gizmo scale, size labels, typed sizes); the drop step (`stickAfterDrop`) never re-sticks, unsticks or moves a part that is already attached. Only the Attach card's Slide / Rotate changes where a part sits on its partner.

### Electronics & wiring
Arduino, **SUBO** (custom ESP32-S3), **ESP32 DevKit V1** (own section below), servo, DC/BO motor, LED, sensors (IR/ultrasonic/gas/OLED/buzzer/LDR/DHT11/color + PIR/flame/soil/rain/sound/touch/Hall modules and the I²C BMP280 + MPU6050 accelerometer/gyroscope — procedural real-size models in `electronicsFactory` `MODULE_SENSOR_LAYOUT`, readings in `arduino/sensorSim.js`, I²C bus in `utils/i2cSensors.js`, scene motion in `arduino/motionSim.js`), **Waveshare 2.8" capacitive touch LCD** (`tft28`: 240×320 ST7789 SPI + CST328 I2C touch, 13-pin GH1.25 header; one pin table in `utils/tft28.js`; model built from Waveshare's 2D drawing — 3D + wiring only, no screen/touch simulation yet), weapons. Two synced wiring views: **WiringPanel** (pin-to-pin state machine) and **WiringView** (the live CAD meshes laid flat and seen from above — parts listed in its `UPRIGHT` set are tipped onto their backs; pins from the mesh, 90° wires via `utils/wireRoute.js`; drag saves `obj.wiringOffset` only, corners are `connection.route`). The old 2D `WiringWorkbench` is no longer mounted (its `shapeOf` is still tested). Wires are NOT drawn in 3D (`WireManager` `SHOW_3D_WIRES = false`); connections live only in `electronicsStore.connections`. Registering a new board touches: `modelLoader`, `electronicsFactory`, `ObjectManager`, `sceneStore`, `ElectronicsLibrary`, `WiringPanel`, `CodeEditor`, `App`, `MassCalculator`.

### ESP32 DevKit V1
ESP32-WROOM-32 on the 30-pin header, as a third board target. **One pin table** (`utils/esp32Board.js` — 30 pins, 12-bit ADC 0–4095, input-only 34/35/36/39, DAC 25/26, touch, strapping, no GPIO0/6–11) feeds the 3D board (`electronicsFactory.createEsp32Group`), the wiring UI (`PIN_DEFS.esp32`) and `validateEsp32Pin()`. Firmware uses the Arduino-ESP32 API (LEDC PWM, `dacWrite`, `touchRead`, 12-bit `analogRead`) through the SAME transpiler + sandbox; `arduinoDiagnostics` gains ESP32 pin rules (illegal pin = error, strapping/ADC2 = warning, literal args only). **Wi-Fi and Bluetooth are SIMULATED** (modelled state machines, labelled as such in the UI): Bluetooth Classic is unreachable from any browser and Web Bluetooth is Chromium-only. **Program-defined controls** — a sketch declares `// @control slider speed 0 255` and the control appears in SIMULATE → Simulator → ESP32, read with `controlValue("speed")`, pushed with `controlPublish()` (`utils/esp32Controls.js`, UI `Esp32Panel.jsx`). `managers/esp32Link.js` is a Web Serial seam for an ALREADY-FLASHED board — **untested against hardware**; a browser can never compile or flash firmware. Full detail + honest limits: `docs/ESP32.md`.

### Arduino / Blockly programming & simulation
`arduinoParser.js` = full C++ lexer → parser → JS codegen run in a sandboxed eval with Arduino API shims. Any `D<n>`/`IO<n>` pin → GPIO, so **SUBO reuses the parser unchanged** (SUBO constants + library prepended). Blockly programs convert to the same C++ via `arduinoGenerator`. `SimulationManager` injects SUBO API (matrix/buzzer/`MotorExpansion`) + sensor libraries.

**Compiler diagnostics (`arduinoDiagnostics.js` + `CompilerOutput.jsx`)** — a pre-flight analyzer giving Arduino-IDE/PlatformIO-style feedback. On **Run**, CodeEditor + BlocksPanel call `analyzeArduino(code, {board})` *before* the runtime; if it returns blocking **errors**, execution is withheld and a compiler report is shown. **Fully additive** — it does not touch `arduinoParser` or `SimulationManager`; a valid sketch returns zero errors and runs exactly as before (the analyzer is precision-first: anything uncertain is a non-blocking **warning**, never an error).
- **Own tokenizer** tracks line+column+snippet; collects **multiple** diagnostics per pass (unlike the parser's first-throw).
- **Errors:** missing `;` (before `}` / new statement), unbalanced/mismatched brackets, unterminated string/char/comment, invalid number, unknown function/identifier (with **Levenshtein "did you mean"** suggestions), wrong argument count, `digitalWrite` arg-2 type check, invalid pin (`IO50` → IO1–IO21), **board mismatch** (SUBO API on an Arduino board → `#include <Subo.h>?`), duplicate function, invalid/misspelled include.
- **Warnings (non-blocking):** assignment in condition, division by zero, always-true condition, potential infinite loop, unused variable, unreachable/dead code.
- **Suggestion engine:** case-insensitive exact match first (`pinmode`→`pinMode`), else nearest within an edit budget (`digitalWrte`→`digitalWrite`, `Subbo`→`Subo`).
- **Success report:** ✓ Compilation Successful + stats (lines/functions/variables/libraries/warnings/time) + "Ready to Execute".
- **UI (`CompilerOutput`):** red errors / yellow warnings / green success, icons, code snippet with a `^` caret under the offending token, expandable explanations, and click-to-jump (CodeEditor scrolls + selects the offending line). Blockly runs the SAME diagnostics on its generated C++.

### Sensors (simulation)
`arduino/sensorSim.js` = the single reusable reading interface (scene-driven or manual `electronicsStore.sensorValues`). `arduino/sensorLibs.js` = runtime LDR/DHT11/ColorSensor/RGB classes injected into sketches like `Servo`. `arduino/libraries/*` ships the **genuine Arduino sources** (Subo, LDR, DHT11, ColorSensor + examples) — the source of truth the sims mirror method-for-method.

### Physics simulation
**Rapier WASM** (`PhysicsManager`) + kinematic fallback (`PhysicsIntegrator`) — inertia, drag, rolling friction, wind. `MassCalculator` = volume×density mass. Presets: Earth/Moon/Mars/Zero-G. Scale: 1 su = 1 cm (parts are drawn at real size; STL export 10 mm per unit). The combat arena keeps the 5 cm gravity it was tuned for. (`rapier3d-compat` inlines its WASM and does **not** need SharedArrayBuffer/COOP-COEP; it is a lazy chunk, idle-prefetched after boot.)

### Robots — wheeled & legged
Wheeled: auto-detect ≥2 motors → `DifferentialDrive`. **Legged: articulated physics** (next section) whenever the blueprint's locomotion is `legs`; the old kinematic `LeggedSystem` + `GaitEngine`/`IKSolver` (managers/robot/) is kept as the **fallback** (graph has no actuated joints, Rapier not ready, or Robot → Physics model = `kinematic`). `DrivePanel` HUD.

### Articulated physics (legged robots) — `managers/physics/robotics/`
The robot moves because **controller → actuator torque → joint → rigid bodies → contacts → physics**, never because a mesh transform is set.
- **Pipeline** (`RoboticsRuntime`, fixed 240 Hz default, ≤8 substeps/frame, render interpolated): per step `control` (the blueprint's modules via `ModuleHost`, stage-ordered: `GaitEngine` → `BalanceSystem` → `InverseKinematics` → `ServoPhysics` → `JointPhysics`) → `world.step()` → `postStep` (contacts → IMU/encoders → COM/support polygon → battery/thermal → pose history).
- **Graph** (`sceneGraph.js`): links = union-find over bonds + parts attached into a servo horn (the horn pivot's contents = the child link); loose parts join what they physically touch (knee servo on a thigh), else the base. Joints: servo pivot → actuated revolute (anchor = pivot, axis = pivot's local Y); motor attachments → free continuous; jointStore hinge/slider/ball → passive. Colliders are per-object OBBs (or sphere/cylinder/capsule/convex) using only an object's OWN meshes (skips attached parts and editor overlays: pins, wires, outlines…).
- **Servo** (`ServoActuator.js`): profiled setpoint → PD → **clamped to** the DC torque-speed line × (bus V / rated V) × thermal derate × supply limit → back-solved into Rapier's **force-based joint motor** (solved implicitly — stable on light links) → can never exceed its torque; overloaded joints sag/stall. Backlash, deadband, gear friction, efficiency, winding-loss current, heat. **Armature** (reflected rotor inertia) is added to the child link about the joint axis (conditioning + realism; approximation: also resists whole-body rotation about that axis).
- **Contacts**: exact normal forces (Rapier's accumulated impulse × N/(N+1) for N solver iterations); friction per foot = exact Coulomb when slipping, Newton-residual share (clamped to the cone) when sticking — Rapier's JS API doesn't expose tangent impulses. Stick/slip switches μs↔μd per foot (Min combine rule).
- **Firmware**: `Servo.write()` → `objectManager.animateServo` → servo router → actuator target. Sketches can also use `IMU` (`begin/update/getRoll/getPitch/getYaw/getAccelX…/getGyroX…`), `Encoder enc(pin)` (`read()` servo-degrees, `readVelocity()`), `Battery` (`readVoltage/readCurrent/readPercent`) — all read the simulated sensor models. `walk()/turn()` and the arrow keys drive the gait.
- **Config** (sparse, rides existing save/undo): per object `obj.physics = {material, mass, collider, servo:{preset,…,thermal,encoder}, joint:{minAngleDeg,maxAngleDeg,damping,friction}}`; per robot on the assembly root `obj.physics.robot = {model, forward, gait, balance, power, imu}`; world in the project snapshot `physics` key (gravity, timestep, solver, terrain) via `physicsStore.serializePhysics/loadPhysics`. Old projects load with defaults.
- **Multi-robot**: each robot gets a Rapier collision-group slot (links never self-collide; robots/terrain collide). In-app the simulator runs ONE scene robot (as before); the runtime and tests run several. Robot **blueprint/AI** system in `src/robot/` (`RobotBlueprint`/`ModuleLoader`/`RobotRuntime`/`autoBlueprint` + `ai/`).

### Robo-Sumo Battle (Mode A)
Push out of a ring / drain HP by ramming; 100 HP, 3 lives. **Arcade 2D disc physics** (NOT Rapier). Local (P1 WASD / P2 arrows) + **online WebRTC/PeerJS** with split-authority netcode, box-cluster proxy → streamed exact geometry (backpressure-paced), orientation via `geometa`. `BattleManager` + `gameStore`.

### Combat Arena — "Physics Arena"
A Rapier-based, modular combat engine (distinct from the arcade Sumo). Launched from **Battle → 🤖 Physics Arena — You vs AI**. Ticked from `App.onAnimationTick` when `combatStore.arenaActive`.

**Core (`src/combat/` + CombatManager/WeaponManager/physics):**
- Each robot = **ONE Rapier dynamic body** (box approximating the assembly), yaw-locked upright, real mass → heavy shoves light. **Body id === assembly rootId** (contacts/raycasts resolve to the actor).
- **Movement** is impulse-driven (`_drive`): linear impulse toward `input.fwd*maxSpeed` (forward = reverse, `REVERSE_SCALE=1.0`), torque impulse toward a target yaw rate. Tuning: `MAX_SPEED 16`, `ACCEL_GAIN 0.62`, `TURN_RATE 5.0`, `TURN_GAIN 0.9`; per-robot `CombatStats` scales speed/turn with mass.
- **Damage funnel** (`DamageManager`) — every source emits one `DamageEvent`; armor absorbs → overflow to core → destroyed; crit on exposed core; friendly-fire hook. **CombatStats** = class + stats from real mass. **Stability/Heat/StatusEffect** systems modulate control. **Weapons** (`weaponRegistry` + `WeaponManager`): ray (autocannon/shotgun) · rocket (`ProjectileManager`→`ExplosionSystem`) · flame; **primary+secondary slots** (LMB/RMB; secondary defaults to built-in **Melee Strike**).

**Third-person PvP layer (`src/managers/arena/`)** — makes the arena feel like a mech game (player controls robot[0], AI drives robot[1]):
- **Player controller** — WASD move (mouse never rotates), **LMB primary / RMB secondary**. **`ArenaAIController`** — easy, beatable AI emitting the same input shape (seek→face→fire, ~70% accuracy, 400–600 ms reaction, strafe/back-off/unstick).
- **Camera** (arena-only; snapshots + restores the shared editor camera): `ArenaCameraManager` (lifecycle, F1–F4 modes, F3 orbit mouse, owns `CameraShake`) → `ArenaCameraRig` (smoothed follow → spring arm → wall-collision raycast → SmoothDamp position → look target + velocity look-ahead + speed-scaled distance/FOV + engine drive-bob; level horizon). Modes: Default / F1 Shoulder / F2 Tactical / F3 Orbit / F4 Top-Down (300 ms blends). All critically damped (`smoothing.js`), frame-rate independent.
- **Feedback** — `CombatEffectsManager` fans damage/fire/detonate to `HitEffects` (sparks/smoke/debris/hit-flash/armor-shards/destroyed fire), `DamageNumbers` (DOM overlay, aggregated), `ArenaAudio` (sampled weapon SFX + synth placeholders elsewhere), `CameraShake`. Subtle **chassis lean/sway/suspension** on robots (visual-only, physics untouched).
- **HUD** (`CombatHUD`) — player L / enemy R (armor/HP/stability/heat + weapon/ammo), crosshair + hit marker, ability bar, camera-mode legend, overheat vignette, Exit.

**Stage status:** Done 1–4 (bodies+HP · damage+classes · stability/heat/status · weapons/projectiles/explosions) + PvP feel pass. Pending 5–8 (teams/co-op · AI archetypes/objectives/hazards · online netcode · polish).

### Onboarding / Tutorial (UI-only, read-only)
`onboarding/` store + `components/onboarding/`: WelcomeOverlay, GuidedCoach (27 state-detected steps), ProductTour (10), HelpMenu, KeyboardShortcutsModal, BeginnerGuideModal, PanelHint. Steps complete on **actual app state**, never DOM clicks. `data-tour` anchors drive spotlights — don't rename without updating `coachSteps.js`/`tourSteps.js`.

### Alignment guides
`AlignmentManager` — while Move-dragging (gizmo or sliding on the grid), magnetically snaps to nearby centers/edges/faces and draws a **dotted magenta fat line** (`Line2`, 3 px, screen-constant dashes) for every edge/middle of the moving part that lines up with an edge/middle of another part — Canva-style, several at once (max 6, nearest first), each spanning all the parts that share it; on the grid they lie on the floor. Placement-only (like grid snap); never mutates other objects. **Reference lines** (red, with the gap in cm) run from the moving part to its nearest neighbour while dragging and while placing a library part (`_references` / `placementPreview`). The Ruler tool is no longer in the toolbar (`RulerPanel`/`toolsStore.ruler` code kept, unmounted). `managers/CenterLines.js` draws **center axes** (red X · green Y · blue Z + a dot): solid for the primary selected part, dashed for further selected parts and, during a drag, for the 6 nearest other parts; toggle: Snap menu / Settings → Center lines (`uiStore.centerLines`).

### Performance & loading
- **Progressive boot:** only `main` (~424 KB gz) loads before the workspace; `bootProgress` stages core → renderer → workspace drive `BootOverlay`. Lazy chunks: BlocksPanel/Blockly (click-to-load), PhysicsPanel, Rapier + ArticulatedSession (`preparePhysics()`, idle-prefetched), three-bvh-csg (`loadCSG()`, idle), Supabase (`getSupabase()`).
- **Models** are never loaded at startup: `ensureModels(keys)` before creating a part / loading a project; Viewport defers mesh creation until its model is loaded; Library/Electronics hover-prefetch. Deduped promise cache; shared geometry flagged `geometry.userData.__shared` so `disposeNode` never frees it.
- **Quality:** `devicePerformance.js` classifies the device (no fingerprinting beyond local caps) → preset (DPR range, shadows, shadow-map size, AA, telemetry Hz). **Graphics profiles never change physics** (240 Hz everywhere; 120 Hz "Preview physics" is an explicit Settings opt-in). Integrated GPUs never auto-start on High. `AdaptiveResolution` lowers DPR under sustained slow frames (faster below 30 fps), recovers slowly. User choice in Settings → Performance (`uiStore.perf`, `localStorage['constructa.performance.v1']`); AA change needs a reload.
- **Render on demand:** the loop paints at full rate only while woken (`sceneManager.requestRender(ms, cameraOnly)`), else a 1 s safety-net repaint. Store changes, gizmo, orbit, viewport pointer input, model loads and simulation wake it — **anything that changes the 3D view outside a store must call `requestRender()`**. The shadow map is re-rendered only on non-camera wakes (`shadowMap.autoUpdate=false`); pass `cameraOnly=true` only when no object moved. `updateMesh` rebuilds the selection outline only when the geometry changes.
- **Simulation honesty:** catch-up is capped (8 substeps); slow motion is measured (`driveManager.simStats.realtime`) and shown in the sim HUD + Physics panel + F9 overlay.
- **Runtime rules:** render loop sleeps when idle; bonds/joints skip unchanged matrices; no React state per frame (telemetry sampled); narrow Zustand selectors; ObjectList rows memoised + `content-visibility`; autosave is dirty-flag driven (watch list in App).
- **Measure:** F9 overlay; `tools/bench/` (`frames.cjs` real-GPU scenes A–F, `interaction.cjs` production UI, `physics.mjs` Rapier step cost, `startup.cjs`, `runtime.cjs`); `npm run check:bundle`. Findings + numbers: `docs/PERFORMANCE-AUDIT.md`.

### Branding & Analytics
**Constructa** brand: `ConstructaLogo`, loading screen, `DiscordGate` beta card, favicon, custom domain. **Analytics v2** — one event stream for landing → sign-up → workshop (`cx_events` tab via `docs/utm-collector.gs`). **Visitor location**: every event carries the browser's IANA time zone + UI language (`tz`/`lang` columns — no IP lookup, no third-party geo service); the dashboard maps the zone to a city/country (`src/dashboard/geo.js`) and plots it on a dependency-free canvas globe (`globe.js` + inlined Natural Earth outlines in `world-land.js`, regenerated by `tools/build-world-rings.cjs`). A time zone is a REGION, not an address — the UI says so. Landing (`landing-tracker.ts`) creates a visitor id + stores attribution and hands both to the editor (`?cx_vid=…&utm_*`); the editor (`utmTracking.js`) tags every event with vid + email + source. **EmailGate** forces an email for anyone not logged in (skipped on localhost). `utm-dashboard.html` (key-protected) = link generator + per-source funnel + per-email users + timelines; all metrics in `src/dashboard/analyze.js` (tested). See `docs/UTM-SETUP.md`.

---

## Data Models

### Scene Object (sceneStore)
```js
{
  id, name, type,            // box|sphere|…|text|gear|bolt|screw|csg|model|<electronics>|weapon_*
  position:{x,y,z}, rotation:{x,y,z}, scale:{x,y,z},
  color, material,           // standard|metallic|transparent
  visible,
  deform:{bend,bendAxis}?,   // only when bent
  attach:{motorId,position,quaternion,scale}?,   // inside a motor rotor
  modelKey?, geometryJSON?, groupMembers?, isHole?,
  metadata:{createdAt,updatedAt},
}
```

### Combat Actor (combatStore, keyed by rootId)
```js
{ id,name,team, armor,armorMax, core,coreMax, heat,heatMax,
  stability,stabilityMax, staggered, overheated,
  state:'active'|'downed'|'destroyed', effects:[] }
```

### Joint / Physics / UI stores — see the store files (jointStore, physicsStore, uiStore) for shapes.

---

## Key Architecture Decisions

- **State ↔ Managers ↔ Utils** separation; onboarding/overlay is a strictly read-only presentation layer.
- **Undo/Redo** = command-stack (`history/`), one facade (`editorDispatch`), 1000-cap, 5-slice canonical snapshot; save/load stays on the separate `'1.0'` format.
- **CSG gizmo** — `csg.js` recenters geometry at its bbox midpoint and returns `position`.
- **Board-agnostic simulator** — `D<n>`/`IO<n>`→GPIO lets SUBO and the ESP32 reuse the Arduino parser unchanged; the board only changes the prepended constants, the diagnostics rules and the ADC scale (10-bit vs 12-bit).
- **One ESP32 pin table** — the 3D pins, the wiring UI and the compiler checks all read `ESP32_PINS`, so the board and its validation cannot drift apart.
- **Simulated radios are labelled** — Wi-Fi/Bluetooth inside a browser tab are models; the UI says SIMULATED rather than implying a radio link.
- **Robot assembly** — union-find over bonds + attachments → `rootId`; used by Battle + Arena to move parts as one unit; bond propagation skipped during battle/arena.
- **Combat** — one physics body per robot (per-part armor is logical, not separate bodies); the damage funnel is the single path; the arena camera/effects are additive over the combat systems.
- **SUBO GLB** — code-authored in scene units (`tools/models/subo.model.js`, 8.2 × 4.3 cm, flat, headers toward +z); `SUBO_PINS` are fixed positions in that frame (IO1–IO4 on the four front headers, IO5–IO21 along the back edge). The 48 LED lenses are meshes/materials `led_1`…`led_48`, so `setSingleLED` lights one cell.

---

## Controls & Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Q` | **Tinkercad handles** (default): corner squares resize width/depth, smaller mid-edge squares stretch one length (width or depth), the orange top square sets the height, the orange **bottom square** (middle of the base) moves the base with the top fixed (Shift = proportional on any handle; **Shift + drag on the selected part itself** = even resize in any mode, away from its middle = bigger — `handlesManager.beginEqualDrag`), black cone lifts, curved arrows turn (22.5° snap, Shift = free) — `managers/HandlesManager.js` |
| `W`/`E`/`R` | Gizmo Translate / Rotate / Scale (scale blocked for electronics) |
| `Ctrl+Z`/`Ctrl+Y` | Undo / Redo |
| `Ctrl+C`/`V` · `Ctrl+D` | Copy/Paste · Duplicate (smart repeat) |
| `Ctrl+G`/`Ctrl+Shift+G` | Group (CSG, 2+ parts) / Ungroup |
| `Ctrl+L` · `Ctrl+Shift+H` | Lock / unlock · Hide (Show all in the edit bar) |
| `Delete`/`Backspace` | Delete selected / patches |
| `1`–`0` | Add primitive (1 cyl · 2 cone · 3 cube · 4 sphere · 5 tetra · 6 sq-pyr · 7 pent-pyr · 8 octa · 9 dodeca · 0 rect-prism) |
| `G`/`A` · `F` · `Shift+S` | Grid/Axes · Frame selection · Snap rotation to axes |
| `↑↓←→` | Nudge (Shift = Y); drives legged robot during legged sim |
| **Battle** | P1 WASD / P2 arrows (editor shortcuts blocked while active) |
| **Arena** | **WASD** move · **LMB** primary · **RMB** secondary · **F1–F4** camera views |
| `Space`/`Enter` | (legacy Arena fire keys) |
| Mouse (Tinkercad) | Left-drag a part = slide it on the grid (all selected parts move) · **left-drag empty space = orbit** · Shift+left-drag empty space = box-select · Shift+click = add/remove · right-drag / middle-drag = pan · Shift+right-drag = orbit · wheel = zoom · Alt+left-drag = orbit (trackpads). `managers/directManipulation.js` |

---

## Setup, Build & Deploy

```bash
npm install            # add --legacy-peer-deps if peer-dep conflicts appear
npm run dev            # Vite dev → http://localhost:5173/Imaginarium/   (note the base path)
npm run build          # Production build (dist/)
npm test               # Headless physics test-suite (Vitest + real Rapier): rigid bodies, servos, IK, gaits, falls, terrain, power, thermal, save/load, undo
npm run preview        # Serve dist/  (pin a port: npm run preview -- --port 4180)
npm run deploy         # Build + publish to gh-pages
npm run electron       # Electron desktop shell
npm run build:win      # Package a Windows app (electron-builder)
```

- **Don't run `npm run build` while `npm run dev` is live** (build rewrites `dist/` and crashes the Windows dev watcher).
- `netlify.toml`/`vercel.json` set security + **cache headers** (`/assets/*` immutable 1 y — content-hashed; `/models/*` revalidate; HTML no-cache). No service worker. GH Pages base path in `vite.config.js`.
- Requires WebGL 2.0 (else a "3D view unavailable" message), ES2020+; IndexedDB optional (autosave disabled with an error if missing); online battle needs WebRTC. SharedArrayBuffer is NOT required.
- After changing a GLB in `assets-src/models/`, run `npm run optimize:models`. After changing a sound in `assets-src/sounds/`, run `npm run optimize:sounds` (needs `ffmpeg`/`ffprobe` on PATH) **and re-check the playback windows in `ArenaAudio.SAMPLES`** — they are measured off the shipped files, not guessed. After a build, `npm run check:bundle` enforces the startup budget.

---

## MCP Asset Tooling (Blender + fal.ai)

Built-in board/sensor models live in `public/models/*.glb` (e.g. `subo.glb`, `arduino_uno.glb`). To **author or regenerate** those assets, two MCP servers are wired up for the Claude Code CLI via a project-scoped config. This is a dev/authoring workflow only — it is **not** part of the app runtime or the Vite build.

- **Config:** `.mcp.json` in the repo parent (`d:\AtumX\imaginarium\toolsapp (2)\`), alongside `.env` (holds `FAL_KEY`, gitignored). Full walkthrough in `MCP_SETUP.md`.
- **`blender`** — official Blender Lab MCP (stdio). Server: `blender-mcp.exe` (installed via `uv tool install`); needs the **MCP add-on running inside Blender** (Auto-Start, `localhost:9876`). Tools: `execute_blender_code`, `get_objects_summary`, `render_viewport_to_path`, `get_screenshot_of_window_as_image`, `get_python_api_docs`, … → model/inspect/render GLB assets.
- **`fal-ai`** — hosted HTTP MCP (`https://mcp.fal.ai/mcp`), `Authorization: Bearer ${FAL_KEY}`. Tools: `run_model`, `submit_job`, `search_models`, `check_job` → text/image→3D generation.

**Gotchas:** MCP servers register only in the `claude` **CLI** (trust the project-MCP prompt on first launch; verify with `/mcp` or `claude mcp list`) — not inside the IDE extension. Claude Code does **not** auto-load `.env`; `FAL_KEY` must also be in the process env (`setx FAL_KEY "…"`, then reopen the terminal). If `blender` fails to connect, confirm Blender's add-on panel reads "Server is running" (port 9876).

**Calibration reminder:** GLBs authored/exported here can be mixed-unit or off-scale. The loader normalises each model's longest bbox dim to `MODEL_SCALE_TARGET[type]` (`modelLoader.js`) and `electronicsFactory.js` anchors pins to the real substrate — so a newly generated `subo.glb` gets sized/centred automatically, but re-verify pins/matrix alignment after any re-export (see the SUBO troubleshooting entries).

---

## Browser Compatibility

| Browser | Support |
|---------|---------|
| Chrome | Full (recommended) |
| Firefox | Full |
| Safari | Full (macOS 10.11+) |
| Edge | Full |

Requires: WebGL 2.0, ES2020+, IndexedDB (for autosave). SharedArrayBuffer/COOP-COEP not required (rapier3d-compat). Online Battle additionally needs WebRTC (and may rely on TURN relays on restrictive networks).

---

## Deployment

```bash
npm run build
# Deploy dist/ as a static site (npm run deploy publishes to gh-pages)
```

GitHub Pages base path is in `vite.config.js`. `netlify.toml` / `vercel.json` provide host configs; Electron uses a relative base (`build:electron`).

---

## Development Roadmap / Changelog

### Completed
- [x] Core viewport, orbit camera, transform gizmo; all primitives + polyhedra + Text + SVG + GLB/GLTF/STL import
- [x] Properties (transform/color/material/bend/fillet/dimensions); object list; undo/redo; local + IndexedDB storage
- [x] Electronics (Arduino/SUBO, servos, motors, LEDs, wiring); Arduino C++ transpiler simulation; Blockly visual coding
- [x] Boolean CSG (gizmo-correct); geometry bending; **slice**; **fillet/chamfer**; **face extrude**; typed dimension editing
- [x] Physics (Rapier + kinematic fallback), Earth/Moon/Mars/Zero-G, wind; wheeled + legged (auto-gait) robot sim
- [x] Robo-sumo battles — local + online P2P (WebRTC/PeerJS); robot assembly grouping
- [x] Mechanical joints (fixed/hinge/revolute/slider/ball/servo) with limits + motors; surface bonding; gear pairing
- [x] **Robot blueprint / module / AI system** (`src/robot/`, RobotPanel, robotStore)
- [x] Google Drive integration; share links; STL/print export with printability check; Electron desktop shell; extra sensor models
- [x] Command-stack undo/redo (transactions) via `editorDispatch`; per-panel error boundaries
- [x] **Light/Dark theme** — CSS-variable token system, orange accent, persisted (default dark)
- [x] **Interactive guided coach** (27 steps), product tour, help menu, beginner guide, panel hints
- [x] **UI Phase 4 — Studio redesign:** removed the docked left sidebar; added the floating glass **ViewportToolbox**, interactive **View Cube**, in-house **inline-SVG icon set**, shared **glass surface tokens**, and the single right **icon-rail workspace** with grouped sections incl. new **Simulation** + **Settings** sections
- [x] **UI Phase 4.1 — Toolbox simplification:** floating toolbox reduced to transform / surface-extrude-slice / snap+grid+axes / print-bed only; all object/electronics/mechanical creation relocated to dedicated **Library / Electronics / Mechanical** right-panel sections (no duplication); Text + SVG import folded into Library
- [x] **UI overlay-layering fix:** reusable overlay-priority coordinator (`ui/overlay.js` + `ui/zIndex.js` + `OverlayBridge`); the View Cube auto-fades and disables interaction whenever any dropdown/dialog/modal/tutorial overlay is open
- [x] **Co-op Physics-Arena combat (Stages 1–4)** — Rapier one-body-per-robot with real knockback; single **DamageManager** funnel (armor→core, crit, stability/heat); **robot classes** from real mass; **stability/stagger + heat/overheat + status effects** modulating movement; **4 weapons** (autocannon/shotgun/rocket/flame) with pooled projectiles + explosions. See the Combat Framework section. (Stages 5–8: teams/co-op, AI, online netcode, polish — pending.)
- [x] **Constructa branding** — robot-head favicon, logo loading screen (plays `public/loading.mp4` if present), beta-community Discord card
- [x] **Tinkercad-style cyan selection outline** (`EdgesGeometry` on the primary/secondary selection)
- [x] **Expanded UTM visit analytics** (ref/country/device/returning/popup_action/session_duration) → Google-Sheet collector + dashboard; in-app **event funnel** (app_loaded/code_run/sim_started/…); soft email capture; **device split** (mobile → landing page); **custom domain** `constructa.atumx.in`
- [x] **SUBO model from the real board** — black PCB, 6×8 LED matrix (each LED addressable), RESET/BOOT, two push buttons, IO1–IO4 headers; generated from `tools/models/subo.model.js`
- [x] **Pin reveal system (hidden-until-needed):** pin spheres + label sprites are hidden by default (`WireManager.setReveal`) so every GLB board reads as real hardware, not a cloud of helpers. Pins appear only while the **Wiring** panel is open (all boards) or a board is **selected** (that board); individual pins still brighten on hover, and a live wire-drag reveals all pins as targets. `_raycastPins` only targets active pins. Applies uniformly to Arduino / SUBO / sensors
- [x] **SUBO Arduino library** (`src/arduino/libraries/Subo/`) — official SUBO API (`SuboMatrixInit`, `setAllLED`, `playTone`, `drive_motors`, note constants, …) available in the code simulator

- [x] **ESP32 DevKit V1 board** — real GLB + one 30-pin table shared by the 3D pins/wiring/validation, Arduino-ESP32 firmware API (LEDC/DAC/touch/12-bit ADC) on the existing transpiler + sandbox, ESP32 compiler rules, 14 example sketches, **program-defined `@control` simulation controls**, simulated Wi-Fi + Bluetooth with honest labelling, Web Serial seam for already-flashed hardware (untested), `docs/ESP32.md`, 24 unit tests + browser E2E (12/12) + persistence (7/7)

- [x] **Sampled weapon audio** — real recordings for autocannon / shotgun / rocket launch / rocket detonation / flamethrower, each windowed to its weapon's `fireRateHz` (the 8 Hz autocannon is cut to 300 ms of a 1.58 s boom) with per-shot rate jitter; the 14 Hz flamethrower is a **held loop**, not a retrigger. Sources in `assets-src/sounds/` → `npm run optimize:sounds` → `public/sounds/` (450 KB → 157 KB, fetched on arena entry). Synth voices remain as the load-failure fall-back
- [x] **Online battle transport repair** — the hardcoded `openrelay.metered.ca` TURN servers had been retired and DNS-blackholed (192.0.2.1), failing silently on every strict network. ICE is now resolved per connect from the `turn-credentials` **Supabase Edge Function** (short-lived credentials, server-side secret, STUN-only fallback), state streams at **20 Hz instead of per-frame** with dead-reckoned interpolation of the remote robot, and the lobby has a **"can I play someone far away?"** diagnostic + a live relay badge. Needs one provider key to cover strict networks — `docs/ONLINE-PLAY.md`

- [x] **Authoritative online battles** — a Node + Socket.IO server (`server/`) running **one Rapier simulation per room**, reusing the editor's own registries headlessly (`CombatStats`, `DamageManager`, `weaponRegistry`, `buildMaterials`, `fairnessRules`) so a robot weighs the same online as in Practice. Private rooms by 5-char code + invite link, server-measured robot transfer (client-claimed mass/durability/damage **stripped**), 60 Hz physics / 30 Hz input / 20 Hz snapshots, reliable damage events with sequence numbers, 45 s reconnect grace, public matchmaking queue, `/health`, Dockerfile, env-only config. Bundled by `vite.server.config.js` (the shared registries are Vite modules). 12 socket integration tests + a two-browser check. **Not deployed; not verified across real ISPs; per-part detachment stays local-only** — `docs/MULTIPLAYER.md`

- [x] **Twelve supplied battle weapons** — `constructa-weapons-handoff/` integrated: `weaponCatalogue.js` (12 entries over 15 files; powered + model folded into ONE card), the supplied WebP thumbnails, a **Battle Weapons** section inside the existing component library + a Battle lobby entry. **`mergePreset.js` = non-destructive insertion**: fresh ids, every reference remapped (bonds/`attach.motorId`/joints/groupMembers), project id+name+code+robot preserved, duplicate controller skipped with a warning, preset pins reported instead of overwriting the sketch, one-undo + full rollback. All twelve now move and deal contact damage in the arena, no code needed (locally; not online) — `docs/WEAPONS.md`

- [x] **Weapon assemblies: explicit ownership** — every imported part carries `weaponAssembly: <rootId>` so membership is never inferred from the bond graph (which includes the CHASSIS once a weapon is mounted — the bug that let a resize scale the whole robot). `utils/weaponAssembly.js` owns resolve/members/delete; Delete now removes the whole weapon + its bonds, attachments and joints in one undoable transaction, leaving the robot and shared electronics alone. 470 tests

- [x] **Adaptive arena** — every match is sized to its two robots by `src/combat/arenaPlan.js` (`envelopeOf` = body + weapons through their swing; `planArena` = floor, pits, walls, starts, fall depth). The four pits are always wider than the bigger robot corner to corner. Practice and the server share it; online the server's plan is sent in the loadout (protocol 4). Never reintroduce a fixed arena size: read `combatManager.plan` / `match.plan`

- [x] **Structural detachment** — `src/combat/structure.js`: parts are nodes, bonds + wheel-on-motor attachments are links; a part stays on while a chain reaches the root. A failed mount cuts the part loose and takes along everything only it was carrying (one rigid debris body per piece); a part held a second way stays on. A bond between parts that do not touch (e.g. "Add to robot" bolts a weapon to the ROOT even when it stands on a plate) is moved to the parts it really rests on. Detached weapons are switched off and their hulls leave the robot body (`WeaponPhysics.dropAll`); the chassis hull shrinks to what is left (`reshapeChassis`). Same code on the server (`PartModel`)
- [x] **Battle modes** — `src/combat/battleModes.js`: Pit Elimination (pits; only a fall wins; time-up = draw), Knockout Only (solid floor, no pits at all), Ultimate Battle (both). One `verdict()` decides every ending, in the browser and on the server. Lobby "Choose your Battle" cards; online both players must pick the same mode (`c:setMode`, server-checked, a change un-readies everyone; protocol 5). Training = Knockout Only
- [x] **Robot front** — `↻ Turn front` in the lobby / friend room / in-fight Controls; FRONT tag on the lobby preview, the editor arrow flashes on change, an orange arrow marks the nose at the start of a fight
- [x] **Battle balance + weapon durability** — `src/combat/battleBalance.js` is the ONE place for fight pacing (global damage, per-weapon multipliers, ram, max per hit, weapon self-wear, weapon stages Ready/Damaged/Critical/Disabled, match length 180 s); browser and server both read it. Battle weights use `combatMass` (`MassCalculator`): solid parts are weighed at the 5 cm scale the arena was tuned for, electronics/weapons at their real mass. Weapons wear their own moving parts as they hit (`PartModel.wear` / `RobotDamageView.wear`, integrity only) and lose effectiveness by stage. Online: damage events carry `dtype` (NOT `kind` — overwriting `kind` hid every online hit from the clients), snapshots carry `ph` (part integrity) and `w[].h` (weapon health), so both screens and a reconnect show the same damage. Tune with the match harness: `BALANCE=1 npx vitest run tests/balance` (real matches on `server/match.js`)

- [x] **Cinematic battle: impact grades + instant replays** — `src/combat/cinematics.js` (pure, tested) grades every authoritative hit light/normal/heavy/critical/destructive and picks the decisive moment; `managers/arena/CinematicDirector.js` keeps a 10 s rolling buffer of mesh poses (Float32Array ring, ~128 KB, 30 Hz) and plays it back as an isolated visual layer — physics, damage and the clock never run during a replay, and the live poses are restored after. Practice: critical replays pause the match (20 s apart). Online: no mid-match replay (only a title banner); the winning blow or pit fall is replayed for both after the bell — no protocol change, both clients grade the same server events. Time/judges/forfeit/disconnect get no replay. Effects are per weapon family (`CombatEffectsManager._familyFx`), plus pooled impact lights (the old shockwave ring was removed: it read as a white arc beside the hit) — all on a real hit only; weapons never draw a motion trail or sweep overlay (the old `MotionTrails` ribbon read as a white disc and was removed); settings: Instant replays · Fewer effects · Camera shake On/Reduced/Off. Dev: `window.__combat.cinematicStats()` / `previewImpact()` (dev server only)

- [x] **Visible mesh damage** — `src/combat/deform.js` (pure, tested: dent size per material, falloff, press curve, crack thresholds, deterministic crack patterns, bounded subdivision) + `managers/arena/MeshDeformer.js`. Hits push the struck part's real vertices in at the contact point (smooth falloff, animated press, permanent, up to 10 merged dents per part); cracks are projected decals whose shader mask grows them in; plastic cracks early, aluminium dents deep and tears late, iron dents little and fractures late. **Copy-on-write**: the battle copy of a geometry is restored in `clear()` — the CAD project, GLB cache and the other robot are never touched. **Visual only**: colliders, mass and damage are unchanged. Damage is a function of match time, so replays show it forming (`damageAt(t)`); online clients dent the same from the same server events, a reconnect rebuilds approximate wear from part health. Detail follows the graphics profile (`low` = no subdivision). Dev: `window.__combat._effects.deformStats()`

- [x] **Persistent damage: cracks, scratches, dents that stay** — damage is now permanent for the whole fight. Root causes fixed: `RobotDamageView._mark` recycled the oldest scorch at 48/robot (now `markSlot` merges nearby marks and never drops one, 96 cap), the crack cap hid old cracks (`alive=false`), the Low profile skipped 40% of cracks, and thin mipmapped crack lines vanished past a few metres. Cracks: decal culled to triangles facing the hit (`facing()`), a `fwidth` shader that widens lines into a halo at distance, a rim + bevel so they read recessed, a crack that is hit again EXTENDS and darkens (`crackReachAt`/`crackStrengthAt` over steps) instead of spawning a new one; material looks from `deform.js` profiles (plastic cracks early and scuffs pale, metal scrapes bright and cracks only under heavy damage). Scratches: spinners/saws/rams/ricochets/collisions leave directional scrapes along the blow (`MeshDeformer.scratch`). Temporary effects (sparks/flash/shockwave/light) are layered by impact grade in `CombatEffectsManager._severityFx`, and rams got their own family. All marks carry their match time, so replays show them forming. Online: the server damage event carries `lp`/`ld` (hit point + direction in the robot's own frame) so both screens put a mark at the same spot on the robot even though their poses differ by a few frames. `stockOpponent` no longer inherits the player's build material
- [x] **PBR surface damage (no painted marks)** — the black scorch splats and white scratch lines were unlit decals (`HitEffects` MARKS painters + `DecalGeometry` cracks drawn on top of the robot); every decal is gone. Damage is now part of the struck mesh's OWN lit material: `managers/arena/damageShader.js` (`onBeforeCompile` on a per-battle clone of each `MeshStandardMaterial`, one shared program `cx-battle-damage-1`) evaluates up to 16 features per mesh (dent · crack · scratch · pit · soot, packed by `MeshDeformer._upload` into `uDmg`) and changes colour, roughness, metalness and the shading normal (derivative bump). Cracks are narrow tapered branching fractures with a dark core and a lit lip; scratches are grooves along the blow that expose bare metal under paint (aluminium bright, iron dull), plastic gets whitened scuffs; real vertex dents stay in `MeshDeformer`. Mechanical hits never leave soot (only heat/blast). When full, `_consolidate` merges two near features of a kind and never deletes one. Instant replays aim at the struck face (`chooseShot({normal})`). Dev: `__combat.previewDamage({kind:'crack'|'scratch'|'dent'|'pit'|'soot'|'particles', severity, side})`, `__combat.compareDamage(true)` (hide damage for before/after)
- [x] **Robots no longer trip over their own drive; camera keeps the opponent in view; positioned sound** — the chassis slides on its hull, so floor friction acted at the floor under a drive pushing at the centre: a hard start pitched a tall robot onto its nose and a turn rolled it (a 2×2×2 cube was on its side in 0.5 s of W+A). `robotDynamics.wheelRoll` (called from `upright`) cancels that friction torque and adds the real cornering roll (m·v·ω·h), so a tall narrow robot in a fast turn still goes over; it runs only while the robot drives itself, is level (fades out 9°→20°), is not knocked loose, and is not near the other robot (`markNear`, 2.5× the chassis radii — weapon reach), so every push, lift, flip and hit keeps its old physics. The chase camera (`ArenaCameraRig` + `foeFraming`) swings toward the opponent as it leaves the frame, leans the look point toward it and pulls back a little (opponent on screen 48% → 99% while circling). `ArenaAudio` pans and attenuates sounds at their hit point (`spatialPan`, `emitAt` around each hit), and adds countdown beeps, GO, victory/defeat stingers and a scrape on scratching hits
- [x] **Material sticks to the part** — the Design → "Build with" picker now applies to every new SHAPE however it is added (`sceneStore.addObject`: library card, number keys, MCP), not only library cards; parts made from other parts (Combine/group, cut holes, extrude, fillet, round, slice) keep their source's material via `inheritedMaterial()` (`combat/buildMaterials.js`) instead of silently turning plastic; with parts selected, the picker offers "Make the selected part <material>" (one undo). Existing parts never change on their own — mass follows each part's `physics.material`

- [x] **Sprite-sheet battle VFX** — `public/assets/vfx/*.png` (dust cloud 8×8, engine overheat 10×9, car scrape sparks 6×5; the supplied files, unmodified). `combat/vfxRules.js` = EVERY threshold/size/cap (pure), `combat/contactFx.js` = read-only contact sensing shared by browser and server (wall arrivals, floor scrapes with real load + sliding speed, touch point), `arena/SpriteSheets.js` draws, `arena/SheetEffects.js` pools/logs. Dust needs a graded hit (rank ≥ 1), a wall arrival ≥ 7 su/s, or a landing; overheat sits on a motor/battery/board/driver/weapon at ≤ 15% of its own health (chassis only when the whole robot is ≤ 15%); sparks need metal + sliding ≥ 6 su/s + ≥ 15% of the robot's weight on the floor. Online the server sends `sc` (scrapes, in snapshots), `bump` (wall hits) and `cp` (contact point on damage events) — additive, protocol stays 5, but the server must be rebuilt; overheat needs no message (derived from synced part health). Dev preview: `/tools/vfx/preview.html` on the dev server. Add a sheet: drop the PNG in `public/assets/vfx/`, add a `SHEETS` entry, play it through `SheetEffects`

- [x] **Steady shadows, nothing stuck in mid-air** — *Shadows:* the editor's shadow-catcher plane sat 0.002 su under the arena floor and z-fought it whenever the camera moved (overhead view: 2,289 flickering px/frame → 29); `sceneManager.setArenaShadows({half,height})` now hides it for the fight, fixes the sun's box once from the arena's diagonal (`devicePerformance.arenaShadow`: map Low 1024 / Medium 2048 / High 4096 capped by the GPU, texel-sized biases), and keeps shadows on in every profile during a fight. The two impact lights are made before the fight and never hidden (only dimmed), so the light count — and the shader set — never changes mid-fight. Studio White's floor is lit so brightly a shadow on it stayed white: `ArenaEnvironment.groundShadows` multiplies the sun's shadow into the floor's finished colour (reusing the lighting's own lookup) so robots sit on the floor. *Mid-air:* (1) recovery could start in flight and hold a robot still for 0.5 s — `beginRecover` now waits until it has rested 0.1 s; (2) one box round the whole robot held robots up on invisible corners (on their roof, on each other) — `fitChassis`/`chassisPieces`: a mass-only collider + a base shaped like the robot seen from above + one massless box per visible part (≤10), the old box kept only as an `outline` for shots/sight lines (`GROUPS.outline` collides with nothing solid, not even another outline); (3) online, the server freed the world at the bell and froze anything airborne — `Match.aftermath()` runs the world 3 s more and keeps sending snapshots; (4) Practice stepped physics by frame time — `CombatManager._advance` is now a fixed 1/60 tick (2 substeps) with a 0.1 s catch-up cap, hidden-tab time counts as paused, drawing is interpolated (`PhysicsManager.viewOf`). `combat/airborne.js` `FallWatch` (browser + server) flags a robot with no contact that is not falling and only gives it back to gravity (wake, dynamic, gravity scale) — it never moves, uprights or pushes it. Dev: `__combat.airborne()`. Tests: `tests/physics/battle-stability.test.js` (harness `stability-harness.js`, real starter robots in `tests/fixtures/starter-robots.json`), `tests/combat/arena-shadow.test.js`

### Remaining / Future
- [ ] Boolean operations on CSG results (nested booleans)
- [ ] Online Battle matchmaking / lobby server (currently invite-by-code only)
- [ ] Object grouping / hierarchy; texture & normal-map support; advanced lighting (point/spot/HDRI)
- [ ] Full BRep fillet (NURBS kernel) — current fillet is a vertex-chamfer approximation
- [ ] Mobile responsiveness
- [ ] SUBO: buzzer audio, A/B buttons as `digitalRead` inputs

---

## Troubleshooting

**Legged robot sags / legs fold / "stall" in the Physics telemetry** → the servos are too weak for the robot (real behaviour): pick a stronger servo model (Physics → Actuator) or lighten the parts. Also check its mass in Physics → Body.
**Legged robot walks the wrong way** → set Physics → Robot → Forward axis to the way it faces.
**Crawling quadruped tips sideways** → keep COM sway on (Locomotion), lower the cadence; trot is dynamic and needs speed.
**A joint looks locked though its servo is off** → never configure a Rapier motor with stiffness = damping = 0 (that is a rigid velocity lock); `ArticulatedRobot._applyServo` uses a vanishing damper for "off".
**Colliders far bigger than the part** → a non-physical overlay inside the object's hierarchy isn't flagged; add its `userData` flag to `NON_PHYSICAL_FLAGS` in `sceneGraph.js`.
**Wanted the old kinematic legged behaviour** → Physics → Robot → Physics model = `kinematic`.

**View Cube overlaps a menu/popup** → it reads `useAnyOverlay()` and fades out; register new overlays with `useOverlay('id', open)`.
**A tool "disappeared" from the toolbox** → creation moved to right-panel Library/Electronics/Mechanical sections.
**Tutorial arrow points at nothing** → the step's `data-tour` anchor moved; open its section, or fix `coachSteps.js`.
**Undo after a gizmo drag wipes the scene** → fixed: one canonical `recordSnapshot('transform')`.
**Gizmo at wrong spot after Boolean/Fillet/Extrude** → `csg.js` returns `position`; pass it to `addCSGObject`.
**Servo arms fly apart on reimport** → arm must be in `attachments`; `reattachLocal` restores the local transform on load.
**Adding a weapon wiped the project** → something called `openPreset` / dispatched `constructa:load-project`, which REPLACES the project by design. Weapons must go through `mergePresetIntoScene` (`utils/mergePreset.js`).
**Undo does nothing after a library insert** → the stores were mutated inside `transaction()`, which enqueues no command and commits empty. Mutate, then `recordSnapshot(label)` — the bridge every other insert uses.
**An imported weapon is enormous** → it was authored standalone (5–16 su vs a 18.1 su chassis). `WEAPON_IMPORT_SCALE` (0.5) is applied ONCE at insert in `mergePreset`. Never re-apply it on load/duplicate — `assemblyScale: 1` on the root records that normalisation already happened.
**Scaling a weapon resizes only one part** → two causes, both fixed: the 12 static presets ship with ZERO bonds (so each part was its own assembly), and `propagateBond` writes only position+rotation, never a child's scale. Use `scaleAssembly(rootId, s)`, not the raw gizmo, for weapon assemblies.
**A weapon comes apart or drifts when resized** → scale about the assembly ROOT's origin, not the centroid and not the clicked part; `scaleAssembly` is absolute (1 = as imported) so repeated resizes do not accumulate float drift.
**Deleting / resizing a weapon ate the robot** → never resolve weapon membership with `assemblyMembers` (union-find over bonds): once a weapon is mounted, the chassis is IN its assembly. Ownership is the explicit `weaponAssembly: <rootId>` tag — use `weaponMembers`/`weaponRootFor`/`deleteWeaponAssembly` in `utils/weaponAssembly.js`.
**Delete removed one plate of a weapon** → `sceneStore.deleteSelected` removes a single object by design; the Delete key first tries `deleteSelectionAsWeapon`, which removes the whole assembly and records its own history entry (so don't `snapshot()` again after it).
**A weapon-size test passes but proves nothing** → the parts are CSG solids with scale 1; their real size is in `geometryJSON`. Measuring `scale` reports every weapon as 1 su.
**A robot passes through a weapon / a flip does nothing** → weapon parts must be real colliders (`combat/weaponPhysics.js`); never animate a weapon mesh — its drawn angle comes from the joint. See the solids with `?physics=debug`. Browser and `server/match.js` share `weaponPhysics`/`weaponUnit`/`robotDynamics`: rebuild the server (`npm run build:server`) after changing them.
**A heavy robot barely moves in a fight** → fixed: the chassis slides on its hull, and floor friction (μ 0.85) used to out-pull the drive above ~17 kg. `robotDynamics.drive` now carries a friction feed-forward (needs the real `dt`), and `CombatStats.topSpeed` is the speed actually reached — light robots unchanged, heavy ones a slow floor (~4 su/s at 35 kg, 3 at 70 kg+). Keep `DRIVE_FRICTION_STEP` equal to `DRIVE_MU × GRAVITY / 60` (tested).
**Knock-back vanishes instantly** → `_drive` cancels velocity error every frame; set `robot.slipUntil` / `carriedUntil` (ms) so the wheels lose grip first.
**Two of the same weapon break each other's attachments** → fixed by `mergePreset`'s id remap; never insert preset objects with their original ids (the handoff README's stale-attachment bug).
**Online battle (arena) won't connect** → it needs the `server/` backend (`npm run server`). The editor finds it through `VITE_BATTLE_SERVER_URL` (localhost:8787 when developing; unset on a public site = button disabled). Check `/health`, `ALLOWED_ORIGINS`, and that an HTTPS editor has a WSS server. Protocol mismatch = rebuild the server. `docs/MULTIPLAYER.md`.
**Online battle: "rendered fewer hooks than expected" in the Battle panel** → a conditional `return` was added above a hook in `BattleHome`/`ArenaSetup`. Every hook must be declared before any early return.
**Online robot refused with a rules message** → the server applies the SAME `fairnessRules` as the local pre-flight gate; fix the build or change the ruleset. Client-claimed mass is ignored by design.
**Robo-Sumo (P2P) two players on different networks can't connect** → there is no TURN relay. Run SIMULATE → Battle → Robo Sumo → Online → "🌐 Can I play someone far away?": `relay` in the candidate list means anyone can play, `srflx` only means home-broadband pairs only (mobile data / corporate / CGNAT will fail). Set a provider secret on the `turn-credentials` Edge Function — `docs/ONLINE-PLAY.md`. **Never hardcode TURN credentials in the client**: the old `openrelay.metered.ca` entries were retired and DNS-blackholed (192.0.2.1), which failed silently for months.
**Online Battle opponent invisible/upside-down** → stream per-mesh with backpressure + `geometa` orientation.
**Rapier physics not working** → the lazy `rapier` chunk must finish loading (Simulation's Start button waits on `preparePhysics()`).
**A panel crashed** → wrapped in `PanelErrorBoundary`; use Retry.
**SUBO pins miss the headers** → `SUBO_PINS` and `tools/models/subo.model.js` share one frame; change both together, then re-export and run `npm run optimize:models subo`.
**SUBO/Arduino pins not visible** → hidden until needed; open Wiring or select the board (`WireManager.setReveal`).
**White/invisible text after theme change** → 3D-canvas text uses fixed hex, not tokens; inputs force-darkened in `globals.css`.
**`npm run dev` crashes `EBUSY … dist/…glb`** → a preview/build is holding `dist/`; stop it first.
**Arena camera stuck / editor camera wrong after leaving Arena** → `ArenaCameraManager` restores it in `stop()`; the HUD Exit button always restores. OrbitControls is disabled during a match (except F3).
**Arena: LMB/RMB do nothing / robot won't move** → player = robot[0] (first pick); WASD moves, A/D rotate (mouse doesn't); LMB needs a ⚔ weapon part (else no primary), RMB = built-in Melee. Click the viewport if focus was lost.
**A weapon sounds synthetic / like a beep** → its mp3 didn't load, so `ArenaAudio` fell through to the synth voice by design (check the Network tab for `sounds/*.mp3`; a failed event is remembered and never retried). `arenaAudio.hasSample(event)` tells you which path is live.
**The flamethrower machine-guns instead of roaring** → something is calling `arenaAudio.play('fire_flame')` rather than `hold()`. It fires at 14 Hz; only `hold()` keeps one looping voice open and fades it 200 ms after the last call.
**A weapon's sound runs together into mush after a fire-rate change** → the window in `ArenaAudio.SAMPLES` is tuned to the old `fireRateHz`. `tests/combat/weapon-audio.test.js` fails on this deliberately (budget: ≤3 concurrent voices).
**Flame audio keeps roaring after leaving the arena** → `releaseAll()` must run; it is called from `clear()`, the pause toggle and `_finish`.
**Arena feels like a simulator / no hits or sound** → feedback is `CombatEffectsManager` (fed by `DamageManager.onApplied` + `WeaponManager.onFire` + `ExplosionSystem.onDetonate`); audio unlocks on first click; damage numbers are a DOM overlay.
**Battle scratches/cracks vanish after a while** → something is recycling or hiding them: marks are never recycled (`markSlot` merges instead), cracks are never hidden by a cap (a new hit joins/extends the nearest crack), and every profile keeps every crack. Don't reintroduce a ring buffer of decals.
**A battle sprite sheet does not show** → it downloads on first arena entry (~13 MB for all three; effects are skipped until then); check the Network tab for `assets/vfx/*.png`. A replaced PNG must keep its grid, and needs `version` in `SHEETS` bumped (cache).
**Sparks from a spinner that only stands there** → its teeth graze the floor; that is what `VFX.scrape.minLoad` filters. Dust puffs while pushing a wall → `VFX.dust.wall.clearMs`.
**Black splats / white lines on a battle robot** → something re-added a decal or an unlit overlay. Damage must go through `MeshDeformer` features read by `damageShader.js` (lit PBR on the mesh's own material clone); never paint a mark mesh on top. A material that is not `MeshStandardMaterial` gets no surface damage (`canDamage`).
**A robot tips over just from driving / turning** → `wheelRoll` is not running: `drive()` must set `r.driving` before `upright()`, and both the browser (`CombatManager` step) and `server/match.js` must call `markNear` each step. Never make it act while robots are near each other or tilted — the flipper/forks tests (`tests/physics/weapon-physics`, `tests/net/online-weapons`) fail if it does.
**Online: the two screens show a crack in different places** → the client must place it from the event's robot-local `lp`/`ld` (`CombatManager.netHit`), not the world `at`; rebuild the server (`npm run build:server`) after changing `server/match.js`.
**`npm run build` fails with "No matching HTML proxy module" for `ads-dashboard.html`** → Vite on Windows with a working directory spelt `C:` vs `c:` (Git Bash). Build from PowerShell / a `c:\` working directory.
**A GLB renders pure black / no colours** → it uses `KHR_materials_pbrSpecularGlossiness`, which three.js dropped: the loader falls back to the glTF default (white, **metalness 1**), and a fully metallic material with no env map is black. `tools/optimize-models.mjs` now runs glTF-Transform `metalrough` on any source that declares it (esp32 + ir_sensor were affected) — re-run `npm run optimize:models <name>`.

**ESP32 sketch won't Run** → an ESP32 alone is runnable (no wiring needed); if Run is blocked, read the compiler report — an illegal pin (input-only as output, GPIO6–11, DAC on a non-DAC pin) is an ERROR by design.
**A new board is a plain blue box in the Workbench with all pins on one edge** → `WiringWorkbench.shapeOf` fell through to the generic module art; add a `SHAPES.<type>` entry (the ESP32 one splits its pins left/right from `ESP32_PINS`). `tests/esp32/esp32.test.js` checks every wireable type has a shape.

**ESP32 controls don't appear** → they come only from `// @control …` lines in the sketch; press Run again after adding them, and check the panel's red line for declaration errors.
**ESP32 Wi-Fi/Bluetooth "doesn't really connect"** → correct: both are simulated and labelled SIMULATED. A browser cannot reach Bluetooth Classic at all, and no firmware can be compiled or flashed from a tab (`docs/ESP32.md`).
**Every sketch suddenly fails with a syntax error** → `sketchSandbox.js` builds its whole runtime inside ONE template literal: an unescaped backtick or `
` breaks all boards at once. `tests/esp32/sandbox-bootstrap.test.js` parses the generated program to catch this.

**Arena shadows flicker** → something is drawing a surface within millimetres of the arena floor (the editor `shadowCatcher` must stay hidden during a fight — `setArenaShadows`), or the shadow box is being moved per frame (it is set once from the arena size). **Robots look like they float on the white floor** → the floor material lost `groundShadows`.
**A robot hangs in the air / rests on nothing** → check `__combat.airborne()` (dev). A box that is solid where the robot is empty (`r.hulls` must follow the visible parts — `fitChassis` again after a part is lost), a recovery started in flight (`beginRecover` must refuse until `restFor` ≥ 0.1 s), or an outline collider in a solid group (`GROUPS.outline` meets only queries).
**Canvas not rendering** → check WebGL 2.0 and canvas dimensions > 0.
**Part added but invisible for a moment** → its GLB is still loading (deferred creation); it appears when `onModelLoaded` fires.
**`csgLib()` throws "not loaded"** → a new CSG entry point must `await loadCSG()` first.
**Low FPS** → F9 overlay; Settings → Performance → Low, or lower Render scale.

---

**Last Updated:** 2026-09-30 · **Version:** 1.10.0 — **performance pass**: progressive boot + lazy chunks (startup JS 1.5 MB → 0.42 MB, low-end startup 44 s → 2.2 s), on-demand meshopt GLBs (48.8 → 8.2 MB), device profiles + adaptive DPR, Settings → Performance, F9 overlay, render/React/memory fixes, bundle budget

**Previous:** 2026-09-27 · 1.9.0 — adds the **articulated legged-robot physics engine** (servo torque actuators, contacts, IMU/encoders, gait/IK/balance, power/thermal, terrain, Physics panel, headless test-suite)

**Previous:** 2026-07-14 · 1.8.0
Full robotics platform · SUBO board + **SUBO Arduino library** · Constructa branding + video loading screen · Robo-Sumo (local+online) · **Physics-Arena combat** Stages 1–4 + third-person **You-vs-AI PvP layer** (chase camera, easy AI, LMB/RMB weapons, hit VFX/damage numbers/audio, chassis lean) · **Arduino compiler diagnostics** · expanded UTM analytics + event funnel + email capture + mobile device-split · sensor render fix + electronics manual resize + **legged code-walk (`walk`/`turn`/`stopWalking`)** + robust drive grounding (ignores degenerate GLB bboxes) · custom domain `constructa.atumx.in`.
