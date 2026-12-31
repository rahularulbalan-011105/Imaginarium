// What to call a robot in battle. Its root part's name ("Chassis floor",
// "Subtract_3") is rarely what the player calls it; when the workspace holds
// just one robot the project's own name ("Wedge Bot") is the robot's name.
const GENERIC = /^(untitled( project)?|my project|new project)$/i
const PART = /^(Subtract|Union|Intersect|CSG|Group|Box|Cylinder)(_|$)/i

export function plainName(name) {
  const n = (name || '').replace(/_\d+$/, '')
  return !n || n.length > 24 || PART.test(n) ? 'My robot' : n.replace(/_/g, ' ')
}

/** @param robotCount how many robots the workspace holds */
export function robotName({ rootName, projectName, robotCount = 1 }) {
  const p = (projectName || '').trim()
  if (robotCount === 1 && p && !GENERIC.test(p) && p.length <= 24) return p
  return plainName(rootName)
}
