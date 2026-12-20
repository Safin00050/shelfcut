# Shelfcut

Verified digital store price history and real-vs-fake discount checker powered by **Primus Labs zkTLS** (`@primuslabs/zktls-core-sdk`).

## Why Shelfcut

Online storefronts often raise a product's claimed "original price" shortly before a sale so a routine price looks like a steep discount. Standard price trackers store unverified history on a central server.

Shelfcut verifies live prices directly from official public storefront HTTPS APIs (**Steam Store**, **GOG Store**, and **Apple App Store**) through Primus `proxytls`, checks the ECDSA attestor signature against `PADO_ADDRESS`, seals every snapshot into tamper-proof history, and compares each new sale against prior verified prices to flag inflated anchors and fake discounts.

## How It Works

1. **Observe:** Fetches the store's live HTTPS price JSON (`initial`, `final`, `discount_percent`, `currency`) through Primus Labs `proxytls`.
2. **Verify:** Recovers the ECDSA signer against Primus `PADO_ADDRESS` (`0x5Ed3176045F68617B0958a61ac1868875C98C14d`) and validates exact store URL, HTTP GET method, JSONPath extractors, signed prices, `checkHash`, and recipient binding.
3. **Compare:** Audits the advertised discount against prior Primus-verified snapshots for the same product and region, classifying each check as **All-Time Low**, **Real Discount**, **Fake / Inflated Sale**, **Inflated Original Price**, **Price Increased**, or **Regular Price**.
4. **Record:** Seals the snapshot with a v2 SHA-256 digest and anti-replay protection into Vercel Blob, Upstash Redis, or local `.data/` storage.

## Supported Storefronts

- **Steam Store** (`store.steampowered.com/api/appdetails`) with live game search and US / UK / EU / JP regional price checks.
- **GOG Store** (`api.gog.com/products/:id/prices`) with US / UK / EU regional price checks.
- **Apple App Store** (`itunes.apple.com/lookup`) with live paid app search across US / UK / EU / JP.

## Running Locally

```bash
npm install --ignore-scripts
cp .env.example .env
# Add PRIMUS_APP_ID and PRIMUS_APP_SECRET from https://dev.primuslabs.xyz/
npm start
```

Open `http://127.0.0.1:4321`.

## Tests & Verification

```bash
npm test          # Unit, verdict engine, tamper, replay, and PoW tests
npm run verify    # Real live Primus zkTLS (proxytls) verification against Steam API
```

## Powered by Primus Labs

Built with [`@primuslabs/zktls-core-sdk`](https://github.com/primus-labs).
