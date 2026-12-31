// Turn a saved Blockly workspace into Arduino C++ without showing it.
import * as Blockly from 'blockly'
import { defineArduinoBlocks } from './arduinoBlocks.js'
import { arduinoGenerator } from './arduinoGenerator.js'
import { loadParts, partsLoaded } from '../parts/registry.js'

export async function codeFromBlocks(json) {
  if (!partsLoaded()) await loadParts().catch(() => {})     // catalogue parts bring their own blocks
  defineArduinoBlocks()
  const ws = new Blockly.Workspace()
  try {
    Blockly.serialization.workspaces.load(json, ws)
    return arduinoGenerator.workspaceToCode(ws)
  } finally { ws.dispose() }
}
