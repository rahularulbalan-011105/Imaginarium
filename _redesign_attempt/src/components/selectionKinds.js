import { SHAPE_COLORS } from '../utils/shapeColors.js'

// Which settings a selected object has (shared by ContextBar and SelectionInspector).

// Types that are plain geometry (colour + solid/hole make sense for them).
export const isShapeType = (t) => t in SHAPE_COLORS || t === 'csg' || t === 'text' || t === 'gear' || t === 'model'
// Parts that aren't shapes but are still printed/painted: they keep Colour + Material.
export const COLOURED_PARTS = new Set(['wheel', 'caster'])
// Parts (not shapes) that have settings of their own.
export const PART_SETTINGS = new Set(['caster', 'stepper', 'pca9685', 'gripper', 'motor_bo', 'motor_enc', 'gear'])
