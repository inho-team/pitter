import * as z from 'zod'
/** One line of text. Control characters are rejected because they become other keys in a terminal. */
export const oneLine = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}*$/u, 'Contains a line break or a control character.')

/** A name that git does not read as an option. */
export const gitName = oneLine(200).refine((s) => !s.startsWith('-') && s.trim() !== '', 'The name is invalid.')
