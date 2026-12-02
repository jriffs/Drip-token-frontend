// Toast first so izitoast's CSS is bundled before our overrides in main.css.
import { toast, linkHtml } from './ui/toast.js';
import './styles/main.css';

import { POLL_INTERVAL_MS, TOKEN_SYMBOL, explorerAddress, explorerTx } from './config.js';
import { setState, state, subscribe } from './state.js';
import { deriveUi } from './ui/derive.js';
import {
  closeModal,
  initStaticView,
  isModalOpen,
  openModal,
  render,
  renderWalletModal,
} from './ui/view.js';
import { describeLoadError, normalizeError } from './solana/errors.js';
import {
  claimTokens,
  fetchClockOffset,
  fetchProtocol,
  fetchRecentClaims,
  fetchRentEstimates,
  fetchUser,
} from './solana/program.js';
import {
  autoConnect,
  connectWallet,
  disconnectWallet,
  getAdapter,
  initWallets,
  isInstalled,
} from './solana/wallet.js';
import { formatUnits, shortAddr } from './utils/format.js';

const $ = (id) => document.getElementById(id);
const IDLE_CLAIM = { phase: 'idle', signature: null, error: null };
const emptyUser = (status) => ({ status, state: null, ataExists: null, balance: null, lamports: null, error: '' });

let clockOffset = 0;
const nowSec = () => Math.floor(Date.now() / 1000) + clockOffset;
const repaint = () => render(state, deriveUi(state));

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------
async function refreshProtocol() {
  try {
    const [p, offset] = await Promise.all([fetchProtocol(), fetchClockOffset()]);
    clockOffset = offset;
    if (!p.config) {
      setState({ config: null, configStatus: 'missing', configError: '', now: nowSec() });
      return false;
    }
    let rent = state.rent;
    if (!rent.userState) {
      rent = await fetchRentEstimates(p.mint.tokenProgram).catch(() => ({ userState: 1_300_000, tokenAccount: 2_100_000 }));
    }
    setState({ config: p.config, mint: p.mint, vaultBalance: p.vaultBalance, configStatus: 'ready', configError: '', rent, now: nowSec() });
    return true;
  } catch (e) {
    console.error('[faucet] config load failed', e);
    if (state.config) return true; // keep showing the last known config
    setState({ configStatus: 'error', configError: describeLoadError(e) });
    return false;
  }
}

async function refreshUser({ silent = false } = {}) {
  const pk = state.wallet.publicKey;
  if (!pk || !state.config || !state.mint) return;
  if (!silent) setState({ user: { ...state.user, status: 'loading', error: '' } });
  try {
    const data = await fetchUser(pk, state.config, state.mint);
    if (state.wallet.publicKey?.toBase58() !== pk.toBase58()) return; // wallet changed mid-flight
    setState({ user: { status: 'ready', error: '', ...data } });
  } catch (e) {
    if (state.wallet.publicKey?.toBase58() !== pk.toBase58()) return;
    console.error('[faucet] user load failed', e);
    setState({ user: { ...state.user, status: 'error', error: describeLoadError(e) } });
  }
}

async function refreshFeed() {
  try {
    setState({ feed: { status: 'ready', items: await fetchRecentClaims() } });
  } catch (e) {
    console.error('[faucet] feed load failed', e);
    if (!state.feed.items.length) setState({ feed: { status: 'error', items: [] } });
  }
}

let pending = 0;
let chain = Promise.resolve();
function refreshAll({ silent = true } = {}) {
  pending += 1;
  chain = chain
    .then(async () => {
      if (!silent && state.configStatus !== 'ready') setState({ configStatus: 'loading', configError: '' });
      const ok = await refreshProtocol();
      await Promise.all([ok ? refreshUser({ silent }) : null, refreshFeed()]);
    })
    .catch(() => {})
    .finally(() => { pending -= 1; });
  return chain;
}

// ---------------------------------------------------------------------------
// Wallet
// ---------------------------------------------------------------------------
function onWalletConnected(adapter, pk) {
  const same = state.wallet.publicKey?.toBase58() === pk.toBase58();
  setState({ wallet: { name: adapter.name, publicKey: pk, connecting: false } });
  if (same) return;
  setState({ user: emptyUser('loading'), claim: IDLE_CLAIM, alertDismissed: null });
  refreshUser();
}

function onWalletDisconnected() {
  setState({
    wallet: { name: null, publicKey: null, connecting: false },
    user: emptyUser('idle'),
    claim: IDLE_CLAIM,
    alertDismissed: null,
  });
  toast.info('Wallet disconnected', 'You can reconnect any time.');
}

function openWalletModal() {
  renderWalletModal({ connectingName: null, onPick: pickWallet });
  openModal();
}

async function pickWallet(adapter) {
  if (!isInstalled(adapter)) {
    window.open(adapter.url, '_blank', 'noopener,noreferrer');
    toast.info(`${adapter.name} not detected`, 'Install the extension, then refresh this page.');
    return;
  }
  setState({ wallet: { ...state.wallet, connecting: true } });
  renderWalletModal({ connectingName: adapter.name, onPick: pickWallet });
  try {
    const pk = await connectWallet(adapter);
    onWalletConnected(adapter, pk);
    closeModal();
    toast.success('Wallet connected', `${adapter.name} · ${shortAddr(pk.toBase58(), 4)}`);
  } catch (e) {
    setState({ wallet: { ...state.wallet, connecting: false } });
    const err = normalizeError(e);
    if (err.kind === 'rejected') toast.warning('Connection cancelled', 'You closed the wallet prompt.');
    else toast.error('Could not connect', e?.message || 'Unexpected wallet error.');
    renderWalletModal({ connectingName: null, onPick: pickWallet });
  }
}

async function copyAddress() {
  const pk = state.wallet.publicKey?.toBase58();
  if (!pk) return;
  try {
    await navigator.clipboard.writeText(pk);
    toast.info('Address copied', shortAddr(pk, 6), { timeout: 2500 });
  } catch {
    toast.error('Copy failed', 'Your browser blocked clipboard access.');
  }
}

// ---------------------------------------------------------------------------
// Claim
// ---------------------------------------------------------------------------
async function handleClaim() {
  if (!state.wallet.publicKey || !getAdapter()) return openWalletModal();
  if (deriveUi(state).button.disabled) return;

  setState({ claim: { phase: 'signing', signature: null, error: null }, alertDismissed: null });
  const progress = toast.pending('Confirm in your wallet', 'Approve the claim transaction to continue.');

  try {
    const { signature } = await claimTokens({
      adapter: getAdapter(),
      user: state.wallet.publicKey,
      config: state.config,
      mint: state.mint,
      onSent: (sig) => {
        setState({ claim: { phase: 'confirming', signature: sig, error: null } });
        progress.update('Confirming on Solana', 'Waiting for the network to confirm your claim…');
      },
    });

    progress.close();
    setState({ claim: { phase: 'success', signature, error: null } });
    const amount = formatUnits(state.config.claimAmount, state.mint.decimals);
    toast.success('Claim confirmed', `${amount} ${TOKEN_SYMBOL} is on its way to your wallet.<br>${linkHtml(explorerTx(signature), 'View on Explorer')}`);
    refreshAll({ silent: true });
  } catch (e) {
    progress.close();
    const err = normalizeError(e);
    if (err.kind === 'rejected') {
      setState({ claim: IDLE_CLAIM });
      toast.warning(err.title, err.message);
    } else {
      console.error('[faucet] claim failed', e);
      setState({ claim: { phase: 'error', signature: err.signature || null, error: err } });
      const link = err.signature ? `<br>${linkHtml(explorerTx(err.signature), 'View transaction')}` : '';
      toast.error(err.title, `${err.message}${link}`);
    }
    // Program-side rejections mean our local view was stale: re-sync.
    if (err.refresh || err.kind === 'expired' || err.kind === 'simulation') refreshAll({ silent: true });
  }
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
const walletMenu = () => $('wallet-menu');
const setMenu = (open) => {
  walletMenu().hidden = !open;
  $('wallet-btn').setAttribute('aria-expanded', String(open));
};

function bindEvents() {
  $('claim-form').addEventListener('submit', (e) => { e.preventDefault(); handleClaim(); });

  $('wallet-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    if (!state.wallet.publicKey) return openWalletModal();
    setMenu(walletMenu().hidden);
  });

  walletMenu().addEventListener('click', async (e) => {
    const action = e.target.closest('[data-menu]')?.dataset.menu;
    if (!action) return;
    setMenu(false);
    const pk = state.wallet.publicKey?.toBase58();
    if (action === 'copy') copyAddress();
    if (action === 'explorer' && pk) window.open(explorerAddress(pk), '_blank', 'noopener,noreferrer');
    if (action === 'switch') { await disconnectWallet(); onWalletDisconnectedSilently(); openWalletModal(); }
    if (action === 'disconnect') { await disconnectWallet(); onWalletDisconnected(); }
  });

  document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    setMenu(false);
    if (isModalOpen()) closeModal();
  });

  $('wallet-modal').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeModal(); });
  $('copy-btn').addEventListener('click', copyAddress);

  $('alert-action').addEventListener('click', (e) => {
    const { id, href } = e.currentTarget.dataset;
    if (id === 'retry') refreshAll({ silent: false });
    else if (href) window.open(href, '_blank', 'noopener,noreferrer');
  });

  $('alert-close').addEventListener('click', () => {
    if (state.claim.phase === 'error') setState({ claim: IDLE_CLAIM });
    else setState({ alertDismissed: $('alert').dataset.key });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && pending === 0) refreshAll({ silent: true });
  });
}

// Used by "Switch wallet": reset state without the "disconnected" toast.
function onWalletDisconnectedSilently() {
  setState({ wallet: { name: null, publicKey: null, connecting: false }, user: emptyUser('idle'), claim: IDLE_CLAIM });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function boot() {
  initStaticView();
  initWallets({
    onConnect: onWalletConnected,
    onDisconnect: onWalletDisconnected,
    onError: (err) => {
      // Claim and connect flows report their own errors.
      if (state.claim.phase === 'signing' || state.claim.phase === 'confirming' || state.wallet.connecting) return;
      toast.error('Wallet error', err?.message || 'Unexpected wallet error.');
    },
  });
  subscribe(repaint);
  bindEvents();
  repaint();

  setInterval(() => setState({ now: nowSec() }), 1000);
  setInterval(() => {
    if (document.visibilityState === 'visible' && pending === 0) refreshAll({ silent: true });
  }, POLL_INTERVAL_MS);

  refreshAll({ silent: false });
  autoConnect().then((pk) => { if (pk && getAdapter()) onWalletConnected(getAdapter(), pk); });
}

boot();
// Wallet adapters register themselves asynchronously; re-render the list if the modal is open.
window.addEventListener('load', () => { if (isModalOpen()) renderWalletModal({ connectingName: null, onPick: pickWallet }); });
