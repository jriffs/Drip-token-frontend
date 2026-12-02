import idl from '../idl/drip_token.json';

/** code -> { name, msg } straight from the IDL, so this never drifts from the program. */
const PROGRAM_ERRORS = new Map(idl.errors.map((e) => [e.code, e]));

const FRIENDLY = {
  FaucetPaused: ['Faucet paused', 'Claims are temporarily disabled by the admin. Please check back soon.', true],
  CooldownNotElapsed: ['Cooldown still running', 'Wait for your cooldown to finish, then try again.', true],
  DailyLimitExceeded: ['Daily limit reached', 'You have claimed the maximum for the current 24-hour window.', true],
  InsufficientVaultBalance: ['Faucet is empty', 'The vault has run out of tokens. Ask the admin to refill it.', true],
  ArithmeticOverflow: ['Calculation error', 'The program hit an arithmetic overflow. Please report this to the team.', false],
  InvalidMode: ['Faucet misconfigured', 'The faucet mode is invalid. Please contact the admin.', false],
  InvalidMint: ['Faucet misconfigured', 'The token mint does not match the faucet config.', false],
  InvalidVault: ['Faucet misconfigured', 'The faucet vault is not set up correctly.', false],
  Unauthorized: ['Not authorized', 'This action is restricted to the faucet admin.', false],
  AlreadyInitialized: ['Already initialized', 'The faucet config already exists.', false],
  CannotCloseWithClaimedToday: ['Cannot close account', 'You still have claims counted today.', false],
  CannotCloseDuringCooldown: ['Cannot close account', 'Your cooldown is still running.', false],
};

export class SimulationError extends Error {
  constructor(err, logs) {
    super('Transaction simulation failed');
    this.name = 'SimulationError';
    this.txError = err;
    this.logs = logs || [];
  }
}

export class ConfirmationError extends Error {
  constructor(message, signature, txError) {
    super(message);
    this.name = 'ConfirmationError';
    this.signature = signature;
    this.txError = txError;
  }
}

const fromProgramCode = (code) => {
  const known = PROGRAM_ERRORS.get(code);
  if (!known) return null;
  const [title, message, refresh] = FRIENDLY[known.name] || ['Claim failed', known.msg, false];
  return { kind: 'program', code, name: known.name, title, message, refresh };
};

const customCodeFromTxError = (txError) => {
  const ix = txError?.InstructionError;
  return Array.isArray(ix) && typeof ix[1] === 'object' && ix[1] !== null && 'Custom' in ix[1]
    ? ix[1].Custom
    : null;
};

const isRejected = (e) => {
  const text = `${e?.name ?? ''} ${e?.message ?? ''} ${e?.error?.message ?? ''}`;
  return /user rejected|rejected the request|declined|denied|cancell?ed|closed the window/i.test(text);
};

/** Turn anything thrown during the claim flow into { kind, title, message, refresh?, signature? }. */
export function normalizeError(e) {
  if (isRejected(e)) {
    return { kind: 'rejected', title: 'Request cancelled', message: 'You rejected the transaction in your wallet. Nothing was sent.' };
  }

  if (e instanceof SimulationError || e instanceof ConfirmationError) {
    const code = customCodeFromTxError(e.txError);
    const mapped = code !== null ? fromProgramCode(code) : null;
    if (mapped) return { ...mapped, signature: e.signature };

    const txErr = typeof e.txError === 'string' ? e.txError : '';
    const logs = (e.logs || []).join('\n');
    if (txErr === 'AccountNotFound' || /AccountNotFound/.test(JSON.stringify(e.txError ?? ''))) {
      return { kind: 'nosol', title: 'No SOL in your wallet', message: 'Your wallet needs a little SOL on this network to pay fees and account rent.' };
    }
    if (/InsufficientFunds/i.test(JSON.stringify(e.txError ?? '')) || /insufficient (funds|lamports)/i.test(logs)) {
      return { kind: 'nosol', title: 'Not enough SOL', message: 'Your wallet does not have enough SOL to cover fees and account rent.' };
    }
    if (/BlockhashNotFound/.test(txErr)) {
      return { kind: 'expired', title: 'Transaction expired', message: 'The transaction took too long. Please try again.' };
    }
    const anchorMsg = logs.match(/Error Message: ([^\n]+)/)?.[1];
    return {
      kind: 'simulation',
      title: 'Claim would fail',
      message: anchorMsg || 'The network rejected this claim during simulation. Please try again in a moment.',
      signature: e.signature,
    };
  }

  const message = String(e?.message ?? e ?? '');
  const hex = message.match(/custom program error: 0x([0-9a-f]+)/i)?.[1];
  const dec = message.match(/Error Number: (\d+)/)?.[1];
  const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : null;
  const mapped = code !== null ? fromProgramCode(code) : null;
  if (mapped) return mapped;

  if (/block height exceeded|blockhash not found|expired/i.test(message)) {
    return { kind: 'expired', title: 'Transaction expired', message: 'It was not confirmed in time. Check Explorer before trying again.' };
  }
  if (/insufficient (funds|lamports)|attempt to debit/i.test(message)) {
    return { kind: 'nosol', title: 'Not enough SOL', message: 'Your wallet does not have enough SOL to cover fees and account rent.' };
  }
  if (/failed to fetch|network request failed|429|too many requests|timeout|ECONN/i.test(message)) {
    return { kind: 'rpc', title: 'Network busy', message: 'Could not reach the Solana RPC. Please try again in a few seconds.' };
  }
  if (/not connected/i.test(message)) {
    return { kind: 'wallet', title: 'Wallet not connected', message: 'Connect your wallet and try again.' };
  }
  return { kind: 'unknown', title: 'Something went wrong', message: message || 'Unexpected error. Please try again.' };
}

/** Short message for load/RPC failures (not claim errors). */
export function describeLoadError(e) {
  const m = String(e?.message ?? e ?? '');
  if (/failed to fetch|network|429|too many requests|timeout/i.test(m)) {
    return 'Could not reach the Solana RPC. It may be rate limited. Try again or set VITE_RPC_URL.';
  }
  return m || 'Unknown error while loading the faucet.';
}
