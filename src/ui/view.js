import { explorerAddress, explorerTx, CLUSTER_LABEL, FEED_SIZE, PROGRAM_ID, TOKEN_SYMBOL } from '../config.js';
import { formatUnits, shortAddr, timeAgo } from '../utils/format.js';
import { adapters, isInstalled } from '../solana/wallet.js';

const cache = new Map();
const $ = (id) => {
  if (!cache.has(id)) cache.set(id, document.getElementById(id));
  return cache.get(id);
};

const setText = (id, text) => { const el = $(id); if (el && el.textContent !== text) el.textContent = text; };
const setHidden = (id, hidden) => { const el = $(id); if (el) el.hidden = hidden; };
const setTone = (id, tone, prefix) => {
  const el = $(id);
  if (!el) return;
  ['ok', 'warn', 'bad', 'info', 'muted'].forEach((t) => el.classList.remove(`${prefix}--${t}`));
  if (tone) el.classList.add(`${prefix}--${tone}`);
};

export function initStaticView() {
  setText('net-label', CLUSTER_LABEL);
  setText('wm-cluster', CLUSTER_LABEL);
  setText('sum-network', `Solana ${CLUSTER_LABEL}`);
  document.querySelectorAll('.token-sym').forEach((e) => { e.textContent = TOKEN_SYMBOL; });
  setText('head-symbol', TOKEN_SYMBOL);
  $('footer-program').href = explorerAddress(PROGRAM_ID);
}

export function render(s, ui) {
  const connected = Boolean(s.wallet.publicKey);

  // nav wallet button
  const btn = $('wallet-btn');
  btn.classList.toggle('btn--pri', !connected);
  btn.classList.toggle('btn--sec', connected);
  setText('wallet-btn-label', connected ? shortAddr(s.wallet.publicKey.toBase58(), 4) : s.wallet.connecting ? 'Connecting…' : 'Connect Wallet');
  setHidden('wallet-avatar', !connected);
  btn.disabled = s.wallet.connecting;
  if (!connected) { setHidden('wallet-menu', true); btn.setAttribute('aria-expanded', 'false'); }

  // hero
  setText('stat-amount', ui.stats.amount);
  setText('stat-cooldown', ui.stats.cooldown);
  setText('stat-limit', ui.stats.limit);
  setText('chip-latest-title', ui.chips.latestTitle);
  setText('chip-latest-sub', ui.chips.latestSub);
  setText('chip-mode', ui.chips.mode);

  // form header + steps
  setText('faucet-pill', ui.faucet.label);
  $('faucet-pill').className = `pill pill--${ui.faucet.tone}`;
  ui.steps.forEach((st, i) => {
    $(`step-${i + 1}`).className = `step ${st === 'done' ? 'is-done' : st === 'active' ? 'is-active' : ''}`;
  });
  $('line-1').classList.toggle('is-done', ui.steps[0] === 'done');
  $('line-2').classList.toggle('is-done', ui.steps[1] === 'done');

  // fields
  $('recipient-input').value = ui.recipient.value;
  setText('recipient-tag', ui.recipient.tag.text);
  $('recipient-tag').className = `pill pill--${ui.recipient.tag.tone}`;
  $('copy-btn').disabled = !connected;
  setText('amount-value', ui.amount);
  $('amount-value').classList.toggle('skeleton', ui.loading);
  setText('cooldown-value', ui.cooldown.text);
  $('cooldown-value').className = `hd val val--${ui.cooldown.tone || 'default'}`;
  setText('limit-value', ui.limit.text);
  $('limit-value').className = `hd val val--${ui.limit.tone || 'default'}`;
  setText('sum-account', ui.account);
  setHidden('row-rent', !ui.rent);
  if (ui.rent) setText('sum-rent', ui.rent);

  // primary button
  const claimBtn = $('claim-btn');
  claimBtn.disabled = ui.button.disabled;
  claimBtn.classList.toggle('is-busy', ui.button.busy);
  claimBtn.dataset.action = ui.button.action;
  claimBtn.setAttribute('aria-busy', String(ui.button.busy));
  setText('claim-btn-label', ui.button.label);
  setText('claim-note', ui.note);

  // alert
  const a = ui.alert;
  setHidden('alert', !a);
  if (a) {
    $('alert').className = `alert alert--${a.tone}`;
    $('alert').dataset.key = a.key;
    setText('alert-title', a.title);
    setText('alert-message', a.message);
    const act = $('alert-action');
    act.hidden = !a.action;
    if (a.action) {
      act.textContent = a.action.label;
      act.dataset.id = a.action.id || '';
      act.dataset.href = a.action.href === 'tx' ? explorerTx(a.action.signature) : a.action.href || '';
    }
    setHidden('alert-close', !a.dismissible);
  }

  // success
  setHidden('success-card', !ui.success);
  if (ui.success) {
    setText('success-sig', ui.success.short);
    $('success-link').href = explorerTx(ui.success.signature);
  }

  // bento
  $('ring-progress').setAttribute('stroke-dashoffset', String(ui.ring.offset));
  setText('ring-text', ui.ring.text);
  setText('ring-sub', ui.ring.sub);
  setText('rule-amount', ui.rules.amount);
  setText('rule-cooldown', ui.rules.cooldown);
  setText('rule-limit', ui.rules.limit);
  setText('rule-mode', ui.rules.mode);
  setText('rule-program', ui.rules.program);

  renderFeed(s, ui);
}

function feedRow(cells, href) {
  const li = document.createElement('li');
  const row = document.createElement(href ? 'a' : 'div');
  row.className = 'feed-row';
  if (href) { row.href = href; row.target = '_blank'; row.rel = 'noopener noreferrer'; }
  cells.forEach(([text, cls]) => {
    const span = document.createElement('span');
    span.textContent = text;
    if (cls) span.className = cls;
    row.appendChild(span);
  });
  li.appendChild(row);
  return li;
}

let lastFeedKey = '';
function renderFeed(s, ui) {
  const mine = s.wallet.publicKey?.toBase58();
  const bucket = Math.floor(s.now / 10); // relative times refresh every 10s
  const key = JSON.stringify([s.feed.status, s.feed.items.map((i) => i.signature), mine, bucket, ui.decimals]);
  if (key === lastFeedKey) return;
  lastFeedKey = key;

  const list = $('feed-list');
  list.replaceChildren();

  if (s.feed.status === 'loading') {
    for (let i = 0; i < 4; i++) {
      const li = document.createElement('li');
      li.className = 'feed-skel skeleton';
      list.appendChild(li);
    }
    return;
  }
  if (s.feed.status === 'error') {
    const li = document.createElement('li');
    li.className = 'feed-empty';
    li.textContent = 'Could not load recent claims.';
    list.appendChild(li);
    return;
  }
  if (!s.feed.items.length) {
    const li = document.createElement('li');
    li.className = 'feed-empty';
    li.textContent = 'No claims yet. Be the first!';
    list.appendChild(li);
    return;
  }
  s.feed.items.slice(0, FEED_SIZE).forEach((it) => {
    list.appendChild(feedRow([
      [it.user === mine ? 'You' : shortAddr(it.user), it.user === mine ? 'accent' : ''],
      [`+${formatUnits(it.amount, ui.decimals)} ${TOKEN_SYMBOL}`, 'ok'],
      [timeAgo(s.now - it.timestamp), 'muted-2'],
    ], explorerTx(it.signature)));
  });
}

// ---------- wallet modal ----------
export function renderWalletModal({ connectingName, onPick }) {
  const list = $('wallet-list');
  list.replaceChildren();
  adapters.forEach((a) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wallet-item';
    b.disabled = Boolean(connectingName);
    const icon = document.createElement('img');
    icon.src = a.icon; icon.alt = ''; icon.width = 32; icon.height = 32;
    const name = document.createElement('span');
    name.className = 'hd';
    name.textContent = a.name;
    const tag = document.createElement('span');
    const connecting = connectingName === a.name;
    tag.className = `pill ${connecting ? 'pill--info' : isInstalled(a) ? 'pill--ok' : 'pill--muted'}`;
    tag.textContent = connecting ? 'Connecting…' : isInstalled(a) ? 'Detected' : 'Install';
    b.append(icon, name, tag);
    b.addEventListener('click', () => onPick(a));
    li.appendChild(b);
    list.appendChild(li);
  });
}

export function openModal() {
  const m = $('wallet-modal');
  m.hidden = false;
  document.body.classList.add('no-scroll');
  m.querySelector('.wallet-item:not([disabled])')?.focus();
}
export function closeModal() {
  $('wallet-modal').hidden = true;
  document.body.classList.remove('no-scroll');
}
export const isModalOpen = () => !$('wallet-modal').hidden;
