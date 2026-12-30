import { z } from 'zod'
import type { AgentAnswer, AgentQuestion } from '@pitter/protocol'
import type { ProviderTurn } from './local-provider.js'

const name = z.string().trim().min(1).max(1024)
const option = z.object({ label: name, description: z.string().max(4096).optional() })
const options = z
  .array(option)
  .min(1)
  .max(64)
  .refine((a) => new Set(a.map((o) => o.label)).size === a.length)
const prompt = z.object({ header: name.optional(), question: z.string().trim().min(1).max(8192) })
const codex = z.object({
  questions: z
    .array(
      prompt.extend({
        id: name,
        options: options.nullish(),
        isOther: z.boolean().optional(),
        isSecret: z.literal(false).optional(),
      }),
    )
    .min(1)
    .max(4),
})
const claude = z.object({
  questions: z
    .array(prompt.extend({ options, multiSelect: z.boolean() }))
    .min(1)
    .max(4),
})
const choices = (list: z.infer<typeof options>) => list.map((o, i) => ({ ...o, id: String(i) }))
const free = { multiline: true, allowEmpty: false }

export function validAnswers(questions: AgentQuestion[], answers: AgentAnswer[]) {
  if (questions.length !== answers.length || new Set(answers.map((a) => a.questionId)).size !== answers.length)
    return false
  return (
    questions.every((q) => {
      const a = answers.find((a) => a.questionId === q.id)
      if (!a || new Set(a.optionIds).size !== a.optionIds.length) return false
      if (!a.optionIds.every((id) => q.options.some((o) => o.id === id))) return false
      if (
        a.other !== undefined &&
        (!q.free || (!q.free.allowEmpty && !a.other.trim()) || (!q.free.multiline && /[\r\n]/.test(a.other)))
      )
        return false
      const count = a.optionIds.length + Number(a.other !== undefined)
      return (q.multi || count <= 1) && (q.skippable || count > 0)
    }) && answers.some((a) => a.optionIds.length || a.other !== undefined)
  )
}

async function ask(turn: ProviderTurn, id: string, questions: AgentQuestion[]) {
  if (!turn.question || new Set(questions.map((q) => q.id)).size !== questions.length)
    throw new Error('Invalid question.')
  const answers = await turn.question(id, questions)
  turn.signal.throwIfAborted()
  return questions.map((q) => {
    const a = answers.find((a) => a.questionId === q.id)!
    return [
      ...a.optionIds.map((id) => q.options.find((o) => o.id === id)!.label),
      ...(a.other !== undefined ? [a.other] : []),
    ]
  })
}

export async function codexInput(turn: ProviderTurn, id: string, input: unknown) {
  const questions = codex.parse(input).questions.map((q) => ({
    id: q.id,
    text: q.question,
    header: q.header,
    multi: false,
    skippable: false,
    options: choices(q.options ?? []),
    free: !q.options || q.isOther ? free : undefined,
  }))
  const values = await ask(turn, id, questions)
  return { answers: Object.fromEntries(questions.map((q, i) => [q.id, { answers: values[i] }])) }
}

export async function claudeInput(turn: ProviderTurn, id: string, input: Record<string, unknown>) {
  const questions = claude.parse(input).questions.map((q, i) => ({
    id: String(i),
    text: q.question,
    header: q.header,
    multi: q.multiSelect,
    skippable: false,
    options: choices(q.options),
    free,
  }))
  if (new Set(questions.map((q) => q.text)).size !== questions.length) throw new Error('Invalid question.')
  const values = await ask(turn, id, questions)
  return { ...input, answers: Object.fromEntries(questions.map((q, i) => [q.text, values[i]!.join(', ')])) }
}
