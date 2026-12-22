// Sends one thing at a time and always the latest: a play made while another is being saved waits its turn, and replaces one
// already waiting. What could not be sent is tried again.
export class SaveQueue<T> {
  private waiting: { body: T } | null = null;
  private running: Promise<void> | null = null;

  constructor(private readonly send: (body: T) => Promise<'done' | 'again'>, private readonly pause = (n: number): Promise<void> => new Promise((go) => { setTimeout(go, 500 * 2 ** n); })) {}

  put(body: T): void {
    this.waiting = { body };
    this.running ??= this.run().finally(() => { this.running = null; });
  }
  /** When everything put so far has been sent or given up on. */
  async idle(): Promise<void> { while (this.running) await this.running; }

  private async run(): Promise<void> {
    for (let next = this.waiting; next; next = this.waiting) {
      this.waiting = null;
      for (let tries = 0; tries < 5 && !this.waiting; tries += 1) {
        if (await this.send(next.body).catch(() => 'again' as const) === 'done') break;
        await this.pause(tries);
      }
    }
  }
}
