import { privateViewTiming } from './client-policy.ts';

// A delayed response has already consumed part of its visibility window.
export class RoundAccess {
  private deadline = 0;
  private timer?: ReturnType<typeof setTimeout>;

  private readonly now: () => number;
  constructor(now: () => number = () => performance.now()) { this.now = now; }

  get valid() { return this.now() < this.deadline; }

  renew(start: number, onExpiry: () => void) {
    this.clear();
    const deadline = start + privateViewTiming.maxAgeMs;
    const remaining = deadline - this.now();
    if (remaining <= 0) {
      onExpiry();
      return false;
    }
    this.deadline = deadline;
    this.timer = setTimeout(() => {
      this.clear();
      onExpiry();
    }, remaining);
    return true;
  }

  clear() {
    clearTimeout(this.timer);
    this.deadline = 0;
  }
}
