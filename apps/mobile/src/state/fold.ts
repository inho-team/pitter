import { requireOptionalNativeModule } from 'expo'
import { useEffect, useState } from 'react'
import { Platform } from 'react-native'

export type Hinge = {
  x: number
  y: number
  width: number
  height: number
  vertical: boolean
  halfOpened: boolean
  separating: boolean
}
type Fold = { addListener(event: 'change', listener: (event: { hinge: Hinge | null }) => void): { remove(): void } }

export function useHinge() {
  const [hinge, setHinge] = useState<Hinge | null>(null)
  useEffect(() => {
    if (Platform.OS !== 'android') return
    try {
      const listener = requireOptionalNativeModule<Fold>('PitterFold')?.addListener('change', (event) =>
        setHinge(event.hinge),
      )
      return () => listener?.remove()
    } catch {
      // Older APKs do not have a fold module.
      return
    }
  }, [])
  return hinge
}

export function splitAtHinge(width: number, hinge: Hinge | null) {
  if (!hinge?.vertical || !hinge.separating) return null
  const left = hinge.x - 8
  const right = width - hinge.x - hinge.width - 8
  return left > 0 && right > 0 ? { left, right, gap: hinge.width + 16 } : null
}
