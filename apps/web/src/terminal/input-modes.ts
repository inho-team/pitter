const csi = '\x1b['
const saveCursor = '\x1b7'
const restoreKeyboard = csi + '<99u' + csi + '=0u'
const mouseTracking = [9, 1000, 1002, 1003]
const coordinateFormats = [1006, 1016, 1005, 1015]

export function resetInputModes(conpty: boolean) {
  // Save both cursors: leaving the alternate screen restores the shell's cursor.
  const disable = [1049, ...mouseTracking, ...coordinateFormats, ...(conpty ? [] : [1004]), 2004, 1, 66]
  return [
    csi + '?2026l',
    restoreKeyboard,
    saveCursor,
    ...disable.map((mode) => csi + '?' + mode + 'l'),
    csi + '?25h',
    csi + '0 q',
    restoreKeyboard,
    csi + '>4m',
    csi + '0m',
    csi + '?7h',
    saveCursor,
  ].join('')
}
