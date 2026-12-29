import { App } from './app'
import { tell } from './layers'
import { errorText } from './types'

// Nothing may fail unseen. (The ResizeObserver message is only the browser postponing a measurement.)
window.addEventListener('error', e => { if (!e.message.startsWith('ResizeObserver')) tell(`오류: ${e.message}`) })
window.addEventListener('unhandledrejection', e => tell(`오류: ${errorText(e.reason)}`))

const { host } = '__TAURI_INTERNALS__' in window ? await import('./tauri') : await import('./mock')
await new App(host, document.getElementById('app')!).begin()
