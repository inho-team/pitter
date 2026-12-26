import { describe, expect, it } from 'vitest'
import {
  type AgentCommand,
  commandTrigger,
  matchingCommands,
  commandToken,
  completeCommand,
  mentionTrigger,
  completeCall,
} from '../src/index.js'

const skill: AgentCommand = { kind: 'skill', name: 'café' }
const command: AgentCommand = { kind: 'command', name: 'café' }
describe('composer-trigger.ts', () => {
  it('offers commands only at the beginning and skills after whitespace', () => {
    expect(commandTrigger('/test', 5, false)).toEqual({ start: 0, caret: 5, query: 'test', skillsOnly: false })
    expect(commandTrigger('a /', 3, false)).toEqual({ start: 2, caret: 3, query: '', skillsOnly: true })
    expect(commandTrigger('a\n$한', 4, true)).toEqual({ start: 2, caret: 4, query: '한', skillsOnly: true })
    expect(commandTrigger('$abc', 4, false)).toBeUndefined()
  })
  it.each(['$HOME', '$PATH:x', '$1', '$/', 'a/b', '/abc/def', '@agent', '/x '])('ignores %s', (text) => {
    expect(commandTrigger(text, text.length, true)).toBeUndefined()
  })
  it('folds NFC and case and excludes remote skills from inline suggestions', () => {
    const remote = { ...skill, mcp: true as const }
    const items = [skill, remote, command]
    const text = '/CAFE\u0301'
    const trigger = commandTrigger(text, text.length, true)!
    expect(matchingCommands(items, trigger)).toEqual([command, skill, remote])
    expect(matchingCommands(items, { ...trigger, skillsOnly: true })).toEqual([skill])
  })
  it('ranks exact, prefix, substring, and description matches in that order', () => {
    const commands = [
      { ...command, name: 'help', description: 'run commands' },
      { ...command, name: 'rerun' },
      { ...command, name: 'runner' },
      { ...command, name: 'Run' },
      skill,
    ]
    expect(matchingCommands(commands, commandTrigger('/run', 4, false)!).map((x) => x.name)).toEqual([
      'Run',
      'runner',
      'rerun',
      'help',
    ])
  })
  it('only consumes the suffix if it belongs to the completed name', () => {
    expect(commandToken(skill, true)).toBe('$café')
    expect(commandToken(command, true)).toBe('/café')
    expect(commandToken(skill, false)).toBe('/café')
    const trigger = commandTrigger('/café now', 3, true)!
    expect(completeCommand('/café now', trigger, skill, true)).toEqual({ text: '$café now', caret: 6 })
    expect(completeCommand('/caXYZ', trigger, skill, false)).toEqual({ text: '/café XYZ', caret: 6 })
  })
  it('accepts mentions after Korean text but not inside email addresses', () => {
    expect(mentionTrigger('a@b', 3)).toBeUndefined()
    const trigger = mentionTrigger('안녕@a now', 4)!
    expect(trigger).toEqual({ start: 2, caret: 4, query: 'a' })
    expect(completeCall('안녕@a now', trigger, 'Agent A')).toEqual({ text: '안녕 @Agent A now', caret: 12 })
    expect(completeCall('@a', mentionTrigger('@a', 2)!, 'Bot')).toEqual({ text: '@Bot ', caret: 5 })
  })
})
