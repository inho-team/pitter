import type { DesignSize } from '@pitter/protocol'

/** How the persona operates the screen. It decides which actions exist at all. */
export type InputMode = 'mouse' | 'touch' | 'keyboard'
export type NetworkLimit = { latencyMs: number; downKbps: number; upKbps: number }

export type Persona = {
  id: string
  /** The only words the model gets about this person. The limits below are applied by the harness and not mentioned. */
  character: string
  input: InputMode
  /** Size of the window. The page gets this divided by `zoom`, as in a browser. */
  window: DesignSize
  /** Browser zoom. It enlarges all text, also text sized in pixels. */
  zoom: number
  theme: 'dark' | 'light'
  lang: 'ko' | 'en'
  /** Share of typed characters that go wrong. */
  typoRate: number
  network?: NetworkLimit
  /** Runs the accessibility and layout checks on the last screen of each goal. */
  measure: boolean
  limits: {
    steps: number
    /** Gives up once the frustration of all steps, 0 to 3 each, adds up to this. */
    patience: number
    minutes: number
  }
}

const DESKTOP: DesignSize = { width: 1440, height: 900 }
const PHONE: DesignSize = { width: 390, height: 844 }
/** The slow 3G preset of Chrome and Lighthouse. */
const SLOW_3G: NetworkLimit = { latencyMs: 400, downKbps: 400, upKbps: 400 }

export const PERSONAS: readonly Persona[] = [
  {
    id: 'newbie_ko',
    character:
      'You run a small shop in Korea and use a computer for mail and video calls. You are not a developer, and technical words mean nothing to you. You do not read long explanations. You press whatever looks like the obvious button. You lose patience quickly.',
    input: 'mouse',
    window: DESKTOP,
    zoom: 1,
    theme: 'light',
    lang: 'ko',
    typoRate: 0.02,
    measure: false,
    limits: { steps: 15, patience: 6, minutes: 10 },
  },
  {
    id: 'power_dev',
    character:
      'You are a Korean backend developer who works in terminals all day. You use the keyboard first: Tab, Enter, Escape and shortcuts. You take the mouse only when the keyboard gets you nowhere. You connect to servers often, switch between many tabs quickly, and notice every delay, wrong state and lost input.',
    input: 'mouse',
    window: DESKTOP,
    zoom: 1,
    theme: 'dark',
    lang: 'ko',
    typoRate: 0,
    measure: false,
    limits: { steps: 15, patience: 10, minutes: 10 },
  },
  {
    id: 'mobile_3g',
    character:
      'You are a Korean office worker holding a phone in one hand on a crowded subway. You look at the screen for a few seconds at a time. You know everyday apps such as messengers well, but this app is new to you.',
    input: 'touch',
    window: PHONE,
    zoom: 1,
    theme: 'light',
    lang: 'ko',
    typoRate: 0.08,
    network: SLOW_3G,
    measure: false,
    limits: { steps: 15, patience: 8, minutes: 10 },
  },
  {
    id: 'a11y_large',
    character:
      'You are a Korean office worker with low vision and a hand injury. You cannot use a mouse. You find your place on the screen by the mark around the focused item, and you need text that is large and clear.',
    input: 'keyboard',
    window: DESKTOP,
    zoom: 1.5,
    theme: 'dark',
    lang: 'ko',
    typoRate: 0,
    measure: true,
    limits: { steps: 15, patience: 10, minutes: 10 },
  },
]

/** The size the page is laid out in. */
export const pageSize = ({ window, zoom }: Pick<Persona, 'window' | 'zoom'>): DesignSize => ({
  width: Math.round(window.width / zoom),
  height: Math.round(window.height / zoom),
})
