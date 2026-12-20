<p align="center">
  <a href="https://shelfcut.vercel.app">
    <img src="./docs/shelfcut-banner.svg" alt="Shelfcut animated banner powered by Primus Labs zkTLS" width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://shelfcut.vercel.app"><img src="https://img.shields.io/badge/Live_Demo-shelfcut.vercel.app-F04E1F?style=for-the-badge" alt="Live Demo" /></a>
  <img src="https://img.shields.io/badge/Primus_zkTLS-v0.3.9_(WASM)-131B2E?style=for-the-badge" alt="Primus zkTLS v0.3.9" />
  <img src="https://img.shields.io/badge/Storage-Vercel_Blob-1C2B48?style=for-the-badge" alt="Vercel Blob Storage" />
  <img src="https://img.shields.io/badge/Tests-12%2F12_Passing-059669?style=for-the-badge" alt="12/12 Tests Passing" />
</p>

---

## Live Application

- **Production URL:** [https://shelfcut.vercel.app](https://shelfcut.vercel.app)
- **Primus Integration:** Live `@primuslabs/zktls-core-sdk` (`v0.3.9`, `WASM · proxytls`)
- **Persistence:** Private Vercel Blob storage (durable across deployments and cold starts)

Open any featured product or search Steam, GOG, or Apple App Store directly in the live app, click **Verify Price with Primus**, and inspect the recovered `PADO_ADDRESS` ECDSA signature plus all 7 verification checks.

<p align="center">
  <a href="https://shelfcut.vercel.app">
    <img src="./docs/shelfcut-live.png" alt="Shelfcut live production interface verifying Cyberpunk 2077 on Steam with Primus zkTLS" width="100%" />
  </a>
</p>

## How Shelfcut Works

Digital storefronts regularly mark up a product's displayed original price shortly before a promotion so a normal price appears as a steep percentage discount. Regular price trackers rely on unverified scraping stored in a central database where neither the shopper nor a third party can prove what the storefront actually returned over HTTPS at that timestamp.

Shelfcut replaces trust-me price logs with cryptographic HTTPS proofs built on **Primus Labs zkTLS**:

<p align="center">
  <img src="./docs/shelfcut-flow.svg" alt="Shelfcut four-stage Primus zkTLS verification pipeline" width="100%" />
</p>

1. **Observe:** Fetches live product pricing directly from official storefront JSON APIs through Primus Labs `proxytls`.
2. **Verify:** Recovers the ECDSA attestor signature against Primus `PADO_ADDRESS` (`0x5Ed3176045F68617B0958a61ac1868875C98C14d`) and checks the exact store URL, HTTP `GET` method, JSONPath extractors, signed price values, `checkHash`, and recipient binding.
3. **Compare:** Audits the advertised discount against earlier Primus-verified snapshots for the same product and region to separate genuine drops and all-time lows from inflated anchors and fake sales.
4. **Record:** Seals the verified snapshot into a re-verifiable v2 SHA-256 receipt with anti-replay enforcement and stores it durably in Vercel Blob.

## Supported Storefronts & JSONPath Extractors

| Storefront | Live Search & Lookup Endpoint | Regions | Primus JSONPath Resolvers |
| :--- | :--- | :--- | :--- |
| **Steam Store** | `store.steampowered.com/api/appdetails` | US, UK, EU (DE), JP | `$.{id}.data.price_overview.initial`, `final`, `discount_percent`, `currency` |
| **GOG Store** | `api.gog.com/products/{id}/prices` | US, UK, EU (DE) | `$._embedded.prices[0].basePrice`, `finalPrice`, `currency.code` |
| **Apple App Store** | `itunes.apple.com/lookup` | US, UK, EU (DE), JP | `$.results[0]` (`price`, `currency`, `trackName`) |

Every storefront supports live search from the top bar, multi-region currency comparison (`US / UK / EU / JP`), and interactive SVG price history charts.

## Real vs Fake Discount Classification

Each fresh Primus-verified price check is evaluated by `lib/verdict.mjs` against prior Primus-verified snapshots for the same product and region:

| Verdict Code | Badge | Rule |
| :--- | :--- | :--- |
| `ALL_TIME_LOW` | All-Time Low | Verified final price is strictly lower than the historical verified low. |
| `REAL_DROP` | Real Discount / Verified Live Sale | Genuine discount below the verified baseline without MSRP inflation. |
| `FAKE_DISCOUNT` | Fake / Inflated Sale | Store advertises a discount, yet the checkout price is at or above the verified regular baseline (or runs as a perpetual 7+ day fake sale). |
| `INFLATED_ANCHOR` | Inflated Original Price | Displayed original price jumped 8%+ above prior verified MSRP, overstating the real saving by 10+ percentage points. |
| `PRICE_HIKE` | Price Increased | Regular price rose more than 1.5% above the previous verified snapshot. |
| `BASELINE_RECORDED` | Baseline Recorded | First verified price observation recorded for future sale audits. |
| `REGULAR_PRICE` | Regular Price | Matches the verified regular baseline with no active discount. |

The interface also includes an interactive **Fake Discount Reality Checker** so anyone can test inflated anchor and fake sale scenarios against the live audit logic without spending Primus quota.

## Security & Quota Protections

- **Fail-Closed Verification (`lib/proof.mjs`):** Rejects proofs if ECDSA recovery does not match `PADO_ADDRESS`, if the attested URL/method/JSONPath diverges from the requested storefront spec, if `checkHash` fails to match the submitted request metadata, or if signed values were modified.
- **v2 Receipt Seal & Anti-Replay (`lib/snapshots.mjs`):** Every saved snapshot binds product identity, observed prices, verdict, and attestation digest into a SHA-256 `snapshotDigest`. Replaying an already consumed attestation digest is rejected.
- **Standalone Proof Re-Verification (`POST /api/proof/verify`):** Any reviewer can paste a raw snapshot or Primus attestation JSON payload and re-run all cryptographic checks independently.
- **PoW & Rate-Limit Quota Guard (`lib/quota.mjs`):** Live Primus checks require a single-use browser SHA-256 Proof-of-Work token (`POST /api/auth/pow`), per-IP cooldown (15s), per-IP hourly/daily caps (3/day guest, 6/day verified wallet/OAuth), and a global daily ceiling (25/day). Failed upstream store fetches refund consumed quota cleanly, and unattested Live Preview checks stay ephemeral so Vercel Blob stores only Primus-signed history.
- **Identity Support:** EIP-6963 Web3 wallet sign-in (`Bitget`, `MetaMask`, `Rabby` via `personal_sign` nonce verification), Google / X / Discord sign-in (with OAuth 2.0 callback routes ready for live credentials), plus a Demo Name sign-in mode with instant Sign Out.

## Architecture & Project Structure

```text
shelfcut/
├── api/index.mjs        # Vercel serverless entrypoint
├── server.mjs           # Node HTTP server & static asset handler
├── lib/
│   ├── app.mjs          # REST API routes, OAuth/wallet auth, session handling
│   ├── catalog.mjs      # Steam, GOG, and Apple App Store live feeds & specs
│   ├── proof.mjs        # Primus zkTLS Core SDK client & 9-point verifier
│   ├── verdict.mjs      # Real-vs-fake discount audit engine
│   ├── snapshots.mjs    # v2 SHA-256 snapshot sealing & anti-replay logic
│   ├── store.mjs        # Upstash Redis / Vercel Blob / local JSON persistence
│   ├── quota.mjs        # Browser SHA-256 PoW & rate-limit guards
│   └── env.mjs          # Local .env loader
├── public/
│   ├── index.html       # Main storefront explorer, chart & proof inspector UI
│   ├── app.js           # Client state, PoW solver, SVG history chart, canvas FX
│   ├── styles.css       # Maritime Navy masthead & clean studio card layout
│   ├── shelfcut-logo.png
│   └── primus-badge.png
├── scripts/
│   ├── test.mjs         # 12 unit, verdict, tamper, replay, PoW, and auth tests
│   └── verify.mjs       # Live Primus proxytls integration check against Steam
├── docs/
│   ├── shelfcut-banner.svg
│   ├── shelfcut-flow.svg
│   └── shelfcut-live.png
└── vercel.json          # Vercel Node runtime & WASM bundle configuration
```

## HTTP API Reference

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Primus SDK readiness, active App ID preview, storage backend, and stats |
| `GET` | `/api/catalog/featured` | Featured products with live prices and latest verified status |
| `GET` | `/api/catalog/search?store=...&q=...` | Live catalog search across Steam, GOG, and Apple App Store |
| `GET` | `/api/compare-regions?store=...&id=...` | Live regional pricing across US, UK, EU, and JP |
| `POST` | `/api/auth/pow` | Issues a single-use SHA-256 Proof-of-Work challenge for `/api/check` |
| `POST` | `/api/check` | Runs a live Primus `proxytls` price check, audits the discount, and seals history |
| `GET` | `/api/snapshots` | Lists stored verified price snapshots (filterable by product or region) |
| `GET` | `/api/snapshots/:id/verify` | Re-runs all cryptographic and semantic checks on a saved snapshot |
| `POST` | `/api/proof/verify` | Verifies any standalone pasted Primus attestation or snapshot JSON |
| `POST` | `/api/auth/nonce` & `/api/login/wallet` | EIP-6963 `personal_sign` wallet authentication |
| `POST` | `/api/login` & `/api/logout` | Demo Name / social profile sign-in and session sign-out |

## Local Development & Verification

```bash
git clone https://github.com/Safin00050/shelfcut.git
cd shelfcut
npm install --ignore-scripts
cp .env.example .env
```

Add your Primus credentials from [Primus Developer Hub](https://dev.primuslabs.xyz/) into `.env`:

```env
PRIMUS_APP_ID=0x...
PRIMUS_APP_SECRET=0x...
PRIMUS_ALGORITHM_TYPE=proxytls
```

Run the test suite, live Primus check, or local server:

```bash
npm test          # Runs 12 unit, verdict, tamper, anti-replay, PoW, and auth tests
npm run verify    # Executes a live Primus proxytls proof against Steam Store
npm start         # Starts Shelfcut locally at http://127.0.0.1:4321
```

## Primus Labs References

- [Primus Developer Hub](https://dev.primuslabs.xyz/)
- [Primus Documentation](https://docs.primuslabs.xyz/)
- [Primus GitHub](https://github.com/primus-labs)
- [Primus X](https://x.com/primus_labs)
- [Primus Discord](https://discord.com/invite/pdrNxRrApX)

---

<p align="center">
  <img src="./public/primus-badge.png" alt="Primus Labs" width="22" height="22" align="absmiddle" />
  &nbsp;<strong>Powered by Primus Labs</strong>
</p>
