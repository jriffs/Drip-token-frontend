import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { AnchorProvider, EventParser, Program } from '@coral-xyz/anchor';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TokenAccountNotFoundError,
  TokenInvalidAccountOwnerError,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
} from '@solana/spl-token';
import idl from '../idl/drip_token.json';
import { PROGRAM_ID, RPC_URL, USER_STATE_SPACE } from '../config.js';
import { bnToBigInt, bnToNumber } from '../utils/format.js';
import { ConfirmationError, SimulationError } from './errors.js';

export const connection = new Connection(RPC_URL, { commitment: 'confirmed' });

// Read-only provider: signing is always done by the wallet adapter.
const readonlyWallet = {
  publicKey: PublicKey.default,
  signTransaction: async () => { throw new Error('read-only'); },
  signAllTransactions: async () => { throw new Error('read-only'); },
};
const provider = new AnchorProvider(connection, readonlyWallet, { commitment: 'confirmed' });
export const program = new Program({ ...idl, address: PROGRAM_ID }, provider);

export const programId = program.programId;
export const [configPda] = PublicKey.findProgramAddressSync([Buffer.from('config')], programId);
export const userStatePda = (user) =>
  PublicKey.findProgramAddressSync([Buffer.from('user'), user.toBuffer()], programId)[0];

const mintCache = new Map();

async function getMintInfo(mint) {
  const key = mint.toBase58();
  if (mintCache.has(key)) return mintCache.get(key);
  const acc = await connection.getAccountInfo(mint);
  if (!acc) throw new Error('Token mint account not found on this cluster.');
  const tokenProgram = acc.owner; // Token or Token-2022
  const m = await getMint(connection, mint, 'confirmed', tokenProgram);
  const info = { decimals: m.decimals, tokenProgram };
  mintCache.set(key, info);
  return info;
}

const normalizeConfig = (c) => ({
  admin: c.admin,
  mint: c.mint,
  vault: c.vault,
  claimAmount: bnToBigInt(c.claimAmount),
  cooldownSeconds: bnToNumber(c.cooldownSeconds),
  dailyLimit: bnToBigInt(c.dailyLimit),
  mode: c.mode, // 0 = Mint, 1 = Transfer
  paused: c.paused,
});

const normalizeUserState = (u) =>
  u && {
    lastClaimTs: bnToNumber(u.lastClaimTs),
    claimedToday: bnToBigInt(u.claimedToday),
    lastDayTs: bnToNumber(u.lastDayTs),
  };

/** Seconds offset between the cluster clock and the browser clock (best effort). */
export async function fetchClockOffset() {
  try {
    const slot = await connection.getSlot('confirmed');
    const blockTime = await connection.getBlockTime(slot);
    return blockTime ? blockTime - Math.floor(Date.now() / 1000) : 0;
  } catch {
    return 0;
  }
}

export async function fetchRentEstimates(tokenProgram) {
  const [userState, tokenAccount] = await Promise.all([
    connection.getMinimumBalanceForRentExemption(USER_STATE_SPACE),
    // 165 bytes = classic token account; Token-2022 accounts are slightly larger.
    connection.getMinimumBalanceForRentExemption(tokenProgram?.equals?.(TOKEN_2022_PROGRAM_ID) ? 170 : 165),
  ]);
  return { userState, tokenAccount };
}

/** Config PDA + mint metadata + vault balance (Transfer mode). Returns null config if not initialized. */
export async function fetchProtocol() {
  const raw = await program.account.config.fetchNullable(configPda);
  if (!raw) return { config: null, mint: null, vaultBalance: null };

  const config = normalizeConfig(raw);
  const mint = await getMintInfo(config.mint);

  let vaultBalance = null;
  if (config.mode === 1) {
    const vault = getAssociatedTokenAddressSync(config.mint, configPda, true, mint.tokenProgram);
    try {
      const bal = await connection.getTokenAccountBalance(vault, 'confirmed');
      vaultBalance = BigInt(bal.value.amount);
    } catch {
      vaultBalance = 0n;
    }
  }
  return { config, mint, vaultBalance };
}

/** Everything we need to know about the connected wallet. */
export async function fetchUser(publicKey, config, mint) {
  const ata = getAssociatedTokenAddressSync(config.mint, publicKey, false, mint.tokenProgram);

  const [rawState, lamports, token] = await Promise.all([
    program.account.userState.fetchNullable(userStatePda(publicKey)),
    connection.getBalance(publicKey, 'confirmed'),
    getAccount(connection, ata, 'confirmed', mint.tokenProgram).catch((e) => {
      if (e instanceof TokenAccountNotFoundError || e instanceof TokenInvalidAccountOwnerError) return null;
      throw e;
    }),
  ]);

  return {
    state: normalizeUserState(rawState),
    lamports,
    ataExists: Boolean(token),
    balance: token ? token.amount : 0n,
  };
}

/** Latest ClaimEvents emitted by the program (parsed from transaction logs). */
export async function fetchRecentClaims(limit = 12) {
  const sigs = await connection.getSignaturesForAddress(configPda, { limit }, 'confirmed');
  const ok = sigs.filter((s) => !s.err);
  if (!ok.length) return [];

  const txs = await connection.getTransactions(
    ok.map((s) => s.signature),
    { commitment: 'confirmed', maxSupportedTransactionVersion: 0 },
  );

  const parser = new EventParser(programId, program.coder);
  const items = [];
  txs.forEach((tx, i) => {
    const logs = tx?.meta?.logMessages;
    if (!logs) return;
    for (const ev of parser.parseLogs(logs)) {
      if (ev.name.toLowerCase() !== 'claimevent') continue;
      items.push({
        signature: ok[i].signature,
        user: ev.data.user.toBase58(),
        amount: bnToBigInt(ev.data.amount),
        timestamp: bnToNumber(ev.data.timestamp),
        mode: ev.data.mode,
      });
    }
  });
  return items.sort((a, b) => b.timestamp - a.timestamp);
}

/**
 * Build, simulate, sign+send and confirm a `claim` transaction.
 * Simulating first lets us show the program's own error (e.g. CooldownNotElapsed)
 * instead of a generic wallet failure.
 */
export async function claimTokens({ adapter, user, config, mint, onSent }) {
  const tokenProgram = mint.tokenProgram;
  const vault = getAssociatedTokenAddressSync(config.mint, configPda, true, tokenProgram);
  const userTokenAccount = getAssociatedTokenAddressSync(config.mint, user, false, tokenProgram);

  const ix = await program.methods
    .claim()
    .accountsPartial({
      user,
      config: configPda,
      mint: config.mint,
      vault,
      userState: userStatePda(user),
      userTokenAccount,
      systemProgram: SystemProgram.programId,
      tokenProgram,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .instruction();

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  const tx = new VersionedTransaction(
    new TransactionMessage({ payerKey: user, recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message(),
  );

  const sim = await connection.simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: 'confirmed',
  });
  if (sim.value.err) throw new SimulationError(sim.value.err, sim.value.logs);

  const signature = await adapter.sendTransaction(tx, connection, {
    preflightCommitment: 'confirmed',
    maxRetries: 3,
  });
  onSent?.(signature);

  const res = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
  if (res.value.err) throw new ConfirmationError('Transaction failed on-chain', signature, res.value.err);
  return { signature };
}
