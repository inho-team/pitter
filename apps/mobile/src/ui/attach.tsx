import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { chat, type Chat } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import type { TextPaste } from '@pitter/protocol'
import { addPicked, heldId, textFile, uploadPicked, type Choice, type Picked } from '../state/attach'
import { formatSize, nameOf } from '../state/files'
import { smallerPhoto } from './photo'
import { Text, useColors } from './theme'
import { BADGE, SIZES, concentricRadius } from './tokens'

const clients = new WeakMap<object, Chat>()

/** The file route of a chat. Absent if the registration was removed. */
export function useChat(): Chat | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => {
    if (!c) return undefined
    const client = clients.get(c) ?? chat(fetch, c)
    clients.set(c, client)
    return client
  }, [c])
}

/** The system shows the photo picker, so photo library permission is not requested. undefined if cancelled. */
export async function pickPhotos({ many, original = false }: { many: boolean; original?: boolean }) {
  const modes = ImagePicker.UIImagePickerPreferredAssetRepresentationMode
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: original ? ['images', 'videos'] : ['images'],
    allowsMultipleSelection: many,
    quality: 1,
    // Agents cannot read HEIC, so take JPEG. The original is uploaded to the server.
    preferredAssetRepresentationMode: original ? modes.Current : modes.Compatible,
  })
  if (r.canceled) return undefined
  const choices: { uri: string; name: string; size?: number }[] = []
  for (const a of r.assets) {
    const name = a.fileName ?? nameOf(a.uri)
    if (!original && (a.width === 0 || a.height === 0 || Math.max(a.width, a.height) > 2048)) {
      const uri = await smallerPhoto(a.uri, 2048)
      choices.push({ uri, name: name.replace(/\.[^.]+$/, '') + '.jpg', size: new File(uri).size })
    } else {
      choices.push({ uri: a.uri, name, ...(a.fileSize ? { size: a.fileSize } : {}) })
    }
  }
  return choices
}

export async function pickFiles(many: boolean) {
  const r = await DocumentPicker.getDocumentAsync({ multiple: many, copyToCacheDirectory: true })
  if (r.canceled) return undefined
  return r.assets.map((a) => ({ uri: a.uri, name: a.name, ...(a.size ? { size: a.size } : {}) }))
}

/** Why the upload failed. Nothing was sent. */
export class UploadFailed extends Error {}

export type Attachments = {
  picked: Picked[]
  /** A limit was reached while choosing, or the picker could not open. */
  problem: string
  busy: boolean
  addText(paste: TextPaste): boolean
  addPhotos(): void
  addFiles(): void
  remove(key: string): void
  clear(): void
  /** Hands all chosen files to the computer and returns their ids. Throws UploadFailed if any of them fails. */
  upload(): Promise<string[]>
}

/** Photos and files chosen before sending. They are gone when leaving the screen (unlike unsent text, they are not kept on the phone). With one, a new choice replaces the old. */
export function useAttachments(one = false): Attachments {
  const source = useChat()
  const [picked, setPicked] = useState<Picked[]>([])
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const serial = useRef(0)

  // When the picker closes, add to the current list, which reflects anything removed in the meantime.
  const list = useRef<Picked[]>([])
  const put = (next: Picked[]) => {
    list.current = next
    setPicked(next)
  }
  const add = (more: Choice[]) => {
    const next = addPicked(
      one ? [] : list.current,
      more.map((m) => ({ ...m, key: `a${++serial.current}` })),
    )
    if (next.picked.length) put(next.picked)
    setProblem(next.refused ? t(`attach.refused.${next.refused}`) : '')
    return !next.refused
  }
  const pick = async (open: () => Promise<Choice[] | undefined>) => {
    if (busy) return
    setBusy(true)
    try {
      const more = await open()
      if (more?.length) add(more)
    } catch {
      setProblem(t('attach.pickFailed'))
    } finally {
      setBusy(false)
    }
  }
  return {
    picked,
    problem,
    busy,
    addText: (paste) => add([textFile(paste)]),
    addPhotos: () => void pick(() => pickPhotos({ many: !one })),
    addFiles: () => void pick(() => pickFiles(!one)),
    remove: (key) => {
      put(list.current.filter((p) => p.key !== key))
      setProblem('')
    },
    clear: () => {
      put([])
      setProblem('')
    },
    upload: async () => {
      if (!source) throw new UploadFailed(t('attach.failed', { name: '', detail: '' }).trim())
      const ids: string[] = []
      for (const p of picked) {
        const { uri, headers } = source.hold(p.name)
        const r = await uploadPicked(p, { uri, headers }, (path) => new File(path).upload(uri, { headers })).catch(
          () => undefined,
        )
        const held = r ? heldId(r.status, r.body) : { why: t('attach.unreachable') }
        if ('why' in held) throw new UploadFailed(t('attach.failed', { name: p.name, detail: held.why }).trim())
        ids.push(held.id)
      }
      return ids
    },
  }
}

/** The names of the chosen files and their remove buttons. */
export function PickedList({
  files,
  disabled,
  details,
}: {
  files: Attachments
  disabled: boolean
  details?(file: Picked): ReactNode
}) {
  const colors = useColors()
  if (!files.picked.length && !files.problem) return null
  return (
    <View style={{ gap: 8, paddingHorizontal: SIZES['space.3'], paddingTop: 8 }}>
      <ScrollView horizontal nestedScrollEnabled keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        {files.picked.map((p, index) => {
          const extension = p.paste ? 'TXT' : p.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toUpperCase()
          const photo = !p.paste && /^(JPE?G|PNG|GIF|WEBP|HEIC|HEIF|BMP)$/.test(extension ?? '')
          const tile = {
            width: 58,
            height: 58,
            borderRadius: concentricRadius(SIZES['radius.floating'], SIZES['space.3']),
          }
          const badge = {
            position: 'absolute',
            width: BADGE.size,
            height: BADGE.size,
            borderRadius: BADGE.size / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.badgeFill,
          } as const
          return (
            <View key={p.key} style={{ width: 88, alignItems: 'center', paddingTop: 8 }}>
              <View
                style={{ ...tile, backgroundColor: colors.control, justifyContent: 'center', alignItems: 'center' }}
              >
                <View style={{ ...tile, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
                  {photo && 'uri' in p ? (
                    <Image source={{ uri: p.uri }} style={tile} resizeMode="cover" accessibilityLabel={p.name} />
                  ) : (
                    <Text kind="caption" numberOfLines={1} style={{ fontWeight: '700' }}>
                      {extension ?? 'FILE'}
                    </Text>
                  )}
                </View>
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    ...tile,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.lineSubtle,
                  }}
                />
                {disabled && <ActivityIndicator style={{ position: 'absolute' }} color={colors.strong} />}
                {files.picked.length > 1 && (
                  <View style={{ ...badge, top: -6, left: -6 }}>
                    <Text kind="caption" color="badgeOn" allowFontScaling={false}>
                      {index + 1}
                    </Text>
                  </View>
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('attach.removeNamed', { name: p.name })}
                disabled={disabled}
                onPress={() => files.remove(p.key)}
                hitSlop={{ top: 2, right: 9, left: 19, bottom: 26 }}
                style={{
                  ...badge,
                  right: 9,
                  top: 2,
                  borderColor: colors.raised,
                  borderWidth: BADGE.ring,
                  backgroundColor: colors.strong,
                }}
              >
                <Text kind="caption" color="raised" allowFontScaling={false}>
                  ×
                </Text>
              </Pressable>
              <Text kind="caption" numberOfLines={1}>
                {p.name}
              </Text>
              <Text kind="caption" color="muted">
                {[extension, p.size !== undefined ? formatSize(p.size) : undefined].filter(Boolean).join(' · ')}
              </Text>
            </View>
          )
        })}
      </ScrollView>
      {details &&
        files.picked.map((p) => {
          const extra = details(p)
          return extra && <View key={p.key}>{extra}</View>
        })}
      {!!files.problem && (
        <Text kind="support" color="need" accessibilityRole="alert">
          {files.problem}
        </Text>
      )}
    </View>
  )
}
