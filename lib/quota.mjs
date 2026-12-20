import crypto from 'node:crypto';
import { getPrimusQuotaLive, normalizeWalletAddress, ZERO_ADDRESS } from './proof.mjs';
import {
  acquireCooldownLock,
  claimAttestationDigest,
  clearCooldownLock,
  decrementCounter,
  getCooldownRemaining,
  getCounterValue,
  tryConsumeBudget
} from './store.mjs';

const POW_DIFFICULTY = Number(process.env.SHELFCUT_POW_DIFFICULTY || 3);

function getQuotaSecret(fallbackSecret) {
  return process.env.SESSION_SECRET || process.env.PRIMUS_APP_SECRET || fallbackSecret;
}

export function getQuotaConfig() {
  return {
    globalDailyLimit: Math.max(1, Number(process.env.PRIMUS_DAILY_GLOBAL_LIMIT || 25)),
    verifiedDailyLimit: Math.max(1, Number(process.env.PRIMUS_VERIFIED_DAILY_LIMIT || 6)),
    guestDailyLimit: Math.max(1, Number(process.env.PRIMUS_GUEST_IP_DAILY_LIMIT || 3)),
    ipHourlyLimit: Math.max(1, Number(process.env.PRIMUS_IP_HOURLY_LIMIT || 5)),
    cooldownSec: Math.max(0, Number(process.env.PRIMUS_MIN_COOLDOWN_SEC || 15)),
    powDifficulty: Math.max(1, Math.min(5, POW_DIFFICULTY))
  };
}

function getUtcDayKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function getUtcHourKey(now = new Date()) {
  return now.toISOString().slice(0, 13);
}

export function getClientIp(req) {
  const realIp = String(req.headers?.['x-real-ip'] || '').trim();
  if (realIp) return realIp;

  const forwarded = String(req.headers?.['x-forwarded-for'] || '').trim();
  if (forwarded) {
    const parts = forwarded.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

export function getClientFingerprint(req, session, fallbackSecret) {
  const rawIp = getClientIp(req);
  const ipHash = crypto
    .createHmac('sha256', getQuotaSecret(fallbackSecret))
    .update(rawIp)
    .digest('hex')
    .slice(0, 20);

  const addr = normalizeWalletAddress(session?.address);
  const walletKey = session?.verifiedAuth && addr !== ZERO_ADDRESS ? addr.toLowerCase() : null;
  return { ipHash, walletKey };
}

function signPow(obj, secret) {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyPowToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function issuePowChallenge(ipHash, fallbackSecret) {
  const cfg = getQuotaConfig();
  const secret = getQuotaSecret(fallbackSecret);
  const token = signPow(
    {
      nonce: crypto.randomBytes(12).toString('hex'),
      ipHash,
      difficulty: cfg.powDifficulty,
      exp: Date.now() + 3 * 60 * 1000
    },
    secret
  );
  return {
    token,
    difficulty: cfg.powDifficulty,
    prefix: '0'.repeat(cfg.powDifficulty),
    expiresInSec: 180
  };
}

export function verifyPowSolution({ token, answer, ipHash, fallbackSecret }) {
  const parsed = verifyPowToken(token, getQuotaSecret(fallbackSecret));
  if (!parsed || parsed.ipHash !== ipHash) {
    return { valid: false, reason: 'Verification challenge expired. Try submitting again.' };
  }
  const ans = String(answer ?? '');
  if (!ans || ans.length > 64) {
    return { valid: false, reason: 'Invalid browser verification challenge answer.' };
  }
  const digest = crypto.createHash('sha256').update(`${token}:${ans}`).digest('hex');
  const expectedPrefix = '0'.repeat(Number(parsed.difficulty || 3));
  if (!digest.startsWith(expectedPrefix)) {
    return { valid: false, reason: 'Browser verification challenge failed.' };
  }
  return { valid: true, nonce: parsed.nonce };
}

export function hasOwnerOverride(req, body) {
  const configured = (process.env.SHELFCUT_OWNER_KEY || '').trim();
  if (!configured) return false;
  const supplied = String(req.headers?.['x-shelfcut-owner-key'] || body?.ownerKey || '').trim();
  if (!supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(configured);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function getQuotaStatusForRequest(req, session, fallbackSecret) {
  const cfg = getQuotaConfig();
  const day = getUtcDayKey();
  const hour = getUtcHourKey();
  const { ipHash, walletKey } = getClientFingerprint(req, session, fallbackSecret);

  const isVerified = Boolean(session?.verifiedAuth);
  const clientLimit = isVerified ? cfg.verifiedDailyLimit : cfg.guestDailyLimit;
  const clientKey = walletKey ? `w:${walletKey}:${day}` : `g:${ipHash}:${day}`;

  const [globalUsed, ipHourlyUsed, clientUsed, cooldownSecRemaining, primusQuote] = await Promise.all([
    getCounterValue(`global:${day}`),
    getCounterValue(`iph:${ipHash}:${hour}`),
    getCounterValue(clientKey),
    getCooldownRemaining(`live:${ipHash}`),
    getPrimusQuotaLive()
  ]);

  return {
    verifiedSession: isVerified,
    clientDailyLimit: clientLimit,
    clientDailyUsed: clientUsed,
    clientDailyRemaining: Math.max(0, clientLimit - clientUsed),
    ipHourlyLimit: cfg.ipHourlyLimit,
    ipHourlyUsed,
    ipHourlyRemaining: Math.max(0, cfg.ipHourlyLimit - ipHourlyUsed),
    globalDailyLimit: cfg.globalDailyLimit,
    globalDailyUsed: globalUsed,
    globalDailyRemaining: Math.max(0, cfg.globalDailyLimit - globalUsed),
    cooldownSec: cfg.cooldownSec,
    cooldownRemainingSec: cooldownSecRemaining,
    primusAppRemainingQuota: primusQuote?.remainingQuota ?? null
  };
}

export async function refundPrimusLiveBudget(consumed) {
  if (!consumed) return;
  try {
    if (consumed.globalKey) await decrementCounter(consumed.globalKey);
    if (consumed.ipHourKey) await decrementCounter(consumed.ipHourKey);
    if (consumed.clientKey) await decrementCounter(consumed.clientKey);
    if (consumed.cooldownKey) await clearCooldownLock(consumed.cooldownKey);
  } catch {
    // Non-fatal cleanup
  }
}

export async function guardPrimusLiveRequest(req, session, body, fallbackSecret) {
  const cfg = getQuotaConfig();
  const { ipHash, walletKey } = getClientFingerprint(req, session, fallbackSecret);
  const ownerBypass = hasOwnerOverride(req, body);

  const primusQuote = await getPrimusQuotaLive();
  if (primusQuote && primusQuote.remainingQuota !== null && primusQuote.remainingQuota <= 0) {
    return {
      allowed: false,
      statusCode: 429,
      retryAfter: 3600,
      code: 'PRIMUS_APP_QUOTA_EMPTY',
      reason: 'Configured Primus App ID has 0 remaining quota.',
      quota: await getQuotaStatusForRequest(req, session, fallbackSecret)
    };
  }

  let consumed = null;

  if (!ownerBypass) {
    if (!session?.verifiedAuth && process.env.SHELFCUT_DISABLE_POW !== 'true') {
      const powCheck = verifyPowSolution({
        token: body?.powToken,
        answer: body?.powAnswer,
        ipHash,
        fallbackSecret
      });
      if (!powCheck.valid) {
        return { allowed: false, statusCode: 403, code: 'POW_REQUIRED', reason: powCheck.reason };
      }
      if (powCheck.nonce) {
        const freshPow = await claimAttestationDigest(`pow_${powCheck.nonce}`);
        if (!freshPow) {
          return {
            allowed: false,
            statusCode: 403,
            code: 'POW_REUSED',
            reason: 'Verification challenge was already used. Submit again for a fresh check.'
          };
        }
      }
    }

    const cooldownKey = `live:${ipHash}`;
    const cooldown = await acquireCooldownLock(cooldownKey, cfg.cooldownSec);
    if (!cooldown.ok) {
      return {
        allowed: false,
        statusCode: 429,
        retryAfter: cooldown.retryAfter,
        code: 'COOLDOWN',
        reason: `Wait ${cooldown.retryAfter}s between live Primus price checks.`,
        quota: await getQuotaStatusForRequest(req, session, fallbackSecret)
      };
    }

    const day = getUtcDayKey();
    const hour = getUtcHourKey();
    const isVerified = Boolean(session?.verifiedAuth);
    const clientLimit = isVerified ? cfg.verifiedDailyLimit : cfg.guestDailyLimit;
    const clientKey = walletKey ? `w:${walletKey}:${day}` : `g:${ipHash}:${day}`;
    const ipHourKey = `iph:${ipHash}:${hour}`;
    const globalKey = `global:${day}`;

    const clientBudget = await tryConsumeBudget(clientKey, clientLimit, 86400);
    if (!clientBudget.allowed) {
      await clearCooldownLock(cooldownKey);
      return {
        allowed: false,
        statusCode: 429,
        retryAfter: 3600,
        code: 'CLIENT_QUOTA_EXCEEDED',
        reason: isVerified
          ? `Daily live Primus limit (${clientLimit}/${clientLimit}) reached. Switch to Live Preview for extra checks.`
          : `Guest daily live Primus limit (${clientLimit}/${clientLimit}) reached. Connect a wallet for higher limits or use Live Preview.`,
        quota: await getQuotaStatusForRequest(req, session, fallbackSecret)
      };
    }

    const ipHourBudget = await tryConsumeBudget(ipHourKey, cfg.ipHourlyLimit, 3600);
    if (!ipHourBudget.allowed) {
      await decrementCounter(clientKey);
      await clearCooldownLock(cooldownKey);
      return {
        allowed: false,
        statusCode: 429,
        retryAfter: 1800,
        code: 'IP_HOURLY_EXCEEDED',
        reason: `Hourly live Primus limit (${cfg.ipHourlyLimit}/hr) reached for this IP.`,
        quota: await getQuotaStatusForRequest(req, session, fallbackSecret)
      };
    }

    const globalBudget = await tryConsumeBudget(globalKey, cfg.globalDailyLimit, 86400);
    if (!globalBudget.allowed) {
      await decrementCounter(ipHourKey);
      await decrementCounter(clientKey);
      await clearCooldownLock(cooldownKey);
      return {
        allowed: false,
        statusCode: 429,
        retryAfter: 3600,
        code: 'GLOBAL_DAILY_CAP',
        reason: `Shared daily live Primus cap (${cfg.globalDailyLimit}/day) reached. Live Preview mode remains available.`,
        quota: await getQuotaStatusForRequest(req, session, fallbackSecret)
      };
    }

    consumed = { clientKey, ipHourKey, globalKey, cooldownKey };
  }

  return {
    allowed: true,
    ownerBypass,
    consumed,
    quota: await getQuotaStatusForRequest(req, session, fallbackSecret)
  };
}
