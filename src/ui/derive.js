import {
  BASE_FEE_LAMPORTS,
  CLUSTER_LABEL,
  DAY_SECONDS,
  PROGRAM_ID,
  SOL_FAUCET_URL,
  TOKEN_SYMBOL,
  canUseAirdropFaucet,
} from '../config.js';
import {
  formatCompact,
  formatDuration,
  formatShort,
  formatUnits,
  lamportsToSol,
  shortAddr,
} from '../utils/format.js';

const RING_CIRCUMFERENCE = 415; // 2 * PI * r(66)

/**
 * Pure function: app state -> everything the view needs to paint.
 * Keeping this free of DOM code makes every faucet state easy to reason about.
 */
export function deriveUi(s) {
  const { wallet, config: cfg, configStatus, mint, user, vaultBalance, claim, now, feed } = s;
  const sym = TOKEN_SYMBOL;
  const connected = Boolean(wallet.publicKey);
  const loaded = configStatus === 'ready' && Boolean(cfg);
  const decimals = mint?.decimals ?? 6;
  const fmt = (v) => formatUnits(v, decimals);
  const compact = (v) => formatCompact(v, decimals);
  const busy = claim.phase === 'signing' || claim.phase === 'confirming';

  // ---- rate-limit maths (mirrors the program's checks) ----
  let cooldownRemaining = 0;
  let windowActive = false;
  let claimedInWindow = 0n;
  let windowResetIn = 0;
  let limitReached = false;
  const u = user.state;
  if (loaded && u) {
    if (cfg.cooldownSeconds > 0 && u.lastClaimTs > 0) {
      cooldownRemaining = Math.max(0, u.lastClaimTs + cfg.cooldownSeconds - now);
    }
    windowActive = u.lastDayTs > 0 && now - u.lastDayTs < DAY_SECONDS;
    claimedInWindow = windowActive ? u.claimedToday : 0n;
    windowResetIn = windowActive ? u.lastDayTs + DAY_SECONDS - now : 0;
    limitReached = cfg.dailyLimit > 0n && windowActive && u.claimedToday + cfg.claimAmount > cfg.dailyLimit;
  }

  const vaultEmpty = loaded && cfg.mode === 1 && vaultBalance !== null && vaultBalance <= cfg.claimAmount;

  // ---- SOL needed for fee + rent of accounts created by the claim ----
  const rentNeeded = (u ? 0 : s.rent.userState) + (user.ataExists === false ? s.rent.tokenAccount : 0);
  const requiredLamports = BASE_FEE_LAMPORTS + rentNeeded;
  const lowSol = connected && user.lamports !== null && user.lamports < requiredLamports;

  // ---- primary button ----
  let button;
  if (!connected) {
    button = { label: wallet.connecting ? 'Connecting…' : 'Connect wallet', disabled: wallet.connecting, action: 'connect' };
  } else if (configStatus === 'loading') {
    button = { label: 'Loading faucet…', disabled: true };
  } else if (!loaded) {
    button = { label: 'Faucet unavailable', disabled: true };
  } else if (busy) {
    button = { label: claim.phase === 'signing' ? 'Confirm in wallet…' : 'Confirming…', disabled: true, busy: true };
  } else if (cfg.paused) {
    button = { label: 'Faucet paused', disabled: true };
  } else if (vaultEmpty) {
    button = { label: 'Faucet is empty', disabled: true };
  } else if (user.status === 'loading' && user.state === null && user.lamports === null) {
    button = { label: 'Checking your account…', disabled: true };
  } else if (user.status === 'error' && user.lamports === null) {
    button = { label: 'Could not load account', disabled: true };
  } else if (cooldownRemaining > 0) {
    button = { label: `Next claim in ${formatDuration(cooldownRemaining)}`, disabled: true };
  } else if (limitReached) {
    button = { label: `Daily limit reached · ${formatDuration(windowResetIn)}`, disabled: true };
  } else if (lowSol) {
    button = { label: 'Not enough SOL', disabled: true };
  } else {
    button = { label: `Claim ${compact(cfg.claimAmount)} ${sym}`, disabled: false };
  }
  button.action = button.action || 'claim';
  button.busy = Boolean(button.busy);

  // ---- alert banner (one at a time, by priority) ----
  let alert = null;
  if (claim.phase === 'error' && claim.error) {
    alert = { key: `claim:${claim.error.kind}`, tone: 'bad', title: claim.error.title, message: claim.error.message, dismissible: true };
    if (claim.error.signature) alert.action = { label: 'View transaction', href: 'tx', signature: claim.error.signature };
    else if (claim.error.kind === 'nosol' && canUseAirdropFaucet) alert.action = { label: 'Get devnet SOL', href: SOL_FAUCET_URL };
  } else if (configStatus === 'error') {
    alert = { key: 'config:error', tone: 'bad', title: 'Could not load the faucet', message: s.configError, action: { label: 'Retry', id: 'retry' } };
  } else if (configStatus === 'missing') {
    alert = { key: 'config:missing', tone: 'warn', title: 'Faucet not initialized', message: `No faucet config was found for ${shortAddr(PROGRAM_ID, 5)} on ${CLUSTER_LABEL}. Check your cluster and program ID.` };
  } else if (loaded && cfg.paused) {
    alert = { key: 'paused', tone: 'warn', title: 'Faucet paused', message: 'Claims are disabled by the admin right now. You can still connect and check back later.' };
  } else if (vaultEmpty) {
    alert = { key: 'vault', tone: 'warn', title: 'Faucet is empty', message: 'The vault has run out of tokens. Ask the admin to refill it.' };
  } else if (connected && user.status === 'error') {
    alert = { key: 'user:error', tone: 'bad', title: 'Could not load your account', message: user.error, action: { label: 'Retry', id: 'retry' } };
  } else if (lowSol) {
    alert = {
      key: 'lowsol', tone: 'warn', title: 'Not enough SOL',
      message: `You need about ${lamportsToSol(requiredLamports)} SOL on ${CLUSTER_LABEL} for fees${rentNeeded ? ' and one-time account rent' : ''}.`,
      action: canUseAirdropFaucet ? { label: `Get ${CLUSTER_LABEL} SOL`, href: SOL_FAUCET_URL } : undefined,
    };
  }
  if (alert && s.alertDismissed === alert.key) alert = null;

  // ---- faucet status pill ----
  let faucet;
  if (configStatus === 'loading') faucet = { label: 'Connecting…', tone: 'muted' };
  else if (!loaded) faucet = { label: configStatus === 'missing' ? 'Not initialized' : 'Offline', tone: 'bad' };
  else if (cfg.paused) faucet = { label: 'Paused', tone: 'warn' };
  else if (vaultEmpty) faucet = { label: 'Empty', tone: 'warn' };
  else faucet = { label: 'Faucet live', tone: 'ok' };

  // ---- form fields ----
  let cooldown = { text: '—', tone: 'muted' };
  if (loaded) {
    if (cfg.cooldownSeconds === 0) cooldown = { text: 'Off', tone: 'muted' };
    else if (!connected || user.state === null && user.status !== 'ready') cooldown = { text: formatShort(cfg.cooldownSeconds), tone: 'muted' };
    else if (cooldownRemaining > 0) cooldown = { text: formatDuration(cooldownRemaining), tone: 'warn' };
    else cooldown = { text: 'Ready', tone: 'ok' };
  }

  let limit = { text: '—', tone: 'muted' };
  let ring = { offset: RING_CIRCUMFERENCE, text: '—', sub: 'Rolling 24 hours' };
  if (loaded) {
    if (cfg.dailyLimit === 0n) {
      limit = { text: 'No limit', tone: 'muted' };
      ring = { offset: RING_CIRCUMFERENCE, text: '∞', sub: 'No daily limit' };
    } else {
      limit = { text: `${compact(claimedInWindow)} / ${compact(cfg.dailyLimit)} ${sym}`, tone: limitReached ? 'warn' : '' };
      const pct = Math.min(1, Number(claimedInWindow) / Number(cfg.dailyLimit));
      ring = {
        offset: RING_CIRCUMFERENCE * (1 - pct),
        text: `${compact(claimedInWindow)}/${compact(cfg.dailyLimit)}`,
        sub: windowResetIn > 0 && claimedInWindow > 0n ? `Resets in ${formatDuration(windowResetIn)}` : 'Rolling 24 hours',
      };
    }
  }

  // ---- stepper ----
  const steps = [
    connected ? 'done' : 'active',
    !connected ? 'idle' : busy || claim.phase === 'success' ? 'done' : 'active',
    busy ? 'active' : claim.phase === 'success' ? 'done' : 'idle',
  ];

  const notes = {
    signing: 'Approve the transaction in your wallet…',
    confirming: 'Confirming on Solana…',
    success: 'Claim confirmed. Tokens are in your wallet.',
  };

  // ---- hero / bento ----
  const latest = feed.items[0];
  const mode = loaded ? (cfg.mode === 0 ? 'Mint' : 'Transfer') : '—';

  return {
    faucet,
    steps,
    button,
    alert,
    busy,
    recipient: {
      value: connected ? shortAddr(wallet.publicKey.toBase58(), 8) : 'Connect a wallet to continue',
      tag: connected ? { text: 'Connected', tone: 'ok' } : { text: 'Not connected', tone: 'muted' },
    },
    amount: loaded ? fmt(cfg.claimAmount) : '—',
    cooldown,
    limit,
    ring,
    account: !connected ? '—' : user.ataExists === true ? 'Ready' : user.ataExists === false ? 'Created on claim' : '—',
    rent: rentNeeded > 0 && connected ? `≈ ${lamportsToSol(rentNeeded)} SOL` : null,
    note: notes[claim.phase] || 'Signed by your wallet. Executed by the drip_token program.',
    success: claim.phase === 'success' && claim.signature ? { signature: claim.signature, short: shortAddr(claim.signature, 6) } : null,
    stats: {
      amount: loaded ? `${compact(cfg.claimAmount)} ${sym}` : '—',
      cooldown: loaded ? (cfg.cooldownSeconds ? formatShort(cfg.cooldownSeconds) : 'None') : '—',
      limit: loaded ? (cfg.dailyLimit > 0n ? `${compact(cfg.dailyLimit)} / day` : 'No limit') : '—',
    },
    chips: {
      latestTitle: latest ? `+${fmt(latest.amount)} ${sym}` : '—',
      latestSub: latest ? `${latest.mode === 0 ? 'Minted' : 'Sent'} to ${shortAddr(latest.user)}` : 'No claims yet',
      mode,
    },
    rules: {
      amount: loaded ? `${compact(cfg.claimAmount)} ${sym}, fixed` : '—',
      cooldown: loaded ? (cfg.cooldownSeconds ? `${cfg.cooldownSeconds} seconds` : 'None') : '—',
      limit: loaded ? (cfg.dailyLimit > 0n ? `${compact(cfg.dailyLimit)} ${sym}` : 'None') : '—',
      mode,
      program: shortAddr(PROGRAM_ID, 4),
    },
    loading: configStatus === 'loading',
    decimals,
  };
}
