import { describe, it, expect } from 'vitest'
import { robotName, plainName } from '../../src/combat/robotName.js'

describe('what a robot is called in battle', () => {
  it('a lone robot goes by its project name', () => {
    expect(robotName({ rootName: 'Chassis floor', projectName: 'Wedge Bot', robotCount: 1 })).toBe('Wedge Bot')
  })
  it('an untitled project falls back to the part name', () => {
    expect(robotName({ rootName: 'Chassis floor', projectName: 'Untitled Project', robotCount: 1 })).toBe('Chassis floor')
  })
  it('with several robots each keeps its own name', () => {
    expect(robotName({ rootName: 'Rammer_2', projectName: 'Wedge Bot', robotCount: 2 })).toBe('Rammer')
  })
  it('merged-shape names are never shown', () => {
    expect(plainName('Subtract_Box_1_Box_2')).toBe('My robot')
  })
})
