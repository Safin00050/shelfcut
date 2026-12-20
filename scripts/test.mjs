import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelfcut-test-'));
process.env.SHELFCUT_DATA_DIR = tmpDir;
process.env.SHELFCUT_DISABLE_BLOB = 'true';

const { buildStoreFeedSpec, validateProductRef, parseGogPriceString } = await import('../lib/catalog.mjs');
const { evaluateDiscountVerdict } = await import('../lib/verdict.mjs');
const { computeSnapshotDigest, recordPriceSnapshot, verifySnapshotById } = await import('../lib/snapshots.mjs');
const { claimAttestationDigest } = await import('../lib/store.mjs');
const { issuePowChallenge, verifyPowSolution } = await import('../lib/quota.mjs');
const { verifyPrimusSignatureOffline } = await import('../lib/proof.mjs');

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  PASS  ${name}`);
  passed += 1;
}

console.log('Running Shelfcut unit & security tests...');

await test('Catalog feed spec builds exact Steam, GOG, and App Store JSONPath rules', () => {
  const steam = buildStoreFeedSpec('steam', '1091500', 'us');
  assert.equal(steam.url, 'https://store.steampowered.com/api/appdetails?appids=1091500&cc=us&filters=price_overview');
  assert.equal(steam.responseResolves.length, 4);

  const gog = buildStoreFeedSpec('gog', '1207658924', 'gb');
  assert.equal(gog.url, 'https://api.gog.com/products/1207658924/prices?countryCode=GB&currency=GBP');
  assert.equal(parseGogPriceString('999 USD'), 9.99);

  const app = buildStoreFeedSpec('appstore', '425073498', 'us');
  assert.equal(app.url, 'https://itunes.apple.com/lookup?id=425073498&country=us');
  assert.equal(app.responseResolves.length, 1);
  assert.equal(app.responseResolves[0].keyName, 'lookupPayload');

  assert.equal(validateProductRef('unknown', '123').ok, false);
  assert.equal(validateProductRef('steam', 'abc').ok, false);
});

await test('Discount engine flags FAKE_DISCOUNT when claimed sale is not cheaper than verified history', () => {
  const history = [
    { finalPrice: 29.99, initialPrice: 29.99, observedAt: 1700000000 },
    { finalPrice: 29.99, initialPrice: 29.99, observedAt: 1700100000 }
  ];
  const verdict = evaluateDiscountVerdict({
    initialPrice: 59.99,
    finalPrice: 29.99,
    discountPercent: 50,
    currency: 'USD',
    priorSnapshots: history
  });
  assert.equal(verdict.code, 'FAKE_DISCOUNT');
  assert.equal(verdict.tone, 'danger');
});

await test('Discount engine flags INFLATED_ANCHOR when MSRP jumps above prior baseline', () => {
  const history = [
    { finalPrice: 40.0, initialPrice: 40.0, observedAt: 1700000000 },
    { finalPrice: 40.0, initialPrice: 40.0, observedAt: 1700100000 }
  ];
  const verdict = evaluateDiscountVerdict({
    initialPrice: 60.0,
    finalPrice: 33.0,
    discountPercent: 45,
    currency: 'USD',
    priorSnapshots: history
  });
  assert.equal(verdict.code, 'INFLATED_ANCHOR');
  assert.equal(verdict.tone, 'warning');
});

await test('Discount engine detects ALL_TIME_LOW on genuine new verified low', () => {
  const history = [
    { finalPrice: 59.99, initialPrice: 59.99, observedAt: 1700000000 },
    { finalPrice: 29.99, initialPrice: 59.99, observedAt: 1700100000 }
  ];
  const verdict = evaluateDiscountVerdict({
    initialPrice: 59.99,
    finalPrice: 17.99,
    discountPercent: 70,
    currency: 'USD',
    priorSnapshots: history
  });
  assert.equal(verdict.code, 'ALL_TIME_LOW');
  assert.equal(verdict.tone, 'emerald');
});

await test('Checking the same ongoing real sale twice does not falsely trigger FAKE_DISCOUNT', () => {
  const history = [
    { finalPrice: 17.99, initialPrice: 59.99, discountPercent: 70, observedAt: 1797786700 }
  ];
  const verdict = evaluateDiscountVerdict({
    initialPrice: 59.99,
    finalPrice: 17.99,
    discountPercent: 70,
    currency: 'USD',
    priorSnapshots: history
  });
  assert.equal(verdict.code, 'REAL_DROP');
  assert.equal(verdict.tone, 'emerald');
  assert.equal(Math.round(verdict.trueSavingVsBaselinePct), 70);
});

await test('Perpetual always-on-sale spanning 7+ days flags FAKE_DISCOUNT', () => {
  const history = [
    { finalPrice: 29.99, initialPrice: 59.99, discountPercent: 50, observedAt: 1700000000 },
    { finalPrice: 29.99, initialPrice: 59.99, discountPercent: 50, observedAt: 1700400000 },
    { finalPrice: 29.99, initialPrice: 59.99, discountPercent: 50, observedAt: 1700700000 }
  ];
  const verdict = evaluateDiscountVerdict({
    initialPrice: 59.99,
    finalPrice: 29.99,
    discountPercent: 50,
    currency: 'USD',
    priorSnapshots: history
  });
  assert.equal(verdict.code, 'FAKE_DISCOUNT');
  assert.equal(verdict.tone, 'danger');
});

await test('Snapshot SHA-256 seal detects post-save price tampering', async () => {
  const snap = await recordPriceSnapshot({
    proof: {
      ok: true,
      store: 'steam',
      storeLabel: 'Steam Store',
      externalId: '1091500',
      productKey: 'steam:1091500',
      region: 'us',
      regionLabel: 'United States',
      storeUrlApi: 'https://store.steampowered.com/api/appdetails?appids=1091500&cc=us&filters=price_overview',
      initialPrice: 59.99,
      finalPrice: 17.99,
      discountPercent: 70,
      currency: 'USD',
      observedAt: Math.floor(Date.now() / 1000),
      observedIso: new Date().toISOString(),
      source: 'live-preview',
      attested: false,
      evidenceDigest: 'abcd1234',
      attestation: null
    },
    productMeta: { title: 'Cyberpunk 2077', publisher: 'CD PROJEKT RED' },
    author: 'tester'
  });

  const okVerify = await verifySnapshotById(snap.id);
  assert.equal(okVerify.verified, true);

  const tampered = { ...snap, finalPrice: 1.99 };
  assert.notEqual(computeSnapshotDigest(tampered), snap.snapshotDigest);
});

await test('Attestation anti-replay blocks reusing the same digest twice', async () => {
  const digest = crypto.randomBytes(16).toString('hex');
  assert.equal(await claimAttestationDigest(digest), true);
  assert.equal(await claimAttestationDigest(digest), false);
});

await test('Browser PoW challenge accepts valid solution and rejects invalid answer', () => {
  const ch = issuePowChallenge('test-ip-hash', 'secret-1');
  let ans = null;
  for (let i = 0; i < 100000; i++) {
    const h = crypto.createHash('sha256').update(`${ch.token}:${i}`).digest('hex');
    if (h.startsWith(ch.prefix)) {
      ans = String(i);
      break;
    }
  }
  assert.ok(ans !== null);
  assert.equal(verifyPowSolution({ token: ch.token, answer: ans, ipHash: 'test-ip-hash', fallbackSecret: 'secret-1' }).valid, true);
  assert.equal(verifyPowSolution({ token: ch.token, answer: 'wrong', ipHash: 'test-ip-hash', fallbackSecret: 'secret-1' }).valid, false);
});

await test('Fail-closed Primus verifier rejects forged or malformed attestations', async () => {
  const res = await verifyPrimusSignatureOffline({
    recipient: '0x0000000000000000000000000000000000000000',
    request: { url: 'https://store.steampowered.com/api/appdetails?appids=1091500&cc=us&filters=price_overview', method: 'GET' },
    reponseResolve: [{ keyName: 'final', parsePath: '$.1091500.data.price_overview.final' }],
    attestors: [{ attestorAddr: '0x5Ed3176045F68617B0958a61ac1868875C98C14d' }],
    signatures: ['0x' + '11'.repeat(65)]
  });
  assert.equal(res.valid, false);
});

await test('PoW nonce replay is blocked after single use', async () => {
  const ch = issuePowChallenge('replay-ip', 'secret-2');
  let ans = null;
  for (let i = 0; i < 100000; i++) {
    const h = crypto.createHash('sha256').update(`${ch.token}:${i}`).digest('hex');
    if (h.startsWith(ch.prefix)) {
      ans = String(i);
      break;
    }
  }
  const ok = verifyPowSolution({ token: ch.token, answer: ans, ipHash: 'replay-ip', fallbackSecret: 'secret-2' });
  assert.equal(ok.valid, true);
  assert.ok(ok.nonce);
  assert.equal(await claimAttestationDigest(`pow_${ok.nonce}`), true);
  assert.equal(await claimAttestationDigest(`pow_${ok.nonce}`), false);
});

await test('Demo name login sets verifiedAuth=false and logout clears session cleanly', async () => {
  const { handleApiRequest } = await import('../lib/app.mjs');
  const mockRes = () => {
    const out = { status: 0, headers: {}, body: '' };
    return {
      out,
      setHeader(k, v) { out.headers[k.toLowerCase()] = v; },
      writeHead(code, h = {}) {
        out.status = code;
        for (const [k, v] of Object.entries(h)) out.headers[k.toLowerCase()] = v;
      },
      end(chunk = '') { out.body += chunk; }
    };
  };

  const loginRes = mockRes();
  await handleApiRequest(
    { method: 'POST', url: '/api/login', headers: { host: 'localhost' }, body: { name: 'Safin', provider: 'demo' } },
    loginRes
  );
  assert.equal(loginRes.out.status, 200);
  const loginData = JSON.parse(loginRes.out.body);
  assert.equal(loginData.ok, true);
  assert.equal(loginData.name, 'Safin');
  assert.equal(loginData.authType, 'demo');
  assert.equal(loginData.verifiedAuth, false);

  const cookie = String(loginRes.out.headers['set-cookie'] || '').split(';')[0];
  assert.ok(cookie.startsWith('sc_sid='));

  const meRes = mockRes();
  await handleApiRequest({ method: 'GET', url: '/api/me', headers: { host: 'localhost', cookie } }, meRes);
  const meData = JSON.parse(meRes.out.body);
  assert.equal(meData.loggedIn, true);
  assert.equal(meData.name, 'Safin');
  assert.equal(meData.verifiedAuth, false);

  const outRes = mockRes();
  await handleApiRequest({ method: 'POST', url: '/api/logout', headers: { host: 'localhost', cookie } }, outRes);
  assert.equal(outRes.out.status, 200);
  assert.ok(String(outRes.out.headers['set-cookie'] || '').includes('Max-Age=0'));
});

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(`\nAll ${passed} Shelfcut tests passed.`);
