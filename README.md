# Paidtrail

**Show where your income came from, and let anyone check it.**

If you're paid in stablecoins, every payment you ever got is public, yet you have nothing a landlord or visa officer can read or trust. Paidtrail turns ordinary USDC and EURC payments on Stellar into an income statement. The reader opens a link, and their own browser follows the money on the ledger, looking for signs that the income was faked.

Built for Stellar Hacks: Full Orbit. The contract runs on Stellar's testnet.

**Who it's for:** freelancers and remote workers paid in stablecoins, and the people who ask them for proof of income. The reader needs no wallet and no crypto knowledge.

## How to run

You need Node 22.12 or later.

```sh
npm install
npm run demo   # makes real testnet payments, checks them, and prints three links (about a minute)
npm run dev    # starts the website at http://localhost:5173
```

There are no environment variables, keys or accounts to set up. `npm run demo` creates its own test accounts, and exits with an error if any result isn't the expected one. The website's start page also has three ready-made samples, so you can skip the demo.

| Sample | What happened | Expected result |
|---|---|---|
| Honest | Two clients paid a freelancer and confirmed it | No warning signs found |
| Looped | The freelancer's own money went through a friend to a "client" and came back as pay | Warning signs found |
| Lookalike | Paid in a token someone made up and named USDC | Problem found |

The freelancers, clients and friends in the samples are test accounts that the demo script made. The payments, confirmations and published statements are real testnet transactions. The demo also changes one digit of the honest link and checks that it fails.

To try real history, open `/check` and enter any mainnet account that receives USDC.

Tests: `npm test` for the checks, reader and website, and `cargo test` for the contract (needs [Rust](https://rustup.rs)).

## How it works

1. **The freelancer** connects a wallet, picks the payments that were income, and sees what a reader would see. Then they sign once to publish the statement's fingerprint.
2. **Each payer** can open a link and sign once to confirm that their payments were for work. They can withdraw that later.
3. **The reader** opens the statement link. The page reads everything from Stellar again. The link only says which account, period and payments to look at, plus the name the freelancer typed, which is marked as not verified. Changing even one digit breaks the fingerprint.

Paidtrail has no server or database of its own. It reads Stellar's public servers directly. The statement travels in the part of the link after `#`, which browsers don't send to the web host. The name and the list of payments are never put on-chain.

### What it checks

| Check | What it catches |
|---|---|
| Statement | Edited, cancelled or expired statements, and ones the account's owner never published |
| Payments | Payments that don't exist, failed, went to someone else, or fall outside the period |
| Token | Lookalikes. Anyone can issue a token called USDC, so the issuer has to be Circle |
| Direct loop | The freelancer sent the payer 10% or more of what the payer paid them, more than 5 XLM, or any other token. Claimable balances count too |
| One-step loop | The same, but through one other account. Small amounts by different routes are added up |
| Payer origin | The freelancer created the payer's account |
| Confirmation | Payers who haven't confirmed, or whose confirmation doesn't cover every payment |
| Left out | Other USDC or EURC received in the same period but not listed |

Loop checks look back 90 days before the period, and forward to the moment of reading. A check that can't finish says "Not fully checked". It never counts as a pass.

### What it can't see

- Money that went through an exchange. Exchanges mix everyone's money, so the trail stops there.
  A loop through an account that looks like an exchange shows as "Not fully checked".
- Longer loops, through two or more accounts.
- Money sent back more than 90 days before the period.
- Value passed back in other ways, such as a trade at a made-up price.
- Agreements or cash outside Stellar.
- Who really controls an account. A payer could be a friend, or the same person.

So the best result is "No warning signs found", never "genuine".

## On testnet

- **Contract:** [`CCZQQUJ6QC5I4FOAC4EYWB5H6QLSWP7SKTVXGBJCXIB2Z2B4ENWTH3L7`](https://stellar.expert/explorer/testnet/contract/CCZQQUJ6QC5I4FOAC4EYWB5H6QLSWP7SKTVXGBJCXIB2Z2B4ENWTH3L7)
- **Deployment:** [`6b911b60…`](https://stellar.expert/explorer/testnet/tx/6b911b604ea0763ab83917c46dab81dfd377861dceeb872d1bd454b676226ad2)
- **Wasm hash:** `b04d4aaaf57b9716d3ce437cebf9b6c80261055652609773a00a1a7d4b246da1`
- **Honest sample**
  - Client A pays 40 USDC: [`f283e4ff…`](https://stellar.expert/explorer/testnet/tx/f283e4ffd4eb465042e01f095ff994fea1fb8f3e023d18647d5e5c0e6ce2ab93)
  - Client B pays 25 USDC: [`4391475a…`](https://stellar.expert/explorer/testnet/tx/4391475a5a66b4367b06fdfcef047f765b23738643ae8cb88f4938d74187c127)
  - Client A pays 35 USDC: [`5c79ae98…`](https://stellar.expert/explorer/testnet/tx/5c79ae981ff4ab840be99555dcbcde96332765f92dec48a37074125d155127d0)
  - Payer 1 confirms: [`fba0a435…`](https://stellar.expert/explorer/testnet/tx/fba0a4351167c6209a81abcf40eed575d2ff4c3914609d5a6c663cea18fb1bce)
  - Payer 2 confirms: [`ab6dfa37…`](https://stellar.expert/explorer/testnet/tx/ab6dfa37f98c5488c5ecd6057ec8767f4a64f83378a9ab55b84b49672ccc62a8)
  - Statement published: [`db6a3293…`](https://stellar.expert/explorer/testnet/tx/db6a3293f8e4a82614a28ce43800105fdf452463033b11295de6b0511ced2203)
- **Looped sample**
  - Freelancer sends 50 USDC to a middle account: [`3a900d1b…`](https://stellar.expert/explorer/testnet/tx/3a900d1ba3ff65be22e15fff99fa53c87c6d4881e2f353db16db74b095b19033)
  - Middle account sends 50 USDC to the client: [`74c06fda…`](https://stellar.expert/explorer/testnet/tx/74c06fda460ddb616bbd56357616457b215fb513ef163573afe158573b49aa1b)
  - Client pays the freelancer 48 USDC: [`b990cb6b…`](https://stellar.expert/explorer/testnet/tx/b990cb6b4444778a5c399e967a270d83008fa0b9b918a7938eabc6e7d23d2b1f)
  - Payer 1 confirms: [`4355ff39…`](https://stellar.expert/explorer/testnet/tx/4355ff39a77014500219aa8c77bde9d2e75a1a5a635b3d37e8f313547109d28e)
  - Statement published: [`d970e7cf…`](https://stellar.expert/explorer/testnet/tx/d970e7cff740127f69506b944c09594867fd18f5b1d31a16c8b4ceef06d5ec95)
- **Lookalike sample**
  - Someone issues their own token named USDC: [`9937057b…`](https://stellar.expert/explorer/testnet/tx/9937057bb7a4e5ada65bb33044979513fa565265829a373fc155ec27c95c32cb)
  - Client pays 100 of it: [`f96d7164…`](https://stellar.expert/explorer/testnet/tx/f96d716407695b972ecc411596ba33037b5dff352f7d3797e93f736e80bb5516)
  - Payer 1 confirms: [`b120dea6…`](https://stellar.expert/explorer/testnet/tx/b120dea6c5d53d1b648da0073f386091b12998ac71d318c17a3c44082e265a7c)
  - Statement published: [`a99dd161…`](https://stellar.expert/explorer/testnet/tx/a99dd1618bd5d436e44f5bb84c7d55a2ae454533eda07f84385ddcbf0f5efdbf)

All sample payments are from December 2026, because testnet history can't be backdated.

## The code

| Folder | What's in it |
|---|---|
| `contracts/paidtrail` | The Soroban contract: confirmations and statement fingerprints. No admin, no upgrades, holds no money |
| `packages/core` | The statement format and every check. No network code, so each rule is tested directly |
| `packages/stellar` | Reads payments from Horizon, and reads and writes the contract |
| `app` | The website |
| `scripts` | The demo, which is also the end-to-end test |

To build and deploy your own copy of the contract, use [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.1 and put the new address in `packages/stellar/src/config.ts`:

```sh
stellar contract build
stellar contract deploy --wasm target/wasm32v1-none/release/paidtrail.wasm --source-account <name> --network testnet
```

## Unfinished

- Publishing and confirming work on testnet only. Mainnet is read-only.
- Smart-contract wallets (addresses starting with C) can't publish or confirm. Payments from them are shown, but their history isn't checked.
- Claimable balances aren't counted as income.
- The contract hasn't been audited.
- Confirming, publishing and cancelling were tested on testnet with generated keys. The wallet picker opens, but signing hasn't been tried with each wallet in it.
- Stellar's public server keeps about a year of mainnet history. A period starting more than about nine months ago shows as "Not fully checked".
- Very busy accounts take a minute or two to check, and only their newest 5,000 operations are read.
- Anyone could copy this site and make a version that always passes. Readers should check the web address.

## Related projects

[Payslip](https://github.com/34m0r/payslip), [Drip](https://github.com/zkzora/Drip-Stellar-ZK) and [ProofPass](https://github.com/Toji254/zkproof) prove income on Stellar with zero-knowledge proofs. They hide the amounts, which Paidtrail doesn't, so they protect privacy better. Paidtrail works on payments you've already received from any ordinary account, and looks for signs that the income was faked.

## Licence

[MIT](LICENSE)
