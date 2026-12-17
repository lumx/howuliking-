import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';

// Android can report new network capabilities repeatedly on the same connection.
// The caller already refreshes at mount, so only wake it after a loss of connectivity.
export function onReconnect(refresh: () => void) {
  let offline: boolean | undefined;
  function observe(state: NetworkState) {
    if (state.isConnected === false || state.isInternetReachable === false) {
      offline = true;
    } else if (state.isConnected === true) {
      const reconnect = offline;
      offline = false;
      if (reconnect) refresh();
    }
  }
  const subscription = addNetworkStateListener(observe);
  // An offline launch may have no initial callback. Never overwrite a newer event.
  void getNetworkStateAsync().then(state => {
    if (offline === undefined) observe(state);
  }).catch(() => {});
  return subscription;
}
