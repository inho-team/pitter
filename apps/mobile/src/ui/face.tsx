import { botIcon } from '@pitter/protocol'
import { View } from 'react-native'
import { SvgXml } from 'react-native-svg'
import type { Status } from '../state/views'
import { Logo, StatusBadge } from './icons'
import { Text, useColors } from './theme'
import { FIXED, SIZES } from './tokens'

const letter = (name: string) => [...name.trim()][0]?.toUpperCase() ?? '?'

/**
 * Face: the Bot's character icon. Without one, the logo for the assistant or the first letter of the name in a rounded
 * square. A status is attached at the bottom right.
 */
export function Face({
  iconId,
  name,
  color,
  size = SIZES['size.avatar'],
  assistant = false,
  status,
  ring,
}: {
  name: string
  color?: string | undefined
  iconId?: number | undefined
  size?: number
  assistant?: boolean
  status?: Status | undefined
  /** Background behind the face. Colors the ring that separates the status from the face. */
  ring?: string
}) {
  const colors = useColors()
  const badge = status && <StatusBadge status={status} ring={ring ?? colors.canvas} size={size >= 50 ? 22 : 18} />
  if (iconId !== undefined)
    return (
      <View style={{ width: size, height: size }}>
        <SvgXml xml={botIcon(iconId)} width={size} height={size} />
        {badge}
      </View>
    )
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.26),
        backgroundColor: assistant ? FIXED.assistant : (color ?? colors.control),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {assistant ? (
        <Logo height={size * 0.56} />
      ) : (
        <Text
          allowFontScaling={false}
          style={{
            color: color ? FIXED.avatarOn : colors.strong,
            fontSize: Math.max(12, Math.round(size * 0.44)),
            lineHeight: size,
            fontWeight: '700',
          }}
        >
          {letter(name)}
        </Text>
      )}
      {badge}
    </View>
  )
}
