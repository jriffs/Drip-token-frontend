import { WalletReadyState } from '@solana/wallet-adapter-base';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom';
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare';
import { CoinbaseWalletAdapter } from '@solana/wallet-adapter-coinbase';

const STORAGE_KEY = 'drip:wallet';

export const adapters = [
  new PhantomWalletAdapter(),
  new SolflareWalletAdapter(),
  new CoinbaseWalletAdapter(),
];

let current = null;
export const getAdapter = () => current;

export const isInstalled = (a) =>
  a.readyState === WalletReadyState.Installed || a.readyState === WalletReadyState.Loadable;

/** Subscribe to adapter events. Handlers are called only for the active wallet. */
export function initWallets({ onConnect, onDisconnect, onError }) {
  adapters.forEach((a) => {
    a.on('connect', (pk) => current === a && onConnect(a, pk));
    a.on('disconnect', () => current === a && onDisconnect(a));
    a.on('error', (err) => current === a && onError(err));
  });
}

export async function connectWallet(adapter) {
  current = adapter;
  try {
    await adapter.connect();
  } catch (e) {
    current = null;
    throw e;
  }
  localStorage.setItem(STORAGE_KEY, adapter.name);
  return adapter.publicKey;
}

export async function disconnectWallet() {
  const a = current;
  current = null;
  localStorage.removeItem(STORAGE_KEY);
  if (a) await a.disconnect().catch(() => {});
}

/** Silently reconnect the last used wallet if it is installed and already trusted. */
export async function autoConnect() {
  const name = localStorage.getItem(STORAGE_KEY);
  const adapter = adapters.find((a) => a.name === name);
  if (!adapter || !isInstalled(adapter)) return null;
  current = adapter;
  try {
    if (typeof adapter.autoConnect_DO_NOT_USE_OR_YOU_WILL_BE_FIRED === 'function') {
      await adapter.autoConnect_DO_NOT_USE_OR_YOU_WILL_BE_FIRED();
    } else {
      await adapter.connect();
    }
    return adapter.publicKey;
  } catch {
    current = null;
    return null;
  }
}
