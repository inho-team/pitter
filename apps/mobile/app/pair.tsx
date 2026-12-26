import { useLocalSearchParams } from 'expo-router'
import { isPairCode } from '../src/connection/pair-link'
import Connect from './connect'

export default function Pair() {
  const { code } = useLocalSearchParams()
  const initialCode = isPairCode(code) ? code : ''
  return <Connect key={initialCode} initialCode={initialCode} />
}
