export interface KeyLike { type: string; key: string; code: string; repeat: boolean; timeStamp: number; ctrlKey: boolean; altKey: boolean; metaKey: boolean }

const LIMIT = 300

/**
 * Two short taps of Shift alone, as in IntelliJ. It answers when the second tap is let go, so a capital typed
 * after it does not count; any other key, a click or a long press starts over. A Korean input method reports
 * the key as "Process", so the place on the keyboard (`code`) decides.
 */
export class DoubleShift {
  private state: 'idle' | 'down1' | 'up1' | 'down2' = 'idle'
  private since = 0
  private code = ''
  reset() { this.state = 'idle' }
  feed(e: KeyLike): boolean {
    const shift = e.code === 'ShiftLeft' || e.code === 'ShiftRight' || (e.code === '' && e.key === 'Shift')
    if (!shift || e.ctrlKey || e.altKey || e.metaKey) { this.reset(); return false }
    const inTime = e.timeStamp - this.since <= LIMIT
    if (e.type === 'keydown') {
      if (e.repeat) { this.reset(); return false }
      if (this.state === 'down1' || this.state === 'down2') { this.reset(); return false } // both Shift keys at once
      this.state = this.state === 'up1' && inTime && this.code === e.code ? 'down2' : 'down1'
      this.code = e.code
      this.since = e.timeStamp
      return false
    }
    if (this.state === 'down2' && inTime) { this.reset(); return true }
    this.state = this.state === 'down1' && inTime ? 'up1' : 'idle'
    this.since = e.timeStamp
    return false
  }
}
