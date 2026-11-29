// Ready-made Constructa starter projects (full project files in public/presets/,
// fetched on demand). Opening one loads it as the current project through the
// same `constructa:load-project` path a saved project uses. Pictures live in
// public/thumbs/preset_<file>.webp (tools/thumbs/render-preset-thumbs.cjs).
import { v4 as uuidv4 } from 'uuid'

export const PRESETS = [
  { file: '2-wheel-chassis', label: '2-wheel robot car', blurb: 'Two motors and wheels on a base. The easiest robot to drive.' },
  { file: '4-wheel-chassis', label: '4-wheel robot car', blurb: 'Four-wheel drive on a bigger base.' },
  { file: 'mars-rover',      label: 'Mars rover',        blurb: 'Four mecanum wheels, a robot arm with a claw and a camera mast.' },
  { file: 'robot-dog',       label: 'Robot dog',         blurb: 'Twelve-servo walking dog that wags its tail when it sees you.' },
  { file: 'humanoid',        label: 'Humanoid robot',    blurb: 'Monitor-head humanoid: 18 servos and an IMU. It walks swinging its clawed arms, and stops to wave when it sees you.' },
  { file: 'k-1000',          label: 'K-1000 walker',     blurb: 'Four-legged patrol robot with a camera head. Twelve strong servos on a servo driver; it turns away from walls.' },
  { file: 'solarvision-rover', label: 'Solarvision rover', blurb: 'Two-wheel rover with a screen face and two arms that carry a ball and lift it to show you.' },
  { file: 'simple-claw',     label: 'Robot claw',        blurb: 'A servo-driven gripper that opens and closes.' },
  { file: 'single-leg',      label: 'Robot leg',         blurb: 'One jointed leg, the start of a walking robot.' },
  { file: 'robotic-head',    label: 'Robot head',        blurb: 'A head that turns on a servo.' },
  { file: 'propeller',       label: 'Propeller',         blurb: 'A motor spinning a propeller.' },
  { file: 'name-plate',      label: 'Name plate',        blurb: 'A 3D-printable sign with your name.' },
]

export const presetThumb = (file) => `${import.meta.env.BASE_URL}thumbs/preset_${file}.webp?v=7`

/** Fetch a starter project and load it as the current project. */
export async function openPreset({ file, label }) {
  const res = await fetch(`${import.meta.env.BASE_URL}presets/${file}.json`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  // Fresh id so saving never overwrites another copy of the same preset.
  window.dispatchEvent(new CustomEvent('constructa:load-project', {
    detail: { ...data, projectId: uuidv4(), name: label },
  }))
}
