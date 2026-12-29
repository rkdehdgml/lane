import { inOpen } from './openfind'
import { errorText } from './types'

onmessage = (m: MessageEvent<Parameters<typeof inOpen>>) => { try { postMessage({ got: inOpen(...m.data) }) } catch (e) { postMessage({ bad: errorText(e) }) } }
