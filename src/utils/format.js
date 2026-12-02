export const shortAddr = (value, chars = 4) => {
  const s = String(value ?? '');
  return s.length <= chars * 2 + 1 ? s : `${s.slice(0, chars)}…${s.slice(-chars)}`;
};

/** Format a u64 (bigint) with `decimals`, e.g. 1_000_000n -> "1.00". */
export function formatUnits(value, decimals = 6, { minFrac = 2, maxFrac = 4 } = {}) {
  const v = BigInt(value ?? 0);
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, '0').slice(0, maxFrac);
  frac = frac.replace(/0+$/, '').padEnd(minFrac, '0');
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${w}.${frac}` : w;
}

export const formatCompact = (value, decimals) =>
  formatUnits(value, decimals, { minFrac: 0, maxFrac: 4 });

export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export function formatShort(seconds) {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export function timeAgo(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const lamportsToSol = (lamports) => {
  const sol = Number(lamports) / 1e9;
  return sol >= 0.01 ? sol.toFixed(3) : sol.toFixed(4);
};

export const bnToBigInt = (bn) => BigInt(bn.toString());
export const bnToNumber = (bn) => Number(bn.toString());
