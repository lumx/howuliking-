type StoredValue = {
  read: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
};

const markerVersion = '1';

export function createSessionStorage(credential: StoredValue & { clear: () => Promise<void> }, marker?: StoredValue) {
  let pending = Promise.resolve();

  async function prepare() {
    if (!marker || await marker.read() === markerVersion) return;
    // iOS can keep a Keychain item after removing the app's data.
    await credential.clear();
    await marker.write(markerVersion);
  }

  return {
    // Run reads, writes and clears in this queue so marker creation and session changes are ordered.
    change<T>(operation: () => Promise<T>): Promise<T> {
      const result = pending.then(operation);
      pending = result.then(() => {}, () => {});
      return result;
    },
    async read() {
      await prepare();
      return credential.read();
    },
    async write(token: string) {
      await prepare();
      await credential.write(token);
    },
    clear: () => credential.clear(),
  };
}
