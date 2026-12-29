import type { ProviderTurn } from './local-provider.js'
/** Images (HTML) inside an answer are read from the private folder of the session that wrote it. */
export const VISUAL_GUIDE =
  'When an image such as a chart, table or mockup would help the answer be understood, save an HTML file in the PITTER_CHAT_SCRATCH_DIR folder and, in your final answer, write ::pitter-visual{file="file-name.html" title="Title"} on its own line where it should appear. Use static HTML with inline CSS. For images, use <img src="chart.png"> with a PNG, JPEG, GIF or WebP file in the same folder. If the folder is unavailable or read-only, put the HTML in a fenced code block marked pitter-visual instead.'

export function providerPrompt(turn: ProviderTurn) {
  if (!turn.visualDir) return turn.text
  const guide = turn.text.includes(VISUAL_GUIDE) ? '' : VISUAL_GUIDE + '\n'
  return guide + 'PITTER_CHAT_SCRATCH_DIR for this reply: ' + JSON.stringify(turn.visualDir) + '\n\n' + turn.text
}
