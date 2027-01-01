import * as z from 'zod'
import type { InputMode } from './personas.js'

const words = z.string().trim().min(1).max(600)
const NAMED_KEYS =
  'Tab|Enter|Escape|Space|Backspace|Delete|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1[0-2])'
const key = z
  .string()
  .regex(new RegExp(`^(?:(?:Control|Shift|Alt|Meta)\\+)*(?:${NAMED_KEYS}|[A-Za-z0-9\`=[\\]\\\\;',./-])$`), {
    error: 'Write a key such as Tab, Enter, Shift+Tab or Control+K',
  })
const expect = words
const ref = z.int().positive()
const times = z.int().min(1).max(10).default(1)
const text = z.string().min(1).max(500)
const clear = z.boolean().default(false)

const click = z.object({ do: z.literal('click'), ref, expect }).strict()
const typeInto = z.object({ do: z.literal('type'), ref, text, clear, expect }).strict()
const typeHere = z.object({ do: z.literal('type'), text, clear, expect }).strict()
const press = z.object({ do: z.literal('press'), key, times, expect }).strict()
const softKey = press.extend({ key: z.enum(['Enter', 'Backspace']) })
const scroll = z.object({ do: z.literal('scroll'), direction: z.enum(['up', 'down']), expect }).strict()
const wait = z.object({ do: z.literal('wait'), expect }).strict()

export type HandAction =
  | z.infer<typeof click>
  | z.infer<typeof typeInto>
  | z.infer<typeof typeHere>
  | z.infer<typeof press>
  | z.infer<typeof scroll>
  | z.infer<typeof wait>

type Hand = { schema: z.ZodType<HandAction>; example: string; means: string }
const hand = (schema: z.ZodType<HandAction>, example: string, means: string): Hand => ({ schema, example, means })

const EXPECT = '"expect":"…"}'
const typing = (target: string, where: string) =>
  hand(
    target ? typeInto : typeHere,
    `{"do":"type",${target}"text":"…","clear":false,${EXPECT}`,
    `Type into ${where}. Set clear to true to empty it first.`,
  )
const scrolling = hand(
  scroll,
  `{"do":"scroll","direction":"down",${EXPECT}`,
  'Scroll the middle of the screen up or down.',
)
const waiting = hand(wait, `{"do":"wait",${EXPECT}`, 'Do nothing for a few seconds.')

/** Every action a persona has. An action that is missing here can be neither offered nor accepted. */
export const HANDS: Record<InputMode, readonly Hand[]> = {
  mouse: [
    hand(click, `{"do":"click","ref":3,${EXPECT}`, 'Click the item with that number.'),
    typing('"ref":3,', 'the field with that number'),
    hand(press, `{"do":"press","key":"Escape","times":1,${EXPECT}`, 'Press a key or shortcut, up to 10 times.'),
    scrolling,
    waiting,
  ],
  touch: [
    hand(click, `{"do":"click","ref":3,${EXPECT}`, 'Tap the item with that number.'),
    typing('"ref":3,', 'the field with that number'),
    hand(softKey, `{"do":"press","key":"Enter","times":1,${EXPECT}`, 'Press Enter or Backspace on the phone keyboard.'),
    scrolling,
    waiting,
  ],
  keyboard: [
    hand(
      press,
      `{"do":"press","key":"Tab","times":1,${EXPECT}`,
      'Press a key or shortcut, up to 10 times. Tab moves the focus forward, Shift+Tab back, Enter or Space activates.',
    ),
    typing('', 'the focused field'),
    waiting,
  ],
}

const Reflection = z
  .object({
    saw: words,
    asExpected: z.boolean(),
    frustration: z.int().min(0).max(3),
    comment: z.string().trim().max(1500),
  })
  .strict()
export type Reflection = z.infer<typeof Reflection>

const summary = z.string().trim().min(1).max(3000)
const Ending = z.discriminatedUnion('do', [
  z.object({ do: z.literal('finish'), summary }).strict(),
  z.object({ do: z.literal('giveUp'), summary }).strict(),
])

export type NextReply = { last: Reflection; next: HandAction | z.infer<typeof Ending> }
export const nextReply = (input: InputMode): z.ZodType<NextReply> =>
  z.object({ last: Reflection, next: z.union([Ending, ...HANDS[input].map(({ schema }) => schema)]) }).strict()

export const SummaryReply = z.object({ summary }).strict()
