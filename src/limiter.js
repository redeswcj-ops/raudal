import { setTimeout as sleep } from 'node:timers/promises';

/** Limitador de caudal compartido por todas las conexiones (bytes/s; 0 = sin límite). */
export class Limiter {
  rate = 0;
  #next = 0;
  constructor(rate = 0) { this.set(rate); }
  set(rate) { this.rate = Math.max(0, Number(rate) || 0); this.#next = 0; }
  async take(n, signal) {
    if (!this.rate) return;
    const now = performance.now();
    this.#next = Math.max(now, this.#next) + (n / this.rate) * 1000;
    const wait = this.#next - now;
    if (wait > 5) await sleep(wait, undefined, { signal });
  }
}
