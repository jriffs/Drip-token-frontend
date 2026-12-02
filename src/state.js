/**
 * Tiny observable store. Everything the UI shows is derived from this object
 * (see ui/derive.js), so every app state lives in one place.
 */
export const state = {
  now: Math.floor(Date.now() / 1000), // chain-adjusted unix seconds, ticks every second

  wallet: { name: null, publicKey: null, connecting: false },

  // Faucet config (Config PDA) + token mint metadata
  configStatus: 'loading', // loading | ready | missing | error
  configError: '',
  config: null,
  mint: null, // { decimals, tokenProgram }
  vaultBalance: null, // bigint | null (transfer mode only)

  // Per-wallet data
  user: {
    status: 'idle', // idle | loading | ready | error
    state: null, // UserState PDA data, or null if the wallet never claimed
    ataExists: null,
    balance: null, // bigint token balance
    lamports: null, // SOL balance
    error: '',
  },
  rent: { userState: 0, tokenAccount: 0 },

  // Claim transaction lifecycle
  claim: { phase: 'idle', signature: null, error: null }, // idle | signing | confirming | success | error
  alertDismissed: null, // key of the alert the user closed

  feed: { status: 'loading', items: [] }, // loading | ready | error
};

const listeners = new Set();

export function setState(patch) {
  Object.assign(state, patch);
  listeners.forEach((fn) => fn(state));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
