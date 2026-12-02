import { clusterApiUrl } from '@solana/web3.js';
import idl from './idl/drip_token.json';

const env = import.meta.env;

export const CLUSTER = env.VITE_CLUSTER || 'devnet';
export const RPC_URL =
  env.VITE_RPC_URL ||
  (CLUSTER === 'localnet' ? 'http://127.0.0.1:8899' : clusterApiUrl(CLUSTER));
export const PROGRAM_ID = env.VITE_PROGRAM_ID || idl.address;
export const TOKEN_SYMBOL = env.VITE_TOKEN_SYMBOL || 'DRIP';

export const DAY_SECONDS = 86_400; // rolling window enforced by the program
export const USER_STATE_SPACE = 33; // 8 discriminator + 8 + 8 + 8 + 1
export const BASE_FEE_LAMPORTS = 5_000;
export const POLL_INTERVAL_MS = 20_000;
export const FEED_SIZE = 5;

const EXPLORER = 'https://explorer.solana.com';
const clusterQuery = () => {
  if (CLUSTER === 'mainnet-beta') return '';
  if (CLUSTER === 'localnet') {
    return `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
  }
  return `?cluster=${CLUSTER}`;
};

export const explorerTx = (sig) => `${EXPLORER}/tx/${sig}${clusterQuery()}`;
export const explorerAddress = (addr) => `${EXPLORER}/address/${addr}${clusterQuery()}`;
export const canUseAirdropFaucet = CLUSTER === 'devnet' || CLUSTER === 'testnet';
export const SOL_FAUCET_URL = 'https://faucet.solana.com';

export const CLUSTER_LABEL =
  { devnet: 'Devnet', testnet: 'Testnet', 'mainnet-beta': 'Mainnet', localnet: 'Localnet' }[CLUSTER] || CLUSTER;
