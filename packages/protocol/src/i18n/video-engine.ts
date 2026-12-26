import { chart } from './video-engine/chart.js'
import { cinematic } from './video-engine/cinematic.js'
import { map } from './video-engine/map.js'
import { core } from './video-engine/core.js'
import { render } from './video-engine/render.js'

// English text of the video engine and the Korean shown for it on a Korean screen. {0} is an argument; {0*} may itself be engine text.
import type { Row } from './lookup.js'

export const videoEngineKorean: Row[] = [...chart, ...cinematic, ...map, ...core, ...render]
