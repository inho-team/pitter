/** Whether the text holds Hangul. Fonts have no slanted Hangul, so the browser would fake one for emphasis. */
export const hasHangul = (text: string) => /\p{Script=Hangul}/u.test(text)
