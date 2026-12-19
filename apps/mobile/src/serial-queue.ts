// Each store owns its queue. A failed operation rejects its caller but leaves the next operation runnable.
export class SerialQueue {
  private readonly tails = new Map<string, Promise<void>>();

  run<T>(operation: () => Promise<T>, account = '') {
    const result = (this.tails.get(account) ?? Promise.resolve()).then(operation);
    const settled = result.then(() => {}, () => {});
    this.tails.set(account, settled);
    void settled.then(() => {
      if (this.tails.get(account) === settled) this.tails.delete(account);
    });
    return result;
  }
}
