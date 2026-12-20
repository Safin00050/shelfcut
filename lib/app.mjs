import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { loadLocalEnv } from './env.mjs';
import {
  buildStoreFeedSpec,
  FEATURED_PRODUCTS,
  findFeaturedProduct,
  makeProductKey,
  normalizeRegion,
  REGIONS,
  searchStoreCatalog,
  STORES,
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
import {
  buildEphemeralPreviewSnapshot,
  listSnapshots,
  recordPriceSnapshot,
  verifySnapshotById
} from './snapshots.mjs';
import { evaluateDiscountVerdict } from './verdict.mjs';
import { getStorageInfo } from './store.mjs';
import {
  getClientFingerprint,
  getQuotaStatusForRequest,
  guardPrimusLiveRequest,
  issuePowChallenge,
  refundPrimusLiveBudget
} from './quota.mjs';

loadLocalEnv();

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

const OAUTH_PROVIDERS = {
  x: {
    id: 'x',
    label: 'X (Twitter)',
    clientIdEnv: 'X_CLIENT_ID',
    clientSecretEnv: 'X_CLIENT_SECRET',
    authorizeUrl: 'https://twitter.com/i/oauth2/authorize',
    tokenUrl: 'https://api.twitter.com/2/oauth2/token',
    profileUrl: 'https://api.twitter.com/2/users/me',
    scopes: 'tweet.read users.read',
    usePkce: true
  },
  discord: {
    id: 'discord',
    label: 'Discord',
    clientIdEnv: 'DISCORD_CLIENT_ID',
    clientSecretEnv: 'DISCORD_CLIENT_SECRET',
    authorizeUrl: 'https://discord.com/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    profileUrl: 'https://discord.com/api/users/@me',
    scopes: 'identify',
    usePkce: false
  },
  gmail: {
    id: 'gmail',
    label: 'Google',
    clientIdEnv: 'GOOGLE_CLIENT_ID',
    clientSecretEnv: 'GOOGLE_CLIENT_SECRET',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    profileUrl: 'https://www.googleapis.com/oauth2/v3/userinfo',
    scopes: 'openid email profile',
    usePkce: true
  }
};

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
  provider = 'guest',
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
  const authType = ['wallet', 'social', 'demo'].includes(parsed.authType) ? parsed.authType : 'guest';
  return {
    name: String(parsed.name),
    address: normalizeWalletAddress(parsed.address),
    authType,
    provider: String(parsed.provider || 'guest'),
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

function redirect(res, location, extraHeaders = {}) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...extraHeaders });
  res.end();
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

function getBaseOrigin(req) {
  const proto = String(req.headers?.['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '127.0.0.1:4321').split(',')[0].trim();
  return `${proto}://${host}`;
}

function buildCookieHeader(req, name, value, maxAge = 86400) {
  const isSecure = String(req.headers?.['x-forwarded-proto'] || '').includes('https');
  const secureFlag = isSecure ? '; Secure' : '';
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secureFlag}`;
}

function getOAuthCredentials(providerId) {
  const cfg = OAUTH_PROVIDERS[providerId];
  if (!cfg) return null;
  const clientId = (process.env[cfg.clientIdEnv] || '').trim();
  const clientSecret = (process.env[cfg.clientSecretEnv] || '').trim();
  return {
    cfg,
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret)
  };
}

function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

async function handleOAuthStart(req, res, providerId) {
  const creds = getOAuthCredentials(providerId);
  if (!creds) {
    sendJson(res, 404, { ok: false, error: 'Unknown OAuth provider.' });
    return;
  }

  const origin = getBaseOrigin(req);
  const redirectUri = `${origin}/api/auth/oauth/${providerId}/callback`;

  if (!creds.configured) {
    redirect(
      res,
      `/?auth_setup=${encodeURIComponent(providerId)}&callback=${encodeURIComponent(redirectUri)}`
    );
    return;
  }

  const stateNonce = crypto.randomBytes(16).toString('hex');
  const pkce = creds.cfg.usePkce ? createPkcePair() : null;
  const oauthStateToken = signPayload({
    providerId,
    stateNonce,
    verifier: pkce?.verifier || null,
    redirectUri,
    exp: Date.now() + 10 * 60 * 1000
  });

  const authUrl = new URL(creds.cfg.authorizeUrl);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', creds.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', creds.cfg.scopes);
  authUrl.searchParams.set('state', stateNonce);

  if (pkce) {
    authUrl.searchParams.set('code_challenge', pkce.challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
  }
  if (providerId === 'gmail') {
    authUrl.searchParams.set('prompt', 'select_account');
  }

  redirect(res, authUrl.toString(), {
    'Set-Cookie': buildCookieHeader(req, 'sc_oauth_state', oauthStateToken, 600)
  });
}

async function handleOAuthCallback(req, res, providerId, parsedUrl) {
  const creds = getOAuthCredentials(providerId);
  if (!creds || !creds.configured) {
    redirect(res, `/?auth_error=${encodeURIComponent(`${providerId} OAuth is not configured on this server.`)}`);
    return;
  }

  const errorParam = parsedUrl.searchParams.get('error');
  if (errorParam) {
    redirect(res, `/?auth_error=${encodeURIComponent(`${creds.cfg.label} sign-in cancelled (${errorParam}).`)}`);
    return;
  }

  const code = parsedUrl.searchParams.get('code');
  const returnedState = parsedUrl.searchParams.get('state');
  const cookies = parseCookies(req);
  const stored = verifyPayload(cookies.sc_oauth_state);

  if (!code || !stored || stored.providerId !== providerId || stored.stateNonce !== returnedState) {
    redirect(res, `/?auth_error=${encodeURIComponent('OAuth state check failed or expired. Please try again.')}`);
    return;
  }

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: stored.redirectUri
    });

    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
    if (providerId === 'x') {
      const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
      headers.Authorization = `Basic ${basic}`;
      if (stored.verifier) form.set('code_verifier', stored.verifier);
    } else {
      form.set('client_id', creds.clientId);
      form.set('client_secret', creds.clientSecret);
      if (stored.verifier) form.set('code_verifier', stored.verifier);
    }

    const tokenRes = await fetch(creds.cfg.tokenUrl, {
      method: 'POST',
      headers,
      body: form.toString()
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(tokenJson.error_description || tokenJson.error || `Token exchange failed (HTTP ${tokenRes.status})`);
    }

    const profRes = await fetch(creds.cfg.profileUrl, {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        Accept: 'application/json'
      }
    });
    const prof = await profRes.json().catch(() => ({}));
    if (!profRes.ok) {
      throw new Error(`Could not fetch ${creds.cfg.label} profile (HTTP ${profRes.status})`);
    }

    let displayName = creds.cfg.label;
    if (providerId === 'x') {
      const uname = prof?.data?.username || prof?.data?.name || 'x-user';
      displayName = `@${uname} (X)`;
    } else if (providerId === 'discord') {
      const uname = prof?.global_name || prof?.username || 'discord-user';
      displayName = `${uname} (Discord)`;
    } else if (providerId === 'gmail') {
      displayName = prof?.email || prof?.name || 'Gmail User';
    }

    const sidToken = signSessionToken({
      name: displayName,
      address: ZERO_ADDRESS,
      authType: 'social',
      provider: providerId,
      verifiedAuth: true
    });

    redirect(res, '/', {
      'Set-Cookie': [
        buildCookieHeader(req, 'sc_sid', sidToken, 86400),
        buildCookieHeader(req, 'sc_oauth_state', '', 0)
      ]
    });
  } catch (err) {
    redirect(
      res,
      `/?auth_error=${encodeURIComponent(err?.message || `${creds.cfg.label} authorization failed.`)}`,
      { 'Set-Cookie': buildCookieHeader(req, 'sc_oauth_state', '', 0) }
    );
  }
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
    const origin = getBaseOrigin(req);

    sendJson(res, 200, {
      ...status,
      oauthSetup: {
        x: {
          configured: status.oauthProviders.x,
          callbackUrl: `${origin}/api/auth/oauth/x/callback`,
          envVars: ['X_CLIENT_ID', 'X_CLIENT_SECRET']
        },
        discord: {
          configured: status.oauthProviders.discord,
          callbackUrl: `${origin}/api/auth/oauth/discord/callback`,
          envVars: ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET']
        },
        gmail: {
          configured: status.oauthProviders.gmail,
          callbackUrl: `${origin}/api/auth/oauth/gmail/callback`,
          envVars: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']
        }
      },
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

  // Real OAuth 2.0 routes for X, Discord, and Google (alias: gmail)
  const oauthStartMatch = pathname.match(/^\/api\/auth\/oauth\/(x|discord|gmail|google)$/);
  if (oauthStartMatch && req.method === 'GET') {
    const pid = oauthStartMatch[1] === 'google' ? 'gmail' : oauthStartMatch[1];
    await handleOAuthStart(req, res, pid);
    return true;
  }

  const oauthCbMatch = pathname.match(/^\/api\/auth\/oauth\/(x|discord|gmail|google)\/callback$/);
  if (oauthCbMatch && req.method === 'GET') {
    const pid = oauthCbMatch[1] === 'google' ? 'gmail' : oauthCbMatch[1];
    await handleOAuthCallback(req, res, pid, parsedUrl);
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
      { 'Set-Cookie': buildCookieHeader(req, 'sc_sid', token, 86400) }
    );
    return true;
  }

  if (pathname === '/api/login' && req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return true;
    }

    const rawName = String(body?.name || '').replace(/[\r\n\t]+/g, ' ').trim();
    if (rawName.length < 2 || rawName.length > 48) {
      sendJson(res, 400, { ok: false, error: 'Enter a display name or handle (2 to 48 characters).' });
      return true;
    }

    const rawProvider = String(body?.provider || 'demo').toLowerCase().trim();
    const provider = ['demo', 'gmail', 'google', 'x', 'discord'].includes(rawProvider)
      ? (rawProvider === 'google' ? 'gmail' : rawProvider)
      : 'demo';

    let address = ZERO_ADDRESS;
    const suppliedAddr = String(body?.address || '').trim();
    if (suppliedAddr) {
      if (!ethers.utils.isAddress(suppliedAddr)) {
        sendJson(res, 400, { ok: false, error: 'Recipient address must be a valid 0x EVM address or left blank.' });
        return true;
      }
      address = ethers.utils.getAddress(suppliedAddr);
    }

    let displayName = rawName;
    if (provider === 'x') {
      const clean = rawName.replace(/^@+/, '');
      if (clean.length < 2) {
        sendJson(res, 400, { ok: false, error: 'Enter a valid X handle (e.g. @username).' });
        return true;
      }
      displayName = `@${clean} (X)`;
    } else if (provider === 'discord') {
      displayName = `${rawName} (Discord)`;
    } else if (provider === 'gmail') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawName)) {
        sendJson(res, 400, { ok: false, error: 'Enter a valid Google / Gmail email address.' });
        return true;
      }
      displayName = rawName;
    }

    const authType = provider === 'demo' ? 'demo' : 'social';
    // Unverified demo/handle login keeps verifiedAuth=false so guest PoW and IP quota guards still apply
    const token = signSessionToken({
      name: displayName,
      address,
      authType,
      provider,
      verifiedAuth: false
    });
    sendJson(
      res,
      200,
      {
        ok: true,
        name: displayName,
        address: address !== ZERO_ADDRESS ? address : null,
        authType,
        provider,
        verifiedAuth: false
      },
      { 'Set-Cookie': buildCookieHeader(req, 'sc_sid', token, 86400) }
    );
    return true;
  }

  if (pathname === '/api/logout' && req.method === 'POST') {
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildCookieHeader(req, 'sc_sid', '', 0) });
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

  // Regional live price comparison across US / GB / DE / JP (preview mode, zero Primus quota used)
  if (pathname === '/api/compare-regions' && req.method === 'GET') {
    const store = parsedUrl.searchParams.get('store') || '';
    const externalId = parsedUrl.searchParams.get('externalId') || '';
    const refCheck = validateProductRef(store, externalId);
    if (!refCheck.ok) {
      sendJson(res, 400, { ok: false, error: refCheck.reason });
      return true;
    }

    const supportedRegions = STORES[refCheck.store]?.regions || ['us'];
    const results = await Promise.all(
      supportedRegions.map(async (regionCode) => {
        try {
          const proof = await loadPriceProof({
            store: refCheck.store,
            externalId: refCheck.externalId,
            region: regionCode,
            mode: 'live-preview'
          });
          return {
            ok: true,
            region: regionCode,
            regionLabel: REGIONS[regionCode]?.label || regionCode.toUpperCase(),
            currency: proof.currency,
            initialPrice: proof.initialPrice,
            finalPrice: proof.finalPrice,
            discountPercent: proof.discountPercent,
            storeUrlApi: buildStoreFeedSpec(refCheck.store, refCheck.externalId, regionCode).url
          };
        } catch (err) {
          return {
            ok: false,
            region: regionCode,
            regionLabel: REGIONS[regionCode]?.label || regionCode.toUpperCase(),
            error: err?.message || 'Unavailable in this region'
          };
        }
      })
    );

    sendJson(res, 200, {
      ok: true,
      store: refCheck.store,
      externalId: refCheck.externalId,
      regions: results
    });
    return true;
  }

  if (pathname === '/api/snapshots' && req.method === 'GET') {
    const productKey = parsedUrl.searchParams.get('productKey') || undefined;
    const region = parsedUrl.searchParams.get('region') || undefined;
    const limit = Math.min(400, Math.max(1, Number(parsedUrl.searchParams.get('limit') || 200)));
    const rawSnapshots = await listSnapshots({ productKey, region, limit });

    // Attach up-to-date auditVerdict computed against prior verified observations (leaves sealed snapshot.verdict intact)
    const grouped = new Map();
    const sortedAsc = [...rawSnapshots].sort((a, b) => Number(a.observedAt || 0) - Number(b.observedAt || 0));
    const snapshots = sortedAsc.map((snap) => {
      const groupKey = `${snap.productKey}:${snap.region}`;
      const prior = grouped.get(groupKey) || [];
      const auditVerdict = evaluateDiscountVerdict({
        initialPrice: snap.initialPrice,
        finalPrice: snap.finalPrice,
        discountPercent: snap.discountPercent,
        currency: snap.currency,
        priorSnapshots: prior
      });
      if (snap.source === 'primus-live' && snap.attested) {
        grouped.set(groupKey, [...prior, snap]);
      }
      return { ...snap, auditVerdict };
    });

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

    if (willRunPrimus && !status.readyForLive) {
      sendJson(res, 503, {
        ok: false,
        code: 'PRIMUS_NOT_CONFIGURED',
        error: 'Primus App ID and Secret Key are not added yet. Switch to Live Preview Mode or add your new Shelfcut Primus credentials.'
      });
      return true;
    }

    let consumedBudget = null;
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
      consumedBudget = guard.consumed || null;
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

      const t1 = Date.now();
      const verification = await verifyPriceProof(proof, { userAddress: authorAddress, checkHash });
      timings.verifyMs = Date.now() - t1;
      if (!verification.ok) {
        if (consumedBudget) await refundPrimusLiveBudget(consumedBudget);
        sendJson(res, 422, {
          ok: false,
          stage: 'verify',
          error: verification.reason || 'Proof failed cryptographic verification',
          checks: verification.checks,
          timings
        });
        return true;
      }

      const t2 = Date.now();
      let snapshot;
      let history;
      if (proof.source === 'primus-live') {
        snapshot = await recordPriceSnapshot({
          proof,
          productMeta,
          author,
          authorAddress,
          checkHash
        });
        history = await listSnapshots({
          productKey: snapshot.productKey,
          region: snapshot.region,
          limit: 100
        });
      } else {
        const preview = await buildEphemeralPreviewSnapshot({
          proof,
          productMeta,
          author,
          authorAddress,
          checkHash
        });
        snapshot = preview.snapshot;
        history = preview.history;
      }
      timings.recordMs = Date.now() - t2;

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
      if (consumedBudget && code !== 429) {
        await refundPrimusLiveBudget(consumedBudget);
      }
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
