import type { Terminal } from '@xterm/xterm'
import { Console } from '../console'
import type { TermHost } from '../types'
import type { Terminalish } from './host'

/** The terminal of a session: dark in every theme, as agents draw their screens for that. */
export class Pane extends Console implements Terminalish {
  constructor(need: { term: TermHost; open(name: string, line: number): void }) { super(need); this.recolour() }
  override recolour() {
    // `Console` keeps its screen to itself; only its colours are of interest here.
    (this as unknown as { x: Terminal }).x.options.theme = { background: '#0B0D10', foreground: '#D5D9E2', cursor: '#D5D9E2', selectionBackground: '#2A4272', black: '#3A3F4B', red: '#F27A82', green: '#7FD8AE', yellow: '#EBC277', blue: '#8AB6FF', magenta: '#C3A8FF', cyan: '#7CD3E0', white: '#D5D9E2', brightBlack: '#8A91A1', brightYellow: '#F5D795', brightWhite: '#FFFFFF' }
  }
}
