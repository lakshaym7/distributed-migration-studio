/**
 * Ensures at most one call to `fn` is in flight at a time: a call made
 * while one is already running receives the *same* in-flight promise
 * instead of starting a second one. Used to stop repeated diagnostic-button
 * clicks from launching many simultaneous local generations — this is a
 * local-development guard, not a production rate limiter.
 */
export class SingleFlightGuard<T> {
  private inFlight: Promise<T> | undefined;

  get isRunning(): boolean {
    return this.inFlight !== undefined;
  }

  async run(fn: () => Promise<T>): Promise<T> {
    if (this.inFlight) {
      return this.inFlight;
    }

    const promise = fn().finally(() => {
      this.inFlight = undefined;
    });
    this.inFlight = promise;
    return promise;
  }
}
