export const OLD = Symbol('old')

/** Runs questions that may overtake each other; only the newest one gets its answer (or its error). */
export class Latest {
  private turn = 0
  async run<T>(ask: () => Promise<T>): Promise<T | typeof OLD> {
    const mine = ++this.turn
    try {
      const answer = await ask()
      return mine === this.turn ? answer : OLD
    } catch (e) {
      if (mine === this.turn) throw e
      return OLD
    }
  }
  cancel() { this.turn++ }
}

/** Waits for quiet, and never runs twice at the same time: a call during a run is done once afterwards. */
export class Calm {
  private timer: ReturnType<typeof setTimeout> | undefined
  private running = false
  private again = false
  constructor(private wait: number, private job: () => Promise<void> | void) {}
  poke(wait = this.wait) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.go(), wait) }
  stop() { clearTimeout(this.timer); this.again = false }
  private async go() {
    if (this.running) { this.again = true; return }
    this.running = true
    try { await this.job() } finally {
      this.running = false
      if (this.again) { this.again = false; this.poke(0) }
    }
  }
}
