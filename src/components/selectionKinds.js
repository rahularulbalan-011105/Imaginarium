import { SHAPE_COLORS } from '../utils/shapeColors.js'
import { NEW_SHAPE_TYPES } from '../utils/shapes3d.js'

// Which settings a selected object has (shared by ContextBar and SelectionInspector).

// Every plain-geometry type: the basic shapes (they have a fixed colour), the
// newer parametric ones (Scribble, Tube, Wedge, Polygon, Star, Heart, sketch
// shapes…), and the few older primitives with neither. All of them get the
// full set of CAD tools (cut, hole, slice, attach, colour, settings).
const SHAPES = new Set([
  ...Object.keys(SHAPE_COLORS), ...NEW_SHAPE_TYPES,
  'diamond', 'star', 'csg', 'text', 'gear', 'model',
])

// Types that are plain geometry (colour + solid/hole make sense for them).
export const isShapeType = (t) => SHAPES.has(t)
// Parts that aren't shapes but are still printed/painted: they keep Colour + Material.
export const COLOURED_PARTS = new Set(['wheel', 'caster'])
// Parts (not shapes) that have settings of their own.
export const PART_SETTINGS = new Set(['caster', 'stepper', 'pca9685', 'gripper', 'motor_bo', 'motor_enc', 'gear'])
