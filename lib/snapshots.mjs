import crypto from 'node:crypto';
import {
  computeCheckInputHash,
  normalizeWalletAddress,
  PADO_ADDRESS,
  sha256Hex,
  verifyAttestationSemantics,
  ZERO_ADDRESS
} from './proof.mjs';
import {
  claimAttestationDigest,
  getStoredSnapshotById,
  listStoredSnapshots,
  saveStoredSnapshot
} from './store.mjs';
import { evaluateDiscountVerdict } from './verdict.mjs';

export function computeSnapshotDigest(snapshot) {
  return sha256Hex({
    version: 2,
    id: snapshot.id,
    productKey: snapshot.productKey,
    store: snapshot.store,
    externalId: snapshot.externalId,
    region: snapshot.region,
    title: snapshot.title,
    initialPrice: snapshot.initialPrice,
    finalPrice: snapshot.finalPrice,
    discountPercent: snapshot.discountPercent,
    currency: snapshot.currency,
    observedAt: snapshot.observedAt,
    source: snapshot.source,
    evidenceDigest: snapshot.evidenceDigest,
    verdictCode: snapshot.verdict?.code || 'BASELINE_RECORDED',
    author: snapshot.author,
    authorAddress: normalizeWalletAddress(snapshot.authorAddress)
  });
}

export async function listSnapshots({ productKey, region, limit = 200 } = {}) {
  const all = await listStoredSnapshots(limit);
  return all.filter((s) => {
    if (productKey && s.productKey !== productKey) return false;
    if (region && s.region !== region) return false;
    return true;
  });
}

export async function recordPriceSnapshot({
  proof,
  productMeta,
  author = 'guest',
  authorAddress = ZERO_ADDRESS,
  checkHash = ''
}) {
  const normalizedAddr = normalizeWalletAddress(authorAddress);
  const prior = await listSnapshots({
    productKey: proof.productKey,
    region: proof.region,
    limit: 200
  });

  // For live Primus attestations, prevent replaying the exact same signed envelope twice
  if (proof.source === 'primus-live' && proof.evidenceDigest) {
    const claimed = await claimAttestationDigest(proof.evidenceDigest);
    if (!claimed) {
      const err = new Error('This Primus attestation digest has already been recorded (replay blocked).');
      err.statusCode = 409;
      throw err;
    }
  }

  const attestedPrior = prior.filter((s) => s.source === 'primus-live' && s.attested);
  const verdictHistory = proof.source === 'primus-live'
    ? attestedPrior
    : (attestedPrior.length ? attestedPrior : prior);

  const verdict = evaluateDiscountVerdict({
    initialPrice: proof.initialPrice,
    finalPrice: proof.finalPrice,
    discountPercent: proof.discountPercent,
    currency: proof.currency,
    priorSnapshots: verdictHistory
  });

  const id = `sc_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const snapshot = {
    id,
    version: 2,
    productKey: proof.productKey,
    store: proof.store,
    storeLabel: proof.storeLabel,
    externalId: proof.externalId,
    region: proof.region,
    regionLabel: proof.regionLabel,
    title: productMeta?.title || proof.resolvedTitle || `${proof.storeLabel} #${proof.externalId}`,
    publisher: productMeta?.publisher || proof.storeLabel,
    category: productMeta?.category || 'Digital Store',
    coverUrl: productMeta?.coverUrl || '',
    storeUrl: productMeta?.storeUrl || '',
    storeUrlApi: proof.storeUrlApi,
    initialPrice: proof.initialPrice,
    finalPrice: proof.finalPrice,
    discountPercent: proof.discountPercent,
    currency: proof.currency,
    observedAt: proof.observedAt,
    observedIso: proof.observedIso,
    recordedAt: Math.floor(Date.now() / 1000),
    source: proof.source,
    algorithmType: proof.algorithmType || null,
    attested: Boolean(proof.attested),
    recoveredSigner: proof.recoveredSigner || null,
    verifierAddress: proof.attested ? PADO_ADDRESS : null,
    author: String(author || 'guest'),
    authorAddress: normalizedAddr,
    checkHash: checkHash || computeCheckInputHash({
      store: proof.store,
      externalId: proof.externalId,
      region: proof.region,
      author,
      authorAddress: normalizedAddr
    }),
    evidenceDigest: proof.evidenceDigest,
    verdict,
    attestation: proof.attestation || null
  };

  snapshot.snapshotDigest = computeSnapshotDigest(snapshot);
  await saveStoredSnapshot(snapshot);
  return snapshot;
}

export async function buildEphemeralPreviewSnapshot({
  proof,
  productMeta,
  author = 'guest',
  authorAddress = ZERO_ADDRESS,
  checkHash = ''
}) {
  const normalizedAddr = normalizeWalletAddress(authorAddress);
  const prior = await listSnapshots({
    productKey: proof.productKey,
    region: proof.region,
    limit: 200
  });
  const attestedPrior = prior.filter((s) => s.source === 'primus-live' && s.attested);
  const verdict = evaluateDiscountVerdict({
    initialPrice: proof.initialPrice,
    finalPrice: proof.finalPrice,
    discountPercent: proof.discountPercent,
    currency: proof.currency,
    priorSnapshots: attestedPrior.length ? attestedPrior : prior
  });

  const id = `preview_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const snapshot = {
    id,
    version: 2,
    persisted: false,
    productKey: proof.productKey,
    store: proof.store,
    storeLabel: proof.storeLabel,
    externalId: proof.externalId,
    region: proof.region,
    regionLabel: proof.regionLabel,
    title: productMeta?.title || proof.resolvedTitle || `${proof.storeLabel} #${proof.externalId}`,
    publisher: productMeta?.publisher || proof.storeLabel,
    category: productMeta?.category || 'Digital Store',
    coverUrl: productMeta?.coverUrl || '',
    storeUrl: productMeta?.storeUrl || '',
    storeUrlApi: proof.storeUrlApi,
    initialPrice: proof.initialPrice,
    finalPrice: proof.finalPrice,
    discountPercent: proof.discountPercent,
    currency: proof.currency,
    observedAt: proof.observedAt,
    observedIso: proof.observedIso,
    recordedAt: Math.floor(Date.now() / 1000),
    source: 'live-preview',
    algorithmType: null,
    attested: false,
    recoveredSigner: null,
    verifierAddress: null,
    author: String(author || 'guest'),
    authorAddress: normalizedAddr,
    checkHash: checkHash || computeCheckInputHash({
      store: proof.store,
      externalId: proof.externalId,
      region: proof.region,
      author,
      authorAddress: normalizedAddr
    }),
    evidenceDigest: proof.evidenceDigest,
    verdict,
    attestation: null
  };
  snapshot.snapshotDigest = computeSnapshotDigest(snapshot);
  return { snapshot, history: [...prior, snapshot] };
}

export async function verifySnapshotById(snapshotId) {
  const snap = await getStoredSnapshotById(snapshotId);
  if (!snap) return null;

  const expectedDigest = computeSnapshotDigest(snap);
  const sealIntact = snap.snapshotDigest === expectedDigest;
  const evidenceDigestIntact =
    snap.source !== 'primus-live' ||
    (Boolean(snap.attestation) && sha256Hex(snap.attestation) === snap.evidenceDigest);

  let primusCheck = {
    valid: false,
    reason: snap.source === 'primus-live' ? 'Missing Primus attestation' : 'Live Preview (unattested)',
    recoveredSigner: null,
    checks: {
      ecdsaSignature: false,
      attestorAddress: false,
      timestampValid: true,
      urlAndMethod: true,
      responseResolves: true,
      dataParse: true,
      recipientMatch: true,
      additionParamsBinding: false,
      priceMatch: true
    }
  };

  const expectedCheckHash = computeCheckInputHash({
    store: snap.store,
    externalId: snap.externalId,
    region: snap.region,
    author: snap.author,
    authorAddress: snap.authorAddress
  });
  const checkHashMatches = !snap.checkHash || snap.checkHash === expectedCheckHash;

  if (snap.source === 'primus-live' && snap.attestation) {
    primusCheck = await verifyAttestationSemantics(snap.attestation, {
      store: snap.store,
      externalId: snap.externalId,
      region: snap.region,
      finalPrice: snap.finalPrice,
      initialPrice: snap.initialPrice,
      observedAt: snap.observedAt,
      userAddress: snap.authorAddress,
      checkHash: expectedCheckHash
    });
  }

  const fullyVerified =
    sealIntact &&
    checkHashMatches &&
    evidenceDigestIntact &&
    (snap.source !== 'primus-live' || primusCheck.valid);

  return {
    ok: true,
    snapshotId: snap.id,
    productKey: snap.productKey,
    title: snap.title,
    source: snap.source,
    attested: snap.source === 'primus-live' && primusCheck.valid && checkHashMatches,
    verified: fullyVerified,
    recoveredSigner: primusCheck.recoveredSigner,
    expectedSigner: PADO_ADDRESS,
    reason: !sealIntact
      ? 'Snapshot SHA-256 seal mismatch (record tampered)'
      : !checkHashMatches
        ? 'Snapshot checkHash does not match bound product/author metadata'
        : !evidenceDigestIntact
          ? 'Evidence digest does not match attached Primus attestation'
          : snap.source === 'primus-live' && !primusCheck.valid
            ? primusCheck.reason
            : null,
    checks: {
      snapshotSeal: sealIntact,
      evidenceDigest: evidenceDigestIntact,
      ...primusCheck.checks
    }
  };
}
