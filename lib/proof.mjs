import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { ethers } from 'ethers';
import { loadLocalEnv } from './env.mjs';
import {
  buildStoreFeedSpec,
  parseGogPriceString,
  REGIONS,
  STORES
} from './catalog.mjs';

loadLocalEnv();

const require = createRequire(import.meta.url);

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
export const PADO_ADDRESS = '0x5Ed3176045F68617B0958a61ac1868875C98C14d';

let cachedSdkModule = null;
let sdkLoadError = null;
let cachedSdkUtils = null;
let cachedClient = null;
let cachedClientKey = '';
let initPromise = null;
let attestationQueue = Promise.resolve();
let cachedAppQuote = { fetchedAt: 0, value: null };

export function hasNativeAddon() {
  return fs.existsSync(
    path.join(
      process.cwd(),
      'node_modules/@primuslabs/zktls-core-sdk/build/Release/primus-zktls-native.node'
    )
  );
}

function getSdkUtils() {
  if (cachedSdkUtils) return cachedSdkUtils;
  try {
    cachedSdkUtils = require('@primuslabs/zktls-core-sdk/dist/utils.js');
    return cachedSdkUtils;
  } catch {
    return null;
  }
}

export function normalizeWalletAddress(address) {
  if (!address || typeof address !== 'string') return ZERO_ADDRESS;
  const trimmed = address.trim();
  if (!ethers.utils.isAddress(trimmed)) return ZERO_ADDRESS;
  return ethers.utils.getAddress(trimmed);
}

async function getSdkClass() {
  if (cachedSdkModule) return cachedSdkModule;
  if (sdkLoadError) return null;

  try {
    const mod = await import('@primuslabs/zktls-core-sdk');
    const PrimusCoreTLS = mod.PrimusCoreTLS || mod.default?.PrimusCoreTLS || mod.default;
    if (typeof PrimusCoreTLS !== 'function') {
      throw new Error('PrimusCoreTLS export not found in @primuslabs/zktls-core-sdk');
    }
    cachedSdkModule = PrimusCoreTLS;
    return cachedSdkModule;
  } catch (err) {
    sdkLoadError = err?.message || String(err);
    return null;
  }
}

async function getPrimusClient(appId, appSecret) {
  const PrimusCoreTLS = await getSdkClass();
  if (!PrimusCoreTLS) {
    throw new Error(`Primus SDK unavailable: ${sdkLoadError || 'unknown load error'}`);
  }

  const keyHash = crypto.createHash('sha256').update(`${appId}:${appSecret}`).digest('hex');
  if (cachedClient && cachedClientKey === keyHash) return cachedClient;
  if (initPromise && cachedClientKey === keyHash) return initPromise;

  cachedClientKey = keyHash;
  initPromise = (async () => {
    const zk = new PrimusCoreTLS();
    await zk.init(appId, appSecret, 'auto');
    cachedClient = zk;
    return zk;
  })().catch((err) => {
    cachedClient = null;
    cachedClientKey = '';
    initPromise = null;
    throw err;
  });

  return initPromise;
}

function enqueueAttestation(fn) {
  const run = attestationQueue.then(fn, fn);
  attestationQueue = run.catch(() => {});
  return run;
}

export function sha256Hex(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function computeCheckInputHash({ store, externalId, region, author, authorAddress }) {
  return sha256Hex({
    app: 'Shelfcut',
    store: String(store || ''),
    externalId: String(externalId || ''),
    region: String(region || 'us'),
    author: String(author || 'anonymous'),
    authorAddress: normalizeWalletAddress(authorAddress)
  });
}

export async function getPrimusQuotaLive(forceRefresh = false) {
  loadLocalEnv();
  const appId = (process.env.PRIMUS_APP_ID || '').trim();
  if (!appId) return null;
  const now = Date.now();
  if (!forceRefresh && cachedAppQuote.value && now - cachedAppQuote.fetchedAt < 45000) {
    return cachedAppQuote.value;
  }
  try {
    const apiMod = require('@primuslabs/zktls-core-sdk/dist/api/index.js');
    const res = await apiMod.getAppQuote({ appId });
    if (res?.rc === 0 && res?.result) {
      const value = {
        remainingQuota:
          res.result.remainingQuota !== undefined && res.result.remainingQuota !== null
            ? Number(res.result.remainingQuota)
            : null,
        expiryTime: res.result.expiryTime ?? null
      };
      cachedAppQuote = { fetchedAt: now, value };
      return value;
    }
  } catch {
    // Keep cached quote cleanly
  }
  return cachedAppQuote.value;
}

export async function getPrimusStatus() {
  loadLocalEnv();
  const PrimusCoreTLS = await getSdkClass();
  const appId = (process.env.PRIMUS_APP_ID || '').trim();
  const appSecret = (process.env.PRIMUS_APP_SECRET || '').trim();
  const nativeAvailable = hasNativeAddon();
  const algorithmType =
    process.env.PRIMUS_ALGORITHM_TYPE === 'mpctls' && nativeAvailable ? 'mpctls' : 'proxytls';

  return {
    sdkInstalled: Boolean(PrimusCoreTLS),
    sdkError: sdkLoadError,
    sdkVersion: '0.3.9',
    backend: nativeAvailable ? 'native' : 'wasm',
    mpctlsSupported: nativeAvailable || process.env.ALLOW_WASM_MPCTLS === 'true',
    credentialsConfigured: Boolean(appId && appSecret),
    appIdPreview: appId ? `${appId.slice(0, 6)}...${appId.slice(-4)}` : null,
    defaultAlgorithmType: algorithmType,
    readyForLive: Boolean(PrimusCoreTLS && appId && appSecret),
    padoVerifierAddress: PADO_ADDRESS,
    oauthProviders: {
      x: Boolean((process.env.X_CLIENT_ID || '').trim() && (process.env.X_CLIENT_SECRET || '').trim()),
      discord: Boolean((process.env.DISCORD_CLIENT_ID || '').trim() && (process.env.DISCORD_CLIENT_SECRET || '').trim()),
      gmail: Boolean((process.env.GOOGLE_CLIENT_ID || '').trim() && (process.env.GOOGLE_CLIENT_SECRET || '').trim())
    },
    stores: Object.values(STORES),
    regions: Object.values(REGIONS)
  };
}

function normalizeAttestationData(rawData) {
  if (rawData && typeof rawData === 'object') return rawData;
  if (typeof rawData === 'string') {
    try {
      return JSON.parse(rawData);
    } catch {
      return { raw: rawData };
    }
  }
  return {};
}

function parsePricePayload(feedSpec, dataObj) {
  const regionInfo = REGIONS[feedSpec.region] || REGIONS.us;

  if (feedSpec.store === 'steam') {
    const currency = String(dataObj.currency || regionInfo.currency).toUpperCase();
    // Steam price_overview always reports amounts in minor units (x100), including JPY
    const divisor = 100;
    const rawInitial = Number(dataObj.initial);
    const rawFinal = Number(dataObj.final);
    if (!Number.isFinite(rawFinal) || rawFinal <= 0) {
      throw new Error('Steam did not return a paid price_overview for this product in the chosen region.');
    }
    const finalPrice = rawFinal / divisor;
    const initialPrice = Number.isFinite(rawInitial) && rawInitial > 0 ? rawInitial / divisor : finalPrice;
    const discountPercent = Number.isFinite(Number(dataObj.discountPercent))
      ? Math.max(0, Math.min(99, Math.round(Number(dataObj.discountPercent))))
      : initialPrice > finalPrice
        ? Math.round(((initialPrice - finalPrice) / initialPrice) * 100)
        : 0;
    return {
      initialPrice,
      finalPrice,
      discountPercent,
      currency
    };
  }

  if (feedSpec.store === 'gog') {
    const currency = String(dataObj.currency || regionInfo.currency).toUpperCase();
    const initialPrice = parseGogPriceString(dataObj.basePrice);
    const finalPrice = parseGogPriceString(dataObj.finalPrice);
    if (!Number.isFinite(finalPrice) || finalPrice <= 0) {
      throw new Error('Could not parse GOG product price from store response.');
    }
    const safeInitial = Number.isFinite(initialPrice) && initialPrice > 0 ? initialPrice : finalPrice;
    const discountPercent = safeInitial > finalPrice
      ? Math.round(((safeInitial - finalPrice) / safeInitial) * 100)
      : 0;
    return {
      initialPrice: safeInitial,
      finalPrice,
      discountPercent,
      currency
    };
  }

  // Apple App Store (handles both direct fields and signed raw JSON payload when Apple sends Content-Type: text/javascript)
  let appItem = dataObj;
  const rawPayload = dataObj?.lookupPayload ?? dataObj?.price;
  if (typeof rawPayload === 'string' && rawPayload.trim().startsWith('{')) {
    const parsedBody = JSON.parse(rawPayload.trim());
    appItem = Array.isArray(parsedBody?.results) ? parsedBody.results[0] : parsedBody;
  } else if (rawPayload && typeof rawPayload === 'object') {
    appItem = Array.isArray(rawPayload.results) ? rawPayload.results[0] : rawPayload;
  }

  const price = Number(appItem?.price);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('App Store did not return a paid price for this app ID.');
  }
  const currency = String(appItem?.currency || regionInfo.currency).toUpperCase();
  return {
    initialPrice: price,
    finalPrice: price,
    discountPercent: 0,
    currency,
    resolvedTitle: appItem?.trackName ? String(appItem.trackName) : null
  };
}

export async function verifyPrimusSignatureOffline(attestation) {
  if (!attestation || typeof attestation !== 'object') {
    return { valid: false, reason: 'Missing attestation payload', recoveredSigner: null };
  }
  if (!Array.isArray(attestation.signatures) || attestation.signatures.length === 0) {
    return { valid: false, reason: 'Attestation has no ECDSA signatures', recoveredSigner: null };
  }
  const sig = String(attestation.signatures[0] || '').trim();
  if (!sig.startsWith('0x') || sig.length < 130) {
    return { valid: false, reason: 'Malformed attestation ECDSA signature', recoveredSigner: null };
  }
  if (!Array.isArray(attestation.attestors) || attestation.attestors.length === 0) {
    return { valid: false, reason: 'Attestation missing attestors list', recoveredSigner: null };
  }
  const attestorMatch = attestation.attestors.some(
    (entry) => String(entry?.attestorAddr || '').toLowerCase() === PADO_ADDRESS.toLowerCase()
  );
  if (!attestorMatch) {
    return {
      valid: false,
      reason: 'Attestor address in envelope does not match Primus PADO_ADDRESS',
      recoveredSigner: null
    };
  }
  if (!attestation.request || typeof attestation.request !== 'object') {
    return { valid: false, reason: 'Attestation missing request descriptor', recoveredSigner: null };
  }
  const resolves = attestation.reponseResolve || attestation.responseResolve;
  if (!Array.isArray(resolves) || resolves.length === 0) {
    return { valid: false, reason: 'Attestation missing responseResolve definitions', recoveredSigner: null };
  }

  const PrimusCoreTLS = await getSdkClass();
  if (!PrimusCoreTLS) {
    return { valid: false, reason: `Primus SDK unavailable: ${sdkLoadError}`, recoveredSigner: null };
  }

  try {
    const utils = getSdkUtils();
    let recoveredSigner = null;
    if (utils?.encodeAttestation) {
      const encoded = utils.encodeAttestation(attestation);
      recoveredSigner = ethers.utils.getAddress(ethers.utils.recoverAddress(encoded, sig));
      if (recoveredSigner.toLowerCase() !== PADO_ADDRESS.toLowerCase()) {
        return {
          valid: false,
          reason: `ECDSA recovered ${recoveredSigner}, expected ${PADO_ADDRESS}`,
          recoveredSigner
        };
      }
    }

    const verifier = new PrimusCoreTLS();
    const valid = Boolean(verifier.verifyAttestation(attestation));
    return {
      valid,
      recoveredSigner: valid ? (recoveredSigner || PADO_ADDRESS) : recoveredSigner,
      reason: valid ? null : 'ECDSA signature did not recover Primus PADO_ADDRESS'
    };
  } catch (err) {
    return {
      valid: false,
      recoveredSigner: null,
      reason: err?.message || 'Signature verification failed'
    };
  }
}

export async function verifyAttestationSemantics(attestation, expected = {}) {
  const failChecks = (sigOk = false) => ({
    ecdsaSignature: sigOk,
    attestorAddress: sigOk,
    timestampValid: false,
    urlAndMethod: false,
    responseResolves: false,
    dataParse: false,
    recipientMatch: false,
    additionParamsBinding: false,
    priceMatch: false
  });

  const sigCheck = await verifyPrimusSignatureOffline(attestation);
  if (!sigCheck.valid) {
    return {
      valid: false,
      reason: sigCheck.reason,
      recoveredSigner: sigCheck.recoveredSigner,
      checks: failChecks(false)
    };
  }

  let addParams = {};
  if (typeof attestation.additionParams === 'string' && attestation.additionParams.trim()) {
    try {
      addParams = JSON.parse(attestation.additionParams);
    } catch {
      return {
        valid: false,
        reason: 'Attestation additionParams is not valid JSON',
        recoveredSigner: sigCheck.recoveredSigner,
        checks: failChecks(true)
      };
    }
  } else if (attestation.additionParams && typeof attestation.additionParams === 'object') {
    addParams = attestation.additionParams;
  }

  const store = expected.store || addParams?.store;
  const externalId = expected.externalId || addParams?.externalId;
  const region = expected.region || addParams?.region || 'us';

  let feedSpec;
  try {
    feedSpec = buildStoreFeedSpec(store, externalId, region);
  } catch (err) {
    return {
      valid: false,
      reason: err?.message || 'Attestation store/product metadata is invalid',
      recoveredSigner: sigCheck.recoveredSigner,
      checks: failChecks(true)
    };
  }

  const rawTs = Number(attestation.timestamp);
  const nowSec = Math.floor(Date.now() / 1000);
  const observedAt = Number.isFinite(rawTs) && rawTs > 0
    ? (rawTs > 1e12 ? Math.floor(rawTs / 1000) : Math.floor(rawTs))
    : NaN;
  const timestampNotFuture = Number.isFinite(observedAt) && observedAt <= nowSec + 300;
  const observedAtMatches =
    expected.observedAt === undefined ||
    (Number.isFinite(observedAt) && observedAt === Number(expected.observedAt));
  const timestampValid = timestampNotFuture && observedAtMatches;

  const methodOk = String(attestation.request?.method || '').toUpperCase() === 'GET';
  const urlOk = attestation.request?.url === feedSpec.url;
  const urlAndMethod = methodOk && urlOk;

  const resolves = attestation.reponseResolve || attestation.responseResolve || [];
  const responseResolves = feedSpec.responseResolves.every((reqRes) =>
    resolves.some((actual) => actual?.keyName === reqRes.keyName && actual?.parsePath === reqRes.parsePath)
  );

  let parsedPrice = null;
  let dataParse = false;
  let priceMatch = true;
  try {
    const parsedData = normalizeAttestationData(attestation.data);
    parsedPrice = parsePricePayload(feedSpec, parsedData);
    dataParse = true;
    if (expected.finalPrice !== undefined && expected.finalPrice !== null) {
      priceMatch = Math.abs(parsedPrice.finalPrice - Number(expected.finalPrice)) <= 0.005;
    }
    if (priceMatch && expected.initialPrice !== undefined && expected.initialPrice !== null) {
      priceMatch = Math.abs(parsedPrice.initialPrice - Number(expected.initialPrice)) <= 0.005;
    }
  } catch {
    dataParse = false;
    priceMatch = false;
  }

  const actualRecipient = normalizeWalletAddress(attestation.recipient);
  const recipientMatch =
    expected.userAddress === undefined ||
    actualRecipient === normalizeWalletAddress(expected.userAddress);

  const appOk = addParams?.app === 'Shelfcut';
  const productOk =
    addParams?.store === feedSpec.store &&
    String(addParams?.externalId) === String(feedSpec.externalId) &&
    String(addParams?.region || 'us') === feedSpec.region;
  const checkHashOk = !expected.checkHash || addParams?.checkHash === expected.checkHash;
  const additionParamsBinding = appOk && productOk && checkHashOk;

  const checks = {
    ecdsaSignature: true,
    attestorAddress: true,
    timestampValid,
    urlAndMethod,
    responseResolves,
    dataParse,
    recipientMatch,
    additionParamsBinding,
    priceMatch
  };

  let reason = null;
  if (!urlAndMethod) reason = `Attested store URL/method mismatch (got ${attestation.request?.url})`;
  else if (!responseResolves) reason = 'Attestation JSONPath extractors do not match store schema';
  else if (!dataParse) reason = 'Could not parse store price fields inside attestation';
  else if (!priceMatch) reason = 'Stored price differs from Primus-signed price payload';
  else if (!timestampValid) reason = 'Attestation timestamp invalid or tampered';
  else if (!recipientMatch) reason = `Attestation recipient (${actualRecipient}) does not match verifier wallet`;
  else if (!additionParamsBinding) reason = 'Attestation binding metadata does not match this product check';

  const valid = Object.values(checks).every(Boolean);
  return {
    valid,
    reason,
    checks,
    recoveredSigner: sigCheck.recoveredSigner,
    parsedPrice,
    feedSpec,
    observedAt,
    recipient: actualRecipient,
    additionParams: addParams
  };
}

async function loadLivePreview(feedSpec, userAddress = ZERO_ADDRESS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(feedSpec.url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Shelfcut/1.0' },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Upstream HTTP ${res.status} from ${feedSpec.storeLabel}`);
    const json = await res.json();

    let extracted;
    if (feedSpec.store === 'steam') {
      const po = json?.[feedSpec.externalId]?.data?.price_overview;
      extracted = {
        initial: po?.initial,
        final: po?.final,
        discountPercent: po?.discount_percent,
        currency: po?.currency
      };
    } else if (feedSpec.store === 'gog') {
      const p = json?._embedded?.prices?.[0];
      extracted = {
        basePrice: p?.basePrice,
        finalPrice: p?.finalPrice,
        currency: p?.currency?.code
      };
    } else {
      const item = json?.results?.[0];
      extracted = {
        price: item?.price,
        currency: item?.currency,
        trackName: item?.trackName
      };
    }

    const parsed = parsePricePayload(feedSpec, extracted);
    const observedAt = Math.floor(Date.now() / 1000);
    const recipient = normalizeWalletAddress(userAddress);

    return {
      ok: true,
      store: feedSpec.store,
      storeLabel: feedSpec.storeLabel,
      externalId: feedSpec.externalId,
      productKey: feedSpec.productKey,
      region: feedSpec.region,
      regionLabel: feedSpec.regionLabel,
      storeUrlApi: feedSpec.url,
      ...parsed,
      observedAt,
      observedIso: new Date(observedAt * 1000).toISOString(),
      source: 'live-preview',
      attested: false,
      recipient,
      evidenceDigest: sha256Hex({ url: feedSpec.url, extracted, observedAt, recipient }),
      attestation: null
    };
  } finally {
    clearTimeout(timer);
  }
}

async function loadPrimusAttestation(
  feedSpec,
  { algorithmType = 'proxytls', checkHash = '', userAddress = ZERO_ADDRESS } = {}
) {
  const appId = (process.env.PRIMUS_APP_ID || '').trim();
  const appSecret = (process.env.PRIMUS_APP_SECRET || '').trim();
  if (!appId || !appSecret) {
    throw new Error('PRIMUS_APP_ID and PRIMUS_APP_SECRET are not configured.');
  }

  const resolvedAlgo = algorithmType === 'mpctls' ? 'mpctls' : 'proxytls';
  if (resolvedAlgo === 'mpctls' && !hasNativeAddon() && process.env.ALLOW_WASM_MPCTLS !== 'true') {
    const err = new Error('mpctls mode requires native C++ backend. Use proxytls for serverless WASM.');
    err.statusCode = 400;
    throw err;
  }

  const recipient = normalizeWalletAddress(userAddress);

  return enqueueAttestation(async () => {
    const zk = await getPrimusClient(appId, appSecret);
    const request = {
      url: feedSpec.url,
      method: 'GET',
      header: { Accept: 'application/json' },
      body: ''
    };

    const attRequest = zk.generateRequestParams(request, feedSpec.responseResolves, {
      userAddress: recipient
    });
    attRequest.setAttMode({ algorithmType: resolvedAlgo, resultType: 'plain' });
    attRequest.setAdditionParams(
      JSON.stringify({
        app: 'Shelfcut',
        store: feedSpec.store,
        externalId: feedSpec.externalId,
        region: feedSpec.region,
        checkHash
      })
    );

    let attestation;
    try {
      attestation = await zk.startAttestation(attRequest, { timeout: 45000 });
    } catch (err) {
      const code = String(err?.code || '');
      const msg = String(err?.message || err || '');
      if (code === '-1002003' || code === '-1002005' || /quota/i.test(msg)) {
        const quotaErr = new Error('Primus developer quota is exhausted or expired.');
        quotaErr.statusCode = 429;
        throw quotaErr;
      }
      if (/too many requests/i.test(msg)) {
        const rateErr = new Error('Primus attestor rate limit hit. Wait 15 seconds and retry.');
        rateErr.statusCode = 429;
        throw rateErr;
      }
      throw err;
    }

    const semantic = await verifyAttestationSemantics(attestation, {
      store: feedSpec.store,
      externalId: feedSpec.externalId,
      region: feedSpec.region,
      userAddress: recipient,
      checkHash
    });

    if (!semantic.valid) {
      return {
        ok: false,
        reason: semantic.reason || 'Primus attestation failed cryptographic checks',
        checks: semantic.checks,
        source: 'primus-live',
        attested: false
      };
    }

    return {
      ok: true,
      store: feedSpec.store,
      storeLabel: feedSpec.storeLabel,
      externalId: feedSpec.externalId,
      productKey: feedSpec.productKey,
      region: feedSpec.region,
      regionLabel: feedSpec.regionLabel,
      storeUrlApi: feedSpec.url,
      ...semantic.parsedPrice,
      observedAt: semantic.observedAt,
      observedIso: new Date(semantic.observedAt * 1000).toISOString(),
      source: 'primus-live',
      algorithmType: resolvedAlgo,
      attested: true,
      recoveredSigner: semantic.recoveredSigner,
      recipient: semantic.recipient || recipient,
      evidenceDigest: sha256Hex(attestation),
      attestation
    };
  });
}

export async function loadPriceProof({
  store,
  externalId,
  region = 'us',
  mode = 'auto',
  algorithmType,
  checkHash = '',
  userAddress = ZERO_ADDRESS
}) {
  loadLocalEnv();
  const feedSpec = buildStoreFeedSpec(store, externalId, region);
  const nativeAvailable = hasNativeAddon();
  const resolvedAlgo =
    algorithmType || (process.env.PRIMUS_ALGORITHM_TYPE === 'mpctls' && nativeAvailable ? 'mpctls' : 'proxytls');

  const hasCredentials = Boolean(
    (process.env.PRIMUS_APP_ID || '').trim() && (process.env.PRIMUS_APP_SECRET || '').trim()
  );

  if (mode === 'primus' || (mode === 'auto' && hasCredentials)) {
    return loadPrimusAttestation(feedSpec, { algorithmType: resolvedAlgo, checkHash, userAddress });
  }

  return loadLivePreview(feedSpec, userAddress);
}

export async function verifyPriceProof(proof, expected = {}) {
  if (!proof || proof.ok === false) {
    return { ok: false, reason: proof?.reason || 'Invalid or missing proof' };
  }
  if (!Number.isFinite(Number(proof.finalPrice)) || Number(proof.finalPrice) <= 0) {
    return { ok: false, reason: 'Invalid finalPrice in proof payload' };
  }

  if (proof.source === 'primus-live') {
    if (!proof.attestation) {
      return { ok: false, reason: 'primus-live proof is missing signed attestation envelope' };
    }
    const semantic = await verifyAttestationSemantics(proof.attestation, {
      store: proof.store,
      externalId: proof.externalId,
      region: proof.region,
      finalPrice: proof.finalPrice,
      initialPrice: proof.initialPrice,
      observedAt: proof.observedAt,
      userAddress: expected.userAddress ?? proof.recipient,
      checkHash: expected.checkHash
    });
    if (!semantic.valid) {
      return {
        ok: false,
        reason: semantic.reason || 'Primus cryptographic verification failed',
        checks: semantic.checks,
        recoveredSigner: semantic.recoveredSigner
      };
    }
    return {
      ok: true,
      attested: true,
      checks: semantic.checks,
      recoveredSigner: semantic.recoveredSigner,
      verifierAddress: PADO_ADDRESS
    };
  }

  return {
    ok: true,
    attested: false,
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
    },
    recoveredSigner: null,
    verifierAddress: null
  };
}

export async function verifyStandaloneProofPayload(payload) {
  const attestation = payload?.attestation || payload?.proof?.attestation || payload;
  if (!attestation || typeof attestation !== 'object' || !attestation.signatures) {
    return {
      ok: false,
      verified: false,
      reason: 'Provide a signed Primus attestation JSON payload (must include signatures and request).'
    };
  }
  const semantic = await verifyAttestationSemantics(attestation, {
    store: payload?.store,
    externalId: payload?.externalId,
    region: payload?.region,
    finalPrice: payload?.finalPrice,
    initialPrice: payload?.initialPrice,
    userAddress: payload?.userAddress,
    checkHash: payload?.checkHash
  });
  return {
    ok: true,
    verified: semantic.valid,
    reason: semantic.reason,
    recoveredSigner: semantic.recoveredSigner,
    expectedSigner: PADO_ADDRESS,
    checks: semantic.checks,
    parsedPrice: semantic.parsedPrice,
    observedAt: semantic.observedAt,
    recipient: semantic.recipient,
    additionParams: semantic.additionParams,
    evidenceDigest: sha256Hex(attestation)
  };
}
