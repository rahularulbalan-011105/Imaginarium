// Navigation model for the right-hand rail + context panel.
//
// LEVEL 1  parents  — the five rail buttons.
// LEVEL 2  tabs     — the options a parent shows in its context panel.
// A tab owns one or more panel ids (`uiStore.activePanel`); the ids are the same
// ones the app always used, so every existing setActivePanel('wiring'|'joints'|…)
// call, tutorial step and data-tour anchor keeps working.

export const NAV = [
  { id: 'cad', label: 'Design', icon: 'cube', trix: { glyph: 'cube', color: 'purple' }, tabs: [
    // Mechanical parts are a section of the Library. Edit + Joints have no tab:
    // they live in the selection card next to the part (SelectionInspector).
    { id: 'library',    label: 'Library',  panels: ['library', 'mechanical'] },
  ] },
  { id: 'elec', label: 'Electronics', icon: 'cpu', trix: { glyph: 'cpu', color: 'cyan' }, tabs: [
    { id: 'electronics', label: 'Electronics', panels: ['electronics'] },
    { id: 'wiring',      label: 'Wiring', panels: ['workbench', 'wiring'] },
  ] },
  { id: 'code', label: 'Code', icon: 'code', trix: { glyph: 'code', color: 'orange' }, tabs: [
    { id: 'blocks', label: 'Blocks', panels: ['blocks'] },
    { id: 'code',   label: 'C++',    panels: ['code'] },
  ] },
  // Robot battles: against the bot, or a friend online.
  { id: 'battle', label: 'Battle', icon: 'swords', trix: { glyph: 'swords', color: 'red' }, tabs: [
    { id: 'battle', label: 'Battle', panels: ['battle'] },
  ] },
  // Not on the rail: its settings open from the ▾ next to the header's Simulate button.
  { id: 'simulate', label: 'Simulate', icon: 'play', trix: { name: 'run' }, home: 'simhome', hidden: true, tabs: [
    // Controls and Physics are one tab (both panels, stacked).
    { id: 'sim',     label: 'Controls',  panels: ['sim', 'physics'] },
    { id: 'robot',   label: 'Robot',     panels: ['robot'] },
  ] },
  // Not on the rail: opened from the header's Settings button.
  { id: 'settings', label: 'Settings', icon: 'gear', trix: { name: 'settings' }, hidden: true, tabs: [
    { id: 'settings', label: 'Settings', panels: ['settings'] },
  ] },
]

const PANEL_TO = new Map()
for (const p of NAV) {
  if (p.home) PANEL_TO.set(p.home, { parent: p, tab: null })
  for (const t of p.tabs) for (const id of t.panels) PANEL_TO.set(id, { parent: p, tab: t })
}

/** { parent, tab } for a panel id (tab is null for a parent's placeholder home). */
export function locatePanel(panelId) {
  return PANEL_TO.get(panelId) ?? PANEL_TO.get('library')
}

/** The panel a parent opens on first visit. */
export function defaultPanelOf(parent) {
  return parent.home ?? parent.tabs[0].panels[0]
}

/** Panels that take over the centre workspace instead of living in the side panel. */
export const WORKSPACE_PANELS = new Set(['code', 'blocks', 'workbench'])
