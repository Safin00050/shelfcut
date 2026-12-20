import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { loadLocalEnv } from './env.mjs';
import {
  FEATURED_PRODUCTS,
  findFeaturedProduct,
  makeProductKey,
  normalizeRegion,
  searchStoreCatalog,
  validateProductRef
} from './catalog.mjs';
import {
  computeCheckInputHash,
  getPrimusStatus,
  loadPriceProof,
  normalizeWalletAddress,
  verifyPriceProof,
  verifyStandaloneProofPayload,
  ZERO_ADDRESS
} from './proof.mjs';
import { listSnapshots, recordPriceSnapshot, verifySnapshotById } from './snapshots.mjs';
import { getStorageInfo } from './store.mjs';
import {
  getClientFingerprint,
  getQuotaStatusForRequest,
  guardPrimusLiveRequest,
  issuePowChallenge
} from './quota.mjs';

loadLocalEnv();

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret() {
  return process.env.SESSION_SECRET || process.env.PRIMUS_APP_SECRET || EPHEMERAL_SECRET;
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = val;
  }
  return cookies;
}

function signPayload(obj) {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function signSessionToken({
  name,
  address = ZERO_ADDRESS,
  authType = 'guest',
  provider = 'name',
  verifiedAuth = false
}) {
  return signPayload({
    name,
    address: normalizeWalletAddress(address),
    authType,
    provider,
    verifiedAuth: Boolean(verifiedAuth),
    exp: Date.now() + 86400 * 1000
  });
}

function verifySessionToken(token) {
  const parsed = verifyPayload(token);
  if (!parsed?.name) return null;
  return {
    name: String(parsed.name),
    address: normalizeWalletAddress(parsed.address),
    authType: parsed.authType === 'wallet' ? 'wallet' : parsed.authType === 'social' ? 'social' : 'guest',
    provider: String(parsed.provider || 'name'),
    verifiedAuth: Boolean(parsed.verifiedAuth)
  };
}

export function getSession(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies.sc_sid);
}

function buildWalletChallengeMessage({ nonce, address, issuedAt }) {
  return [
    'Shelfcut Wallet Sign-In',
    '',
    'Sign this message to link your EVM address to Primus zkTLS price proofs.',
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`
  ].join('\n');
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') return req.body.trim() ? JSON.parse(req.body) : {};
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 128) throw new Error('Request payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function formatSessionResponse(session) {
  if (!session) return { loggedIn: false };
  return {
    loggedIn: true,
    name: session.name,
    address: session.address !== ZERO_ADDRESS ? session.address : null,
    authType: session.authType,
    provider: session.provider,
    verifiedAuth: Boolean(session.verifiedAuth)
  };
}

function buildCookieHeader(req, token, maxAge = 86400) {
  const isSecure = req.headers?.['x-forwarded-proto'] === 'https';
  const secureFlag = isSecure ? '; Secure' : '';
  return `sc_sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secureFlag}`;
}

export async function handleApiRequest(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers?.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-shelfcut-owner-key');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return true;
  }

  const parsedUrl = new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;
  const session = getSession(req);

  if (pathname === '/api/status' && req.method === 'GET') {
    const [status, quota, snapshots] = await Promise.all([
      getPrimusStatus(),
      getQuotaStatusForRequest(req, session, EPHEMERAL_SECRET),
      listSnapshots({ limit: 400 })
    ]);
    const attestedCount = snapshots.filter((s) => s.source === 'primus-live' && s.attested).length;
    const uniqueProducts = new Set(snapshots.map((s) => s.productKey)).size;
    sendJson(res, 200, {
      ...status,
      storage: getStorageInfo(),
      quota,
      stats: {
        totalSnapshots: snapshots.length,
        attestedSnapshots: attestedCount,
        trackedProducts: uniqueProducts
      }
    });
    return true;
  }

  if (pathname === '/api/quota' && req.method === 'GET') {
    const quota = await getQuotaStatusForRequest(req, session, EPHEMERAL_SECRET);
    sendJson(res, 200, { ok: true, storage: getStorageInfo(), ...quota });
    return true;
  }

  if (pathname === '/api/auth/pow' && req.method === 'POST') {
    const { ipHash } = getClientFingerprint(req, session, EPHEMERAL_SECRET);
    sendJson(res, 200, { ok: true, ...issuePowChallenge(ipHash, EPHEMERAL_SECRET) });
    return true;
  }

  if (pathname === '/api/me' && req.method === 'GET') {
    sendJson(res, 200, formatSessionResponse(session));
    return true;
  }

  if (pathname === '/api/auth/nonce' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return true;
    }
    const rawAddr = String(body?.address || '').trim();
    if (!ethers.utils.isAddress(rawAddr)) {
      sendJson(res, 400, { ok: false, error: 'Valid 0x wallet address required.' });
      return true;
    }
    const address = ethers.utils.getAddress(rawAddr);
    const nonce = crypto.randomBytes(12).toString('hex');
    const issuedAt = new Date().toISOString();
    const message = buildWalletChallengeMessage({ nonce, address, issuedAt });
    const challengeToken = signPayload({ address, nonce, issuedAt, exp: Date.now() + 5 * 60 * 1000 });
    sendJson(res, 200, { ok: true, address, message, challengeToken });
    return true;
  }

  if (pathname === '/api/login/wallet' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return true;
    }
    const challenge = verifyPayload(body?.challengeToken);
    if (!challenge?.address || !challenge?.nonce || !challenge?.issuedAt) {
      sendJson(res, 400, { ok: false, error: 'Wallet challenge expired. Try connecting again.' });
      return true;
    }
    const signature = String(body?.signature || '').trim();
    const message = buildWalletChallengeMessage(challenge);
    let recovered;
    try {
      recovered = ethers.utils.getAddress(ethers.utils.verifyMessage(message, signature));
    } catch {
      sendJson(res, 401, { ok: false, error: 'Invalid wallet signature.' });
      return true;
    }
    if (recovered !== challenge.address) {
      sendJson(res, 401, { ok: false, error: 'Signature does not match selected wallet.' });
      return true;
    }
    const walletLabel = String(body?.walletName || '').trim();
    const shortAddr = `${recovered.slice(0, 6)}...${recovered.slice(-4)}`;
    const name = walletLabel ? `${walletLabel} (${shortAddr})` : shortAddr;
    const token = signSessionToken({
      name,
      address: recovered,
      authType: 'wallet',
      provider: walletLabel || 'wallet',
      verifiedAuth: true
    });
    sendJson(
      res,
      200,
      { ok: true, name, address: recovered, authType: 'wallet', provider: walletLabel || 'wallet', verifiedAuth: true },
      { 'Set-Cookie': buildCookieHeader(req, token) }
    );
    return true;
  }

  if ((pathname === '/api/login/guest' || pathname === '/api/login/social') && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return true;
    }
    const provider = String(body?.provider || 'name').toLowerCase();
    const rawHandle = String(body?.name || body?.handle || '').trim();
    if (!rawHandle || rawHandle.length > 48) {
      sendJson(res, 400, { ok: false, error: 'Enter a valid handle or display name (1 to 48 chars).' });
      return true;
    }
    const labelMap = { x: 'X', discord: 'Discord', gmail: 'Gmail' };
    const cleanName = labelMap[provider]
      ? `${rawHandle.replace(/^@+/, '')} (${labelMap[provider]})`
      : rawHandle;
    const authType = labelMap[provider] ? 'social' : 'guest';
    const token = signSessionToken({
      name: cleanName,
      address: ZERO_ADDRESS,
      authType,
      provider,
      verifiedAuth: false
    });
    sendJson(
      res,
      200,
      { ok: true, name: cleanName, address: null, authType, provider, verifiedAuth: false },
      { 'Set-Cookie': buildCookieHeader(req, token) }
    );
    return true;
  }

  if (pathname === '/api/logout' && req.method === 'POST') {
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildCookieHeader(req, '', 0) });
    return true;
  }

  if (pathname === '/api/catalog/featured' && req.method === 'GET') {
    const snapshots = await listSnapshots({ limit: 400 });
    const byKey = new Map();
    for (const s of snapshots) {
      if (!byKey.has(s.productKey)) byKey.set(s.productKey, []);
      byKey.get(s.productKey).push(s);
    }

    const featured = FEATURED_PRODUCTS.map((p) => {
      const productKey = makeProductKey(p.store, p.externalId);
      const list = (byKey.get(productKey) || []).sort((a, b) => a.observedAt - b.observedAt);
      const latest = list.length ? list[list.length - 1] : null;
      return {
        ...p,
        productKey,
        snapshotCount: list.length,
        latestSnapshot: latest
          ? {
              id: latest.id,
              region: latest.region,
              initialPrice: latest.initialPrice,
              finalPrice: latest.finalPrice,
              discountPercent: latest.discountPercent,
              currency: latest.currency,
              observedAt: latest.observedAt,
              source: latest.source,
              attested: latest.attested,
              verdict: latest.verdict
            }
          : null
      };
    });

    // Include any user-searched products that have saved snapshots
    const featuredKeys = new Set(featured.map((f) => f.productKey));
    const customTracked = [];
    for (const [productKey, list] of byKey.entries()) {
      if (featuredKeys.has(productKey)) continue;
      const sorted = list.sort((a, b) => a.observedAt - b.observedAt);
      const latest = sorted[sorted.length - 1];
      customTracked.push({
        store: latest.store,
        externalId: latest.externalId,
        productKey,
        title: latest.title,
        publisher: latest.publisher,
        category: latest.category,
        coverUrl: latest.coverUrl,
        storeUrl: latest.storeUrl,
        snapshotCount: sorted.length,
        latestSnapshot: {
          id: latest.id,
          region: latest.region,
          initialPrice: latest.initialPrice,
          finalPrice: latest.finalPrice,
          discountPercent: latest.discountPercent,
          currency: latest.currency,
          observedAt: latest.observedAt,
          source: latest.source,
          attested: latest.attested,
          verdict: latest.verdict
        }
      });
    }

    sendJson(res, 200, { ok: true, featured, customTracked });
    return true;
  }

  if (pathname === '/api/catalog/search' && req.method === 'GET') {
    const store = parsedUrl.searchParams.get('store') || 'steam';
    const q = parsedUrl.searchParams.get('q') || '';
    const region = parsedUrl.searchParams.get('region') || 'us';
    try {
      const items = await searchStoreCatalog(store, q, region);
      sendJson(res, 200, { ok: true, store, region: normalizeRegion(store, region), items });
    } catch (err) {
      sendJson(res, 502, { ok: false, error: err?.message || 'Store search failed' });
    }
    return true;
  }

  if (pathname === '/api/snapshots' && req.method === 'GET') {
    const productKey = parsedUrl.searchParams.get('productKey') || undefined;
    const region = parsedUrl.searchParams.get('region') || undefined;
    const limit = Math.min(400, Math.max(1, Number(parsedUrl.searchParams.get('limit') || 200)));
    const snapshots = await listSnapshots({ productKey, region, limit });
    sendJson(res, 200, { ok: true, snapshots });
    return true;
  }

  const verifyMatch = pathname.match(/^\/api\/snapshots\/([^/]+)\/verify$/);
  if (verifyMatch && req.method === 'GET') {
    const result = await verifySnapshotById(decodeURIComponent(verifyMatch[1]));
    if (!result) {
      sendJson(res, 404, { ok: false, error: 'Snapshot not found' });
      return true;
    }
    sendJson(res, 200, result);
    return true;
  }

  if (pathname === '/api/proof/verify' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return true;
    }
    const result = await verifyStandaloneProofPayload(body);
    sendJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  if (pathname === '/api/check' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return true;
    }

    const refCheck = validateProductRef(body?.store, body?.externalId);
    if (!refCheck.ok) {
      sendJson(res, 400, { ok: false, error: refCheck.reason });
      return true;
    }

    const region = normalizeRegion(refCheck.store, body?.region || 'us');
    const requestedMode = ['auto', 'primus', 'live-preview'].includes(body?.mode) ? body.mode : 'auto';
    const status = await getPrimusStatus();
    const willRunPrimus = requestedMode === 'primus' || (requestedMode === 'auto' && status.readyForLive);

    if (willRunPrimus) {
      const guard = await guardPrimusLiveRequest(req, session, body, EPHEMERAL_SECRET);
      if (!guard.allowed) {
        sendJson(
          res,
          guard.statusCode || 429,
          { ok: false, code: guard.code, error: guard.reason, retryAfter: guard.retryAfter, quota: guard.quota },
          guard.retryAfter ? { 'Retry-After': String(guard.retryAfter) } : {}
        );
        return true;
      }
    }

    const author = session?.name || 'guest';
    const authorAddress = session?.address || ZERO_ADDRESS;
    const checkHash = computeCheckInputHash({
      store: refCheck.store,
      externalId: refCheck.externalId,
      region,
      author,
      authorAddress
    });

    const featured = findFeaturedProduct(refCheck.store, refCheck.externalId);
    const productMeta = {
      title: String(body?.title || featured?.title || '').trim(),
      publisher: String(body?.publisher || featured?.publisher || '').trim(),
      category: String(body?.category || featured?.category || '').trim(),
      coverUrl: String(body?.coverUrl || featured?.coverUrl || '').trim(),
      storeUrl: String(body?.storeUrl || featured?.storeUrl || '').trim()
    };

    const timings = {};
    try {
      // Stage 1: Observe (Fetch + Primus zkTLS Attest)
      const t0 = Date.now();
      const proof = await loadPriceProof({
        store: refCheck.store,
        externalId: refCheck.externalId,
        region,
        mode: requestedMode,
        algorithmType: body?.algorithmType,
        checkHash,
        userAddress: authorAddress
      });
      timings.observeMs = Date.now() - t0;

      // Stage 2: Verify (ECDSA PADO_ADDRESS + Semantic Checks)
      const t1 = Date.now();
      const verification = await verifyPriceProof(proof, { userAddress: authorAddress, checkHash });
      timings.verifyMs = Date.now() - t1;
      if (!verification.ok) {
        sendJson(res, 422, {
          ok: false,
          stage: 'verify',
          error: verification.reason || 'Proof failed cryptographic verification',
          checks: verification.checks,
          timings
        });
        return true;
      }

      // Stage 3 & 4: Compare History + Seal & Record Snapshot
      const t2 = Date.now();
      const snapshot = await recordPriceSnapshot({
        proof,
        productMeta,
        author,
        authorAddress,
        checkHash
      });
      timings.recordMs = Date.now() - t2;

      const history = await listSnapshots({
        productKey: snapshot.productKey,
        region: snapshot.region,
        limit: 100
      });
      const quota = await getQuotaStatusForRequest(req, session, EPHEMERAL_SECRET);

      sendJson(res, 200, {
        ok: true,
        snapshot,
        verification,
        history,
        timings,
        quota
      });
      return true;
    } catch (err) {
      const code = Number(err?.statusCode) || 500;
      sendJson(res, code, {
        ok: false,
        error: err?.message || 'Could not complete price verification',
        timings
      });
      return true;
    }
  }

  return false;
}
