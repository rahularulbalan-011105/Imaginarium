import { WORKSPACE_PANELS } from './shell/nav.js'
import { locatePanel } from './shell/nav.js'

// Code and Wiring fill the screen, so there are no 3D tools there. Otherwise the
// 3D view is "away" only while another section's panel is actually open.
export const inWorkspace = (s) => WORKSPACE_PANELS.has(s.activePanel)
export const outsideDesign = (s) => inWorkspace(s) ||
  (s.panelOpen && !['cad', 'settings'].includes(locatePanel(s.activePanel).parent.id))
