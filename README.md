# DripToken Faucet (frontend)

Single-page Vite app for the `drip_token` Anchor program. Users connect a Solana wallet and claim a fixed
amount of the configured SPL token. Vanilla JS, no framework. Toasts use [izitoast](https://izitoast.marcelodolza.com/).

## Quick start

```bash
npm install
cp .env.example .env    # optional
npm run dev             # http://localhost:5173
npm run build           # static bundle in dist/
```

Defaults: cluster `devnet`, program ID read from `src/idl/drip_token.json`
(`DripoMmxokC5NiTpYb22WzMJmtxE3gzVNNxdpY3WiHFM`). Override with `VITE_CLUSTER`, `VITE_RPC_URL`, `VITE_PROGRAM_ID`.
The public devnet RPC is rate limited, so use a dedicated RPC (Helius, QuickNode, Alchemy) for anything shared.

If you redeploy the program, replace `src/idl/drip_token.json` with the new IDL (`anchor build` writes it to `target/idl/`).

## How it talks to the program

| Need | How |
|------|-----|
| Faucet config | `program.account.config.fetchNullable(configPda)` (seeds `["config"]`) |
| Wallet rate-limit state | `program.account.userState.fetchNullable(["user", wallet])` (null = never claimed) |
| Token program | Read from the mint account owner, so Token and Token-2022 both work |
| Accounts for `claim` | `user`, `config`, `mint`, `vault` (ATA of config), `user_state`, `user_token_account` (ATA of user), system, token, associated token programs |
| Safety | The transaction is **simulated first** so program errors (6000 to 6011) are shown in plain language |
| Live feed | `ClaimEvent` is parsed from the logs of recent transactions touching the config PDA |

## App states handled

| Area | States |
|------|--------|
| Wallet | not connected, modal, wallet not installed, connecting, connect rejected, connected, account switch, disconnect, auto-reconnect |
| Faucet | loading (skeletons), RPC error + retry, not initialized (wrong cluster or program), live, paused, vault empty (Transfer mode) |
| Wallet data | loading, error + retry, first claim (rent for new accounts), token account exists or will be created |
| Eligibility | ready, cooldown countdown, daily limit reached with reset countdown, not enough SOL (with link to a SOL faucet) |
| Claim | signing, confirming, success (toast, card, balance and feed refresh), wallet rejected (warning toast), program error, expired blockhash, RPC error |
| Background | 1s clock tick, 20s polling, refresh on tab focus, cluster-clock offset for accurate countdowns |

## Structure

```
index.html                markup
src/main.js               wiring: events, polling, claim and wallet flows
src/state.js              single store
src/config.js             env + constants + explorer links
src/solana/program.js     Anchor program, PDAs, fetchers, claim transaction
src/solana/errors.js      IDL-based error mapping
src/solana/wallet.js      Phantom, Solflare, Coinbase adapters
src/ui/derive.js          pure: state -> what to show (all state rules live here)
src/ui/view.js            DOM painting + wallet modal
src/ui/toast.js           izitoast wrapper
src/styles/main.css       design
```

Admin instructions (`initialize`, `update_config`, `set_vault`, `mint_to_vault`) are intentionally not exposed in the UI;
use the scripts in the program repo.

## Notes

- All amounts use the mint's on-chain decimals.
- "Live claims" reads recent transactions through the RPC. A provider that supports `getTransactions` batches works best.
- Nothing here was run against a live cluster in the generated scaffold. Run `npm install && npm run dev` and do a test claim on devnet.
