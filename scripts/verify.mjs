import assert from 'node:assert/strict';
import { loadLocalEnv } from '../lib/env.mjs';
import {
  computeCheckInputHash,
  loadPriceProof,
  PADO_ADDRESS,
  verifyAttestationSemantics,
  verifyPriceProof
} from '../lib/proof.mjs';

loadLocalEnv();

console.log('Testing live Primus Labs zkTLS (proxytls) against Steam Store API (Cyberpunk 2077, US)...');
const checkHash = computeCheckInputHash({
  store: 'steam',
  externalId: '1091500',
  region: 'us',
  author: 'verify-cli'
});

const t0 = Date.now();
const proof = await loadPriceProof({
  store: 'steam',
  externalId: '1091500',
  region: 'us',
  mode: 'primus',
  algorithmType: 'proxytls',
  checkHash
});
const elapsed = Date.now() - t0;

assert.equal(proof.ok, true, `Expected live proof ok=true, got: ${proof.reason}`);
assert.equal(proof.source, 'primus-live');
assert.equal(proof.attested, true);
assert.equal(proof.recoveredSigner.toLowerCase(), PADO_ADDRESS.toLowerCase());

const verifyRes = await verifyPriceProof(proof, { checkHash });
assert.equal(verifyRes.ok, true, `verifyPriceProof failed: ${verifyRes.reason}`);
assert.equal(verifyRes.attested, true);

// Confirm tampering fails verification immediately
const tamperedAtt = JSON.parse(JSON.stringify(proof.attestation));
tamperedAtt.data = JSON.stringify({ initial: 5999, final: 100, discountPercent: 98, currency: 'USD' });
const tamperCheck = await verifyAttestationSemantics(tamperedAtt, {
  store: 'steam',
  externalId: '1091500',
  region: 'us',
  checkHash
});
assert.equal(tamperCheck.valid, false, 'Tampered attestation MUST fail ECDSA verification');

console.log(`PASS  Live Primus zkTLS proof succeeded in ${elapsed}ms`);
console.log(`      Product: Steam #1091500 (US) -> ${proof.finalPrice} ${proof.currency} (MSRP ${proof.initialPrice} ${proof.currency}, -${proof.discountPercent}%)`);
console.log(`      ECDSA Signer: ${proof.recoveredSigner}`);
console.log(`      Tampered attestation rejected: ${tamperCheck.reason}`);
process.exit(0);
