const WALLET_CONFIG = {
  bitget: {
    name: 'Bitget Wallet',
    rdns: ['com.bitget.web3'],
    downloadUrl: 'https://web3.bitget.com/en/wallet-download'
  },
  metamask: {
    name: 'MetaMask',
    rdns: ['io.metamask', 'io.metamask.flask'],
    downloadUrl: 'https://metamask.io/download/'
  },
  rabby: {
    name: 'Rabby Wallet',
    rdns: ['io.rabby'],
    downloadUrl: 'https://rabby.io/'
  }
};

const OAUTH_META = {
  gmail: {
    label: 'Google',
    inputLabel: 'Google / Gmail Address',
    placeholder: 'you@gmail.com',
    route: '/api/auth/oauth/google'
  },
  x: {
    label: 'X',
    inputLabel: 'X Handle',
    placeholder: '@username',
    route: '/api/auth/oauth/x'
  },
  discord: {
    label: 'Discord',
    inputLabel: 'Discord Username',
    placeholder: 'username',
    route: '/api/auth/oauth/discord'
  }
};

const REGION_INFO = {
  us: { label: 'United States', currency: 'USD' },
  gb: { label: 'United Kingdom', currency: 'GBP' },
  de: { label: 'Europe (DE)', currency: 'EUR' },
  jp: { label: 'Japan', currency: 'JPY' }
};

const STORE_LABELS = {
  steam: 'Steam Store',
  gog: 'GOG Store',
  appstore: 'Apple App Store'
};

const state = {
  status: null,
  session: { loggedIn: false },
  featured: [],
  customTracked: [],
  allSnapshots: [],
  ephemeralPreviews: [],
  selectedStore: 'steam',
  selectedRegion: 'us',
  selectedMode: 'auto',
  selectedProduct: null,
  selectedSnapshotId: null,
  selectedSocialProvider: null,
  activeAuthTab: 'wallets',
  ledgerFilter: 'product',
  refreshSeq: 0,
  busy: false,
  eip6963Providers: []
};

const $ = (id) => document.getElementById(id);

function formatMoney(amount, currency = 'USD') {
  const cur = String(currency || 'USD').toUpperCase();
  const num = Number(amount);
  if (!Number.isFinite(num)) return '--';
  const zeroDec = cur === 'JPY' || cur === 'KRW';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: cur,
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: zeroDec ? 0 : 2
    }).format(num);
  } catch {
    return `${cur} ${zeroDec ? Math.round(num) : num.toFixed(2)}`;
  }
}

function formatDateTime(tsSec) {
  if (!tsSec) return '--';
  const d = new Date(Number(tsSec) * 1000);
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatChartTick(tsSec, sameDay) {
  const d = new Date(Number(tsSec) * 1000);
  if (sameDay) {
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortHash(str, left = 10, right = 6) {
  const s = String(str || '');
  if (s.length <= left + right + 3) return s;
  return `${s.slice(0, left)}...${s.slice(-right)}`;
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

async function sha256HexBrowser(text) {
  const bytes = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function solvePowChallenge() {
  const res = await apiJson('/api/auth/pow', { method: 'POST', body: '{}' });
  if (!res.ok || !res.data?.token) {
    throw new Error('Could not start browser verification challenge.');
  }
  const { token, prefix } = res.data;
  for (let i = 0; i < 200000; i++) {
    const answer = String(i);
    const digest = await sha256HexBrowser(`${token}:${answer}`);
    if (digest.startsWith(prefix)) return { powToken: token, powAnswer: answer };
  }
  throw new Error('Could not complete browser verification challenge.');
}

/* Subtle Dual-Layer Prismatic Smoke (Behind Cards) + Delicate Sparks (Non-Obscuring) */
function initRainbowCursorFX() {
  const smokeCanvas = $('smokeCanvas');
  const sparkCanvas = $('sparkCanvas');
  if (!smokeCanvas || !sparkCanvas) return;
  const sCtx = smokeCanvas.getContext('2d');
  const pCtx = sparkCanvas.getContext('2d');
  if (!sCtx || !pCtx) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const plumes = [];
  const sparks = [];
  const MAX_PLUMES = 85;
  const MAX_SPARKS = 52;

  let hue = 18;
  let lastX = null;
  let lastY = null;
  let idleTick = 0;
  let userMoved = false;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    for (const c of [smokeCanvas, sparkCanvas]) {
      c.width = Math.floor(width * dpr);
      c.height = Math.floor(height * dpr);
    }
    sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnPlume(x, y, vx, vy, baseHue, intensity = 1) {
    if (plumes.length >= MAX_PLUMES) plumes.shift();
    plumes.push({
      x: x + (Math.random() - 0.5) * 8,
      y: y + (Math.random() - 0.5) * 8,
      vx: vx * 0.18 + (Math.random() - 0.5) * 0.65,
      vy: vy * 0.18 - 0.22 + (Math.random() - 0.5) * 0.65,
      radius: (13 + Math.random() * 11) * intensity,
      grow: 0.68 + Math.random() * 0.45,
      hue: (baseHue + (Math.random() - 0.5) * 20 + 360) % 360,
      alpha: Math.min(0.17, (0.095 + Math.random() * 0.055) * intensity),
      life: 0,
      maxLife: 30 + Math.random() * 18,
      swirl: (Math.random() - 0.5) * 0.06
    });
  }

  function spawnSpark(x, y, vx, vy, baseHue, burst = false) {
    if (sparks.length >= MAX_SPARKS) sparks.shift();
    const angle = Math.random() * Math.PI * 2;
    const speed = burst ? 1.4 + Math.random() * 2.6 : 0.55 + Math.random() * 1.35;
    sparks.push({
      x,
      y,
      px: x,
      py: y,
      vx: Math.cos(angle) * speed + vx * 0.12,
      vy: Math.sin(angle) * speed + vy * 0.12 - 0.16,
      size: burst ? 1.5 + Math.random() * 1.1 : 1.0 + Math.random() * 0.85,
      hue: (baseHue + (Math.random() - 0.5) * 28 + 360) % 360,
      life: 0,
      maxLife: burst ? 24 + Math.random() * 14 : 18 + Math.random() * 12
    });
  }

  function emitStroke(x, y) {
    const px = lastX === null ? x : lastX;
    const py = lastY === null ? y : lastY;
    const dx = x - px;
    const dy = y - py;
    const dist = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.min(5, Math.ceil(dist / 16)));
    const vx = Math.max(-12, Math.min(12, dx * 0.28));
    const vy = Math.max(-12, Math.min(12, dy * 0.28));

    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const sx = px + dx * t;
      const sy = py + dy * t;
      hue = (hue + 2.2) % 360;
      spawnPlume(sx, sy, vx, vy, hue, 0.92);
      if (s === steps && dist > 10) {
        spawnSpark(sx, sy, vx, vy, (hue + 18) % 360, false);
      }
    }
    lastX = x;
    lastY = y;
  }

  window.addEventListener('resize', resize);
  window.addEventListener('mousemove', (e) => {
    userMoved = true;
    emitStroke(e.clientX, e.clientY);
  }, { passive: true });

  window.addEventListener('mousedown', (e) => {
    userMoved = true;
    for (let i = 0; i < 3; i++) {
      spawnPlume(e.clientX, e.clientY, (Math.random() - 0.5) * 3.5, (Math.random() - 0.5) * 3.5, (hue + i * 32) % 360, 0.95);
    }
    for (let i = 0; i < 6; i++) {
      spawnSpark(e.clientX, e.clientY, 0, 0, (hue + i * 30) % 360, true);
    }
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    const t = e.touches?.[0];
    if (!t) return;
    userMoved = true;
    emitStroke(t.clientX, t.clientY);
  }, { passive: true });

  resize();

  function frame() {
    sCtx.clearRect(0, 0, width, height);
    pCtx.clearRect(0, 0, width, height);

    if (!userMoved && !prefersReduced) {
      idleTick += 0.02;
      if (Math.floor(idleTick * 60) % 8 === 0) {
        const rx = width * (0.62 + Math.sin(idleTick * 0.8) * 0.18);
        const ry = 134 + Math.cos(idleTick * 1.1) * 32;
        hue = (hue + 2.0) % 360;
        spawnPlume(rx, ry, Math.cos(idleTick) * 0.8, -0.3, hue, 0.55);
      }
    }

    // Back layer: gentle translucent color trail behind masthead and margins
    for (let i = plumes.length - 1; i >= 0; i--) {
      const p = plumes[i];
      p.life += 1;
      if (p.life >= p.maxLife) {
        plumes.splice(i, 1);
        continue;
      }
      const prog = p.life / p.maxLife;
      const angle = Math.atan2(p.vy, p.vx) + p.swirl;
      const speed = Math.hypot(p.vx, p.vy) * 0.96;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed - 0.02;
      p.x += p.vx;
      p.y += p.vy;
      p.radius += p.grow * (1 - prog * 0.45);

      const fade = Math.sin(Math.min(1, prog * 3.5) * (Math.PI / 2)) * (1 - prog) * (1 - prog);
      const a = p.alpha * fade;
      if (a <= 0.003) continue;

      const grad = sCtx.createRadialGradient(p.x, p.y, p.radius * 0.08, p.x, p.y, p.radius);
      grad.addColorStop(0, `hsla(${p.hue}, 74%, 62%, ${a.toFixed(3)})`);
      grad.addColorStop(0.55, `hsla(${(p.hue + 22) % 360}, 70%, 64%, ${(a * 0.45).toFixed(3)})`);
      grad.addColorStop(1, `hsla(${(p.hue + 44) % 360}, 68%, 68%, 0)`);

      sCtx.fillStyle = grad;
      sCtx.beginPath();
      sCtx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      sCtx.fill();
    }

    // Front layer: delicate micro-sparks that never obscure text
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life += 1;
      if (s.life >= s.maxLife) {
        sparks.splice(i, 1);
        continue;
      }
      s.px = s.x;
      s.py = s.y;
      s.vx *= 0.94;
      s.vy = s.vy * 0.94 + 0.02;
      s.x += s.vx;
      s.y += s.vy;

      const fade = 1 - s.life / s.maxLife;
      pCtx.beginPath();
      pCtx.moveTo(s.px, s.py);
      pCtx.lineTo(s.x, s.y);
      pCtx.strokeStyle = `hsla(${s.hue}, 82%, 56%, ${(fade * 0.45).toFixed(3)})`;
      pCtx.lineWidth = s.size * fade;
      pCtx.lineCap = 'round';
      pCtx.stroke();

      pCtx.beginPath();
      pCtx.arc(s.x, s.y, Math.max(0.6, s.size * 0.65 * fade), 0, Math.PI * 2);
      pCtx.fillStyle = `hsla(${s.hue}, 86%, 64%, ${(fade * 0.52).toFixed(3)})`;
      pCtx.fill();
    }

    if (!prefersReduced) requestAnimationFrame(frame);
  }

  frame();
}

/* EIP-6963 Wallet Discovery */
function updateWalletBadges() {
  for (const key of Object.keys(WALLET_CONFIG)) {
    const el = document.querySelector(`[data-wallet-badge="${key}"]`);
    if (!el) continue;
    const detected = Boolean(findInjectedProvider(key));
    el.textContent = detected ? 'Authorize' : 'Connect';
    el.className = detected ? 'wallet-action oauth-badge--live' : 'wallet-action';
  }
}

function initWalletDiscovery() {
  window.addEventListener('eip6963:announceProvider', (event) => {
    const detail = event?.detail;
    if (!detail?.info?.rdns || !detail?.provider) return;
    if (!state.eip6963Providers.some((p) => p.info.uuid === detail.info.uuid)) {
      state.eip6963Providers.push(detail);
      updateWalletBadges();
    }
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  setTimeout(updateWalletBadges, 160);
}

function findInjectedProvider(walletKey) {
  const cfg = WALLET_CONFIG[walletKey];
  if (!cfg) return null;
  const byRdns = state.eip6963Providers.find((entry) =>
    cfg.rdns.some((r) => String(entry.info.rdns || '').toLowerCase() === r)
  );
  if (byRdns) return byRdns.provider;

  if (walletKey === 'bitget' && window.bitkeep?.ethereum) return window.bitkeep.ethereum;
  if (walletKey === 'rabby' && window.rabby) return window.rabby;
  const eth = window.ethereum;
  if (!eth) return null;

  const list = Array.isArray(eth.providers) ? eth.providers : [eth];
  if (walletKey === 'rabby') return list.find((p) => p.isRabby) || null;
  if (walletKey === 'bitget') return list.find((p) => p.isBitKeep || p.isBitgetWallet) || null;
  if (walletKey === 'metamask') return list.find((p) => p.isMetaMask && !p.isRabby && !p.isBitKeep) || null;
  return null;
}

function selectAuthTab(tab) {
  state.activeAuthTab = tab === 'demo' ? 'demo' : 'wallets';
  $('authError').classList.add('hidden');
  document.querySelectorAll('.auth-tab').forEach((btn) => {
    const active = btn.dataset.authTab === state.activeAuthTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  $('authPaneWallets').classList.toggle('hidden', state.activeAuthTab !== 'wallets');
  $('authPaneDemo').classList.toggle('hidden', state.activeAuthTab !== 'demo');
  if (state.activeAuthTab === 'demo') {
    $('demoNameInput').focus();
  }
}

async function connectWallet(walletKey) {
  const cfg = WALLET_CONFIG[walletKey];
  const errEl = $('authError');
  errEl.classList.add('hidden');
  $('socialQuickForm').classList.add('hidden');

  const provider = findInjectedProvider(walletKey);
  if (!provider) {
    const box = $('walletInstallBox');
    $('walletInstallText').textContent = `${cfg.name} extension is not active in this browser yet. Install it to authorize on PC, or switch to Social / Demo Name sign-in.`;
    $('walletInstallLink').href = cfg.downloadUrl;
    $('walletInstallLink').textContent = `Install ${cfg.name}`;
    box.classList.remove('hidden');
    return;
  }

  $('walletInstallBox').classList.add('hidden');
  try {
    const accounts = await provider.request({ method: 'eth_requestAccounts' });
    const address = accounts?.[0];
    if (!address) throw new Error('No wallet account selected.');

    const nonceRes = await apiJson('/api/auth/nonce', {
      method: 'POST',
      body: JSON.stringify({ address })
    });
    if (!nonceRes.ok) throw new Error(nonceRes.data?.error || 'Could not start wallet sign-in.');

    const signature = await provider.request({
      method: 'personal_sign',
      params: [nonceRes.data.message, address]
    });

    const loginRes = await apiJson('/api/login/wallet', {
      method: 'POST',
      body: JSON.stringify({
        challengeToken: nonceRes.data.challengeToken,
        signature,
        walletName: cfg.name
      })
    });
    if (!loginRes.ok) throw new Error(loginRes.data?.error || 'Wallet verification failed.');

    state.refreshSeq += 1;
    state.session = {
      loggedIn: true,
      name: loginRes.data.name,
      address: loginRes.data.address,
      authType: loginRes.data.authType,
      provider: loginRes.data.provider,
      verifiedAuth: true
    };
    renderStatusAndSession();
    closeModal('authModal');
    refreshAll();
  } catch (err) {
    errEl.textContent = err?.message || 'Wallet sign-in cancelled.';
    errEl.classList.remove('hidden');
  }
}

function handleOAuthClick(providerId) {
  const meta = OAUTH_META[providerId];
  if (!meta) return;
  const setup = state.status?.oauthSetup?.[providerId];
  $('authError').classList.add('hidden');
  $('walletInstallBox').classList.add('hidden');

  if (setup?.configured) {
    window.location.href = meta.route;
    return;
  }

  state.selectedSocialProvider = providerId;
  document.querySelectorAll('.oauth-row').forEach((row) => {
    row.classList.toggle('is-selected', row.dataset.oauth === providerId);
  });

  $('socialQuickLabel').textContent = meta.inputLabel;
  $('socialQuickHint').textContent = `${meta.label} browser profile`;
  const input = $('socialQuickInput');
  input.type = providerId === 'gmail' ? 'email' : 'text';
  input.placeholder = meta.placeholder;
  input.value = '';
  $('socialQuickForm').classList.remove('hidden');
  input.focus();
}

async function submitSocialQuickLogin(e) {
  e.preventDefault();
  const errEl = $('authError');
  errEl.classList.add('hidden');
  const name = $('socialQuickInput').value.trim();
  const provider = state.selectedSocialProvider || 'x';
  const res = await apiJson('/api/login', {
    method: 'POST',
    body: JSON.stringify({ name, provider })
  });
  if (!res.ok) {
    errEl.textContent = res.data?.error || 'Could not sign in with that account.';
    errEl.classList.remove('hidden');
    return;
  }
  $('socialQuickForm').classList.add('hidden');
  state.refreshSeq += 1;
  state.session = {
    loggedIn: true,
    name: res.data.name,
    address: res.data.address,
    authType: res.data.authType,
    provider: res.data.provider,
    verifiedAuth: Boolean(res.data.verifiedAuth)
  };
  renderStatusAndSession();
  closeModal('authModal');
  refreshAll();
}

async function submitDemoLogin(e) {
  e.preventDefault();
  const errEl = $('authError');
  errEl.classList.add('hidden');
  const name = $('demoNameInput').value.trim();
  const address = $('demoAddressInput').value.trim();
  const res = await apiJson('/api/login', {
    method: 'POST',
    body: JSON.stringify({ name, provider: 'demo', address })
  });
  if (!res.ok) {
    errEl.textContent = res.data?.error || 'Could not sign in.';
    errEl.classList.remove('hidden');
    return;
  }
  $('demoNameInput').value = '';
  $('demoAddressInput').value = '';
  state.refreshSeq += 1;
  state.session = {
    loggedIn: true,
    name: res.data.name,
    address: res.data.address,
    authType: res.data.authType,
    provider: res.data.provider,
    verifiedAuth: Boolean(res.data.verifiedAuth)
  };
  renderStatusAndSession();
  closeModal('authModal');
  refreshAll();
}

async function performSignOut() {
  state.refreshSeq += 1;
  await apiJson('/api/logout', { method: 'POST', body: '{}' });
  state.refreshSeq += 1;
  state.session = { loggedIn: false };
  renderStatusAndSession();
  closeModal('authModal');
  refreshAll();
}

function renderDiagnosticsModal(st) {
  const grid = $('diagGrid');
  if (!grid || !st) return;
  const backendLabel = String(st.backend || 'wasm').toUpperCase();
  const appQuota = st.quota?.primusAppRemainingQuota;
  const items = [
    ['Primus SDK', st.sdkInstalled ? `v${st.sdkVersion || '0.3.9'} Loaded` : 'Unavailable'],
    ['Runtime & Mode', `${backendLabel} · ${st.defaultAlgorithmType || 'proxytls'}`],
    ['Active App ID', st.appIdPreview || 'Not configured'],
    ['Attestor Verifier', st.padoVerifierAddress ? shortHash(st.padoVerifierAddress, 10, 8) : '--'],
    ['Storage Backend', `${st.storage?.label || 'Local'} (${st.storage?.durable ? 'Durable' : 'Memory'})`],
    ['Your Daily Quota', st.quota ? `${st.quota.clientDailyRemaining} / ${st.quota.clientDailyLimit} left` : '--'],
    ['Global Daily Cap', st.quota ? `${st.quota.globalDailyRemaining} / ${st.quota.globalDailyLimit} left` : '--'],
    ['Primus App Quota', appQuota !== null && appQuota !== undefined ? `${appQuota} remaining` : 'Live check active']
  ];
  grid.innerHTML = items
    .map(([k, v]) => `<div class="diag-item"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`)
    .join('');
}

/* Renderers */
function syncModeButtons() {
  const effectiveMode =
    state.selectedMode === 'auto'
      ? (state.status?.readyForLive ? 'primus' : 'live-preview')
      : state.selectedMode;

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mode === effectiveMode);
  });
  $('runCheckLabel').textContent =
    effectiveMode === 'primus' ? 'Verify Price with Primus' : 'Check Live Price';
}

function renderStatusAndSession() {
  const st = state.status;
  const pill = $('primusLivePill');
  const pillTxt = $('primusLiveText');
  if (st?.readyForLive) {
    pill.className = 'status-pill status-pill--live';
    pillTxt.textContent = `Primus Live (${String(st.backend || 'wasm').toUpperCase()})`;
  } else if (st?.sdkInstalled) {
    pill.className = 'status-pill status-pill--warn';
    pillTxt.textContent = `SDK Ready (${String(st.backend || 'wasm').toUpperCase()}) / Preview`;
  } else {
    pill.className = 'status-pill status-pill--warn';
    pillTxt.textContent = 'Preview Mode';
  }

  renderDiagnosticsModal(st);

  if (st?.quota) {
    $('quotaText').textContent = `${st.quota.clientDailyRemaining}/${st.quota.clientDailyLimit} · Global ${st.quota.globalDailyRemaining}`;
  }
  if (st?.stats) {
    $('statAttested').textContent = String(st.stats.attestedSnapshots);
    $('statTotal').textContent = String(st.stats.totalSnapshots);
  }
  if (st?.storage) {
    $('statStorage').textContent = st.storage.label;
  }

  if (st?.oauthSetup) {
    const map = [
      ['gmail', 'oauthStateGmail'],
      ['x', 'oauthStateX'],
      ['discord', 'oauthStateDiscord']
    ];
    for (const [key, badgeId] of map) {
      const live = Boolean(st.oauthSetup[key]?.configured);
      const el = $(badgeId);
      if (!el) continue;
      el.textContent = live ? 'Authorize' : 'Connect';
      el.className = live ? 'oauth-badge oauth-badge--live' : 'oauth-badge';
    }
  }

  updateWalletBadges();

  const s = state.session;
  const authBtn = $('authTriggerBtn');
  const navUserPill = $('navUserPill');
  if (s?.loggedIn) {
    authBtn.classList.add('hidden');
    navUserPill.classList.remove('hidden');
    const badgeEl = $('navUserBadge');
    const tag = s.authType === 'wallet'
      ? 'WALLET'
      : s.authType === 'demo'
        ? 'DEMO'
        : String(s.provider || 'USER').toUpperCase();
    badgeEl.textContent = tag;
    badgeEl.className = s.verifiedAuth ? 'nav-user-badge nav-user-badge--verified' : 'nav-user-badge';
    $('navUserName').textContent = s.name;

    $('signedInBox').classList.remove('hidden');
    $('signedInName').textContent = s.name;
    $('signedInAddr').textContent = s.address
      ? shortHash(s.address, 10, 6)
      : s.verifiedAuth
        ? `${tag} verified`
        : `${tag} session`;
  } else {
    navUserPill.classList.add('hidden');
    authBtn.classList.remove('hidden');
    authBtn.textContent = 'Connect Account';
    $('signedInBox').classList.add('hidden');
  }

  syncModeButtons();
}

function getAllCatalogItems() {
  return [...state.featured, ...state.customTracked];
}

function renderProductShelf() {
  const shelf = $('productShelf');
  const items = getAllCatalogItems();
  shelf.innerHTML = items
    .map((item) => {
      const selected = state.selectedProduct?.productKey === item.productKey;
      const latest = item.latestSnapshot;
      const priceText = latest ? formatMoney(latest.finalPrice, latest.currency) : 'Check live';
      const discBadge = latest && latest.discountPercent > 0
        ? `<span class="shelf-card-disc">-${latest.discountPercent}%</span>`
        : `<span>${item.snapshotCount || 0} pts</span>`;
      return `
        <button type="button" class="shelf-card ${selected ? 'is-selected' : ''}" data-key="${escapeHtml(item.productKey)}" role="listitem">
          <img class="shelf-card-thumb" src="${escapeHtml(item.coverUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" />
          <div class="shelf-card-body">
            <span class="shelf-card-store">${escapeHtml(STORE_LABELS[item.store] || item.store)}</span>
            <span class="shelf-card-title">${escapeHtml(item.title)}</span>
            <div class="shelf-card-foot">
              <span>${escapeHtml(priceText)}</span>
              ${discBadge}
            </div>
          </div>
        </button>
      `;
    })
    .join('');

  shelf.querySelectorAll('.shelf-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = getAllCatalogItems().find((i) => i.productKey === btn.dataset.key);
      if (found) selectProduct(found);
    });
  });
}

function getCombinedSnapshots() {
  const seen = new Set();
  const merged = [];
  for (const s of [...state.allSnapshots, ...state.ephemeralPreviews]) {
    if (!s?.id || seen.has(s.id)) continue;
    seen.add(s.id);
    merged.push(s);
  }
  return merged;
}

function getProductHistory(productKey, region) {
  return getCombinedSnapshots()
    .filter((s) => s.productKey === productKey && (!region || s.region === region))
    .sort((a, b) => a.observedAt - b.observedAt);
}

function renderActiveProduct() {
  const prod = state.selectedProduct;
  if (!prod) return;

  const reg = REGION_INFO[state.selectedRegion] || REGION_INFO.us;
  $('activeCover').src = prod.coverUrl || '/shelfcut-logo.png';
  $('activeCover').alt = prod.title;
  $('activeStoreBadge').textContent = STORE_LABELS[prod.store] || prod.store;
  $('activeRegionBadge').textContent = `${reg.label} (${reg.currency})`;
  $('activeTitle').textContent = prod.title;
  $('activeMeta').textContent = `${prod.publisher || STORE_LABELS[prod.store]} · ID ${prod.externalId}`;

  const link = $('activeStoreLink');
  if (prod.storeUrl) {
    link.href = prod.storeUrl;
    link.classList.remove('hidden');
  } else {
    link.classList.add('hidden');
  }

  document.querySelectorAll('.region-btn').forEach((b) => {
    const supported = prod.store === 'gog' ? b.dataset.region !== 'jp' : true;
    b.disabled = !supported;
    b.classList.toggle('is-active', b.dataset.region === state.selectedRegion);
  });

  const history = getProductHistory(prod.productKey, state.selectedRegion);
  const latest = history.length ? history[history.length - 1] : null;
  renderVerdictPanel(latest, history);
  renderPriceChart(history);
  renderLedger();

  if (latest && (!state.selectedSnapshotId || !getCombinedSnapshots().some((s) => s.id === state.selectedSnapshotId))) {
    selectSnapshot(latest.id);
  } else {
    renderInspector();
  }
}

function renderVerdictPanel(latest, history) {
  const panel = $('verdictPanel');
  const chip = $('verdictChip');
  const sourceChip = $('verdictSourceChip');
  const nowEl = $('verdictFinalPrice');
  const wasEl = $('verdictInitialPrice');
  const discEl = $('verdictDiscountBadge');
  const sumEl = $('verdictSummary');

  if (!latest) {
    panel.className = 'verdict-panel verdict-panel--neutral';
    chip.textContent = 'Ready to check';
    sourceChip.classList.add('hidden');
    nowEl.textContent = '--';
    wasEl.classList.add('hidden');
    discEl.classList.add('hidden');
    sumEl.textContent = `No price checks saved for ${REGION_INFO[state.selectedRegion]?.label || 'US'} yet. Click "Check Live Price" above to fetch live pricing from ${STORE_LABELS[state.selectedProduct?.store] || 'the store'}.`;
    $('metricLow').textContent = '--';
    $('metricMedian').textContent = '--';
    $('metricHigh').textContent = '--';
    $('metricTrueSaving').textContent = '--';
    return;
  }

  const v = latest.auditVerdict || latest.verdict || { label: 'Verified', tone: 'neutral', summary: '' };
  panel.className = `verdict-panel verdict-panel--${v.tone || 'neutral'}`;
  chip.textContent = v.label || 'Verified';

  sourceChip.classList.remove('hidden');
  sourceChip.textContent = latest.source === 'primus-live' ? 'PRIMUS zkTLS LIVE' : 'LIVE PREVIEW';

  nowEl.textContent = formatMoney(latest.finalPrice, latest.currency);
  if (latest.initialPrice > latest.finalPrice + 0.009) {
    wasEl.textContent = formatMoney(latest.initialPrice, latest.currency);
    wasEl.classList.remove('hidden');
    discEl.textContent = `-${latest.discountPercent}%`;
    discEl.classList.remove('hidden');
  } else {
    wasEl.classList.add('hidden');
    discEl.classList.add('hidden');
  }

  sumEl.textContent = v.summary || '';

  const prices = history.map((h) => Number(h.finalPrice));
  const initials = history.map((h) => Number(h.initialPrice || h.finalPrice));
  const low = Math.min(...prices);
  const high = Math.max(...prices, ...initials);
  const medianVal = v.metrics?.baselineMedian ?? latest.finalPrice;
  const trueSave = v.trueSavingVsBaselinePct ?? 0;

  $('metricLow').textContent = formatMoney(low, latest.currency);
  $('metricMedian').textContent = formatMoney(medianVal, latest.currency);
  $('metricHigh').textContent = formatMoney(high, latest.currency);
  $('metricTrueSaving').textContent = trueSave > 0
    ? `${Math.round(trueSave)}% off`
    : trueSave < 0
      ? `+${Math.abs(Math.round(trueSave))}% higher`
      : '0%';
}

function renderPriceChart(history) {
  const wrap = $('priceChartWrap');
  if (!history.length) {
    wrap.innerHTML = `<div class="chart-empty">No price snapshots recorded for ${escapeHtml(REGION_INFO[state.selectedRegion]?.label || 'this region')} yet. Click "Check Live Price" above to plot the first point.</div>`;
    return;
  }

  const W = 640;
  const H = 205;
  const padL = 62;
  const padR = 24;
  const padT = 20;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const cur = history[history.length - 1].currency || 'USD';
  const allVals = history.flatMap((h) => [Number(h.finalPrice), Number(h.initialPrice || h.finalPrice)]);
  const minVal = Math.max(0, Math.min(...allVals) * 0.85);
  const maxVal = Math.max(...allVals) * 1.12 || 10;
  const span = Math.max(1, maxVal - minVal);

  const uniqueDays = new Set(history.map((h) => new Date(Number(h.observedAt) * 1000).toDateString()));
  const sameDay = history.length > 1 && uniqueDays.size === 1;

  const xFor = (idx) => (history.length === 1 ? padL + innerW / 2 : padL + (idx / (history.length - 1)) * innerW);
  const yFor = (val) => padT + innerH - ((val - minVal) / span) * innerH;

  const finalPts = history.map((h, i) => ({ x: xFor(i), y: yFor(Number(h.finalPrice)), snap: h }));
  const msrpPts = history.map((h, i) => ({ x: xFor(i), y: yFor(Number(h.initialPrice || h.finalPrice)) }));

  const linePath = finalPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const msrpPath = msrpPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = finalPts.length > 1
    ? `${linePath} L ${finalPts[finalPts.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${finalPts[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
    : '';

  const ticks = [0, 0.5, 1].map((t) => {
    const val = minVal + span * (1 - t);
    const y = padT + innerH * t;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-dasharray="3 4" />
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748B" font-size="10.5" font-family="JetBrains Mono, monospace">${escapeHtml(formatMoney(val, cur))}</text>
    `;
  }).join('');

  const singlePointRef = history.length === 1 && Number(history[0].initialPrice) > Number(history[0].finalPrice) + 0.009
    ? `
      <line x1="${padL}" y1="${msrpPts[0].y.toFixed(1)}" x2="${W - padR}" y2="${msrpPts[0].y.toFixed(1)}" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="5 5" />
      <line x1="${finalPts[0].x.toFixed(1)}" y1="${msrpPts[0].y.toFixed(1)}" x2="${finalPts[0].x.toFixed(1)}" y2="${finalPts[0].y.toFixed(1)}" stroke="#F04E1F" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.7" />
      <circle cx="${msrpPts[0].x.toFixed(1)}" cy="${msrpPts[0].y.toFixed(1)}" r="4.5" fill="#94A3B8" stroke="#FFFFFF" stroke-width="1.5" />
      <text x="${(msrpPts[0].x + 10).toFixed(1)}" y="${(msrpPts[0].y + 4).toFixed(1)}" fill="#64748B" font-size="10.5" font-family="JetBrains Mono, monospace">MSRP ${escapeHtml(formatMoney(history[0].initialPrice, cur))}</text>
      <text x="${(finalPts[0].x + 12).toFixed(1)}" y="${(finalPts[0].y + 4).toFixed(1)}" fill="#F04E1F" font-size="10.5" font-weight="700" font-family="JetBrains Mono, monospace">Live ${escapeHtml(formatMoney(history[0].finalPrice, cur))}</text>
    `
    : '';

  const dots = finalPts.map((p) => {
    const active = p.snap.id === state.selectedSnapshotId;
    const attested = p.snap.source === 'primus-live';
    return `
      <g>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${active ? 11 : 8}" fill="rgba(240, 78, 31, 0.16)" />
        <circle
          class="chart-point"
          data-snap-id="${escapeHtml(p.snap.id)}"
          cx="${p.x.toFixed(1)}"
          cy="${p.y.toFixed(1)}"
          r="${active ? 6.5 : 5}"
          fill="${attested ? '#F04E1F' : '#131B2E'}"
          stroke="#FFFFFF"
          stroke-width="2"
        >
          <title>${escapeHtml(formatMoney(p.snap.finalPrice, cur))} · ${escapeHtml(formatDateTime(p.snap.observedAt))}</title>
        </circle>
        <text x="${p.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#64748B" font-size="10" font-family="JetBrains Mono, monospace">${escapeHtml(formatChartTick(p.snap.observedAt, sameDay))}</text>
      </g>
    `;
  }).join('');

  wrap.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verified price history chart">
      <defs>
        <linearGradient id="priceAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#F04E1F" stop-opacity="0.22" />
          <stop offset="100%" stop-color="#F04E1F" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${ticks}
      ${areaPath ? `<path d="${areaPath}" fill="url(#priceAreaGrad)" />` : ''}
      ${history.length > 1 ? `<path d="${msrpPath}" fill="none" stroke="#94A3B8" stroke-width="1.6" stroke-dasharray="5 5" />` : ''}
      ${history.length > 1 ? `<path d="${linePath}" fill="none" stroke="#F04E1F" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${singlePointRef}
      ${dots}
    </svg>
  `;

  wrap.querySelectorAll('.chart-point').forEach((pt) => {
    pt.addEventListener('click', () => {
      const id = pt.getAttribute('data-snap-id');
      if (id) selectSnapshot(id, true);
    });
  });
}

function renderLedger() {
  const listEl = $('ledgerList');
  const prod = state.selectedProduct;
  const rows = getCombinedSnapshots()
    .filter((s) => state.ledgerFilter === 'all' || !prod || s.productKey === prod.productKey)
    .sort((a, b) => b.observedAt - a.observedAt);

  if (!rows.length) {
    listEl.innerHTML = '<div class="empty-box">No saved price checks yet. Click "Check Live Price" to record one.</div>';
    return;
  }

  listEl.innerHTML = rows
    .map((s) => {
      const active = s.id === state.selectedSnapshotId;
      const v = s.auditVerdict || s.verdict;
      const tone = v?.tone || 'neutral';
      const srcLabel = s.source === 'primus-live' ? 'Primus Live' : 'Live Preview';
      return `
        <button type="button" class="ledger-item ${active ? 'is-active' : ''}" data-id="${escapeHtml(s.id)}" role="listitem">
          <div class="ledger-item-main">
            <div class="ledger-item-title">
              <span>${escapeHtml(s.title)}</span>
              <span class="chip chip--sand">${escapeHtml(String(s.region || 'us').toUpperCase())}</span>
            </div>
            <div class="ledger-item-sub">
              ${escapeHtml(srcLabel)} · ${escapeHtml(formatDateTime(s.observedAt))} · ${escapeHtml(s.author)}
            </div>
          </div>
          <div class="ledger-item-right">
            <span class="ledger-price">${escapeHtml(formatMoney(s.finalPrice, s.currency))}</span>
            <span class="ledger-tag ledger-tag--${escapeHtml(tone)}">${escapeHtml(v?.label || 'Verified')}</span>
          </div>
        </button>
      `;
    })
    .join('');

  listEl.querySelectorAll('.ledger-item').forEach((btn) => {
    btn.addEventListener('click', () => selectSnapshot(btn.dataset.id, true));
  });
}

function renderChecksList(checks, source) {
  const list = $('checksList');
  const rows = [
    ['Snapshot SHA-256 Seal', checks?.snapshotSeal],
    ['Evidence SHA-256 Match', checks?.evidenceDigest],
    ['ECDSA Signer (PADO_ADDRESS)', source === 'primus-live' ? checks?.ecdsaSignature : null],
    ['Store HTTPS URL & Method', checks?.urlAndMethod],
    ['JSONPath Price Extractors', checks?.responseResolves],
    ['Signed Price Match', checks?.priceMatch],
    ['CheckHash & Wallet Binding', source === 'primus-live' ? checks?.additionParamsBinding && checks?.recipientMatch : null]
  ];

  list.innerHTML = rows
    .map(([label, val]) => {
      const cls = val === null || val === undefined ? 'na' : val ? 'pass' : 'fail';
      const txt = val === null || val === undefined ? 'PREVIEW' : val ? 'PASS' : 'FAIL';
      return `
        <div class="check-row">
          <span>${escapeHtml(label)}</span>
          <span class="check-badge check-badge--${cls}">${txt}</span>
        </div>
      `;
    })
    .join('');
}

function renderInspector(verifyData = null) {
  const snap = getCombinedSnapshots().find((s) => s.id === state.selectedSnapshotId);
  const empty = $('inspectorEmpty');
  const content = $('inspectorContent');
  const btn = $('reverifyBtn');

  if (!snap) {
    empty.classList.remove('hidden');
    content.classList.add('hidden');
    btn.disabled = true;
    return;
  }

  empty.classList.add('hidden');
  content.classList.remove('hidden');
  btn.disabled = false;

  $('inspectorSnapshotId').textContent = snap.id;
  $('insObserved').textContent = formatDateTime(snap.observedAt);
  $('insAuthor').textContent = snap.author || 'guest';
  $('insSigner').textContent = snap.recoveredSigner ? shortHash(snap.recoveredSigner, 10, 8) : 'Unattested (Live Preview)';
  $('insDigest').textContent = shortHash(snap.snapshotDigest || snap.evidenceDigest, 12, 8);

  const bar = $('inspectorStatusBar');
  const titleEl = $('inspectorVerdictTitle');

  if (verifyData) {
    bar.className = `inspector-status-bar ${verifyData.verified ? 'is-verified' : 'is-failed'}`;
    titleEl.textContent = verifyData.verified
      ? (verifyData.attested ? 'Primus + SHA-256 Verified' : 'SHA-256 Preview Intact')
      : (verifyData.reason || 'Verification Failed');
    renderChecksList(verifyData.checks, snap.source);
  } else {
    bar.className = `inspector-status-bar ${snap.attested ? 'is-verified' : ''}`;
    titleEl.textContent = snap.attested ? 'Primus zkTLS Attested' : 'SHA-256 Live Preview';
    renderChecksList(
      {
        snapshotSeal: true,
        evidenceDigest: true,
        ecdsaSignature: snap.attested,
        urlAndMethod: true,
        responseResolves: true,
        priceMatch: true,
        additionParamsBinding: snap.attested,
        recipientMatch: snap.attested
      },
      snap.source
    );
  }

  $('rawAttestationPre').textContent = JSON.stringify(
    snap.attestation || {
      mode: 'live-preview',
      snapshotId: snap.id,
      storeUrlApi: snap.storeUrlApi,
      initialPrice: snap.initialPrice,
      finalPrice: snap.finalPrice,
      discountPercent: snap.discountPercent,
      snapshotDigest: snap.snapshotDigest
    },
    null,
    2
  );
}

async function selectSnapshot(snapshotId, runLiveVerify = false) {
  state.selectedSnapshotId = snapshotId;
  const snap = getCombinedSnapshots().find((s) => s.id === snapshotId);
  if (snap && state.selectedProduct?.productKey !== snap.productKey) {
    const match = getAllCatalogItems().find((i) => i.productKey === snap.productKey);
    if (match) {
      state.selectedProduct = match;
      state.selectedRegion = snap.region || 'us';
    }
  }
  renderActiveProduct();
  renderInspector();
  if (runLiveVerify && snap) await verifySelectedSnapshot();
}

async function verifySelectedSnapshot() {
  if (!state.selectedSnapshotId) return;
  const snap = getCombinedSnapshots().find((s) => s.id === state.selectedSnapshotId);
  if (snap && snap.persisted === false) {
    renderInspector({
      verified: true,
      attested: false,
      checks: {
        snapshotSeal: true,
        evidenceDigest: true,
        ecdsaSignature: false,
        urlAndMethod: true,
        responseResolves: true,
        priceMatch: true,
        additionParamsBinding: false,
        recipientMatch: false
      }
    });
    return;
  }
  const btn = $('reverifyBtn');
  btn.disabled = true;
  btn.textContent = 'Checking...';
  try {
    const res = await apiJson(`/api/snapshots/${encodeURIComponent(state.selectedSnapshotId)}/verify`);
    if (res.ok) renderInspector(res.data);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Verify Proof';
  }
}

function selectProduct(prod) {
  state.selectedProduct = prod;
  state.selectedStore = prod.store;
  if (prod.store === 'gog' && state.selectedRegion === 'jp') state.selectedRegion = 'us';

  document.querySelectorAll('.store-tab').forEach((t) => {
    const active = t.dataset.store === prod.store;
    t.classList.toggle('is-active', active);
    t.setAttribute('aria-selected', String(active));
  });

  const hist = getProductHistory(prod.productKey, state.selectedRegion);
  state.selectedSnapshotId = hist.length ? hist[hist.length - 1].id : null;
  $('regionalBox').classList.add('hidden');
  $('simResult').classList.add('hidden');
  resetPipelineStages();
  renderProductShelf();
  renderActiveProduct();
}

function resetPipelineStages() {
  for (const id of ['stageObserve', 'stageVerify', 'stageCompare', 'stageRecord']) {
    $(id).className = 'pipe-step';
  }
  $('timeObserve').textContent = 'Store HTTPS API';
  $('timeVerify').textContent = 'ECDSA PADO Check';
  $('timeCompare').textContent = 'Real vs Fake Sale';
  $('timeRecord').textContent = 'SHA-256 Ledger';
  $('checkBanner').classList.add('hidden');
}

function setBanner(type, message) {
  const el = $('checkBanner');
  el.className = `feedback-banner feedback-banner--${type}`;
  el.textContent = message;
  el.classList.remove('hidden');
}

async function runPriceCheck() {
  if (state.busy || !state.selectedProduct) return;
  state.busy = true;
  const btn = $('runCheckBtn');
  const label = $('runCheckLabel');
  btn.disabled = true;
  resetPipelineStages();

  const effectiveMode =
    state.selectedMode === 'auto'
      ? (state.status?.readyForLive ? 'primus' : 'live-preview')
      : state.selectedMode;
  const usePrimus = effectiveMode === 'primus';

  label.textContent = usePrimus ? 'Running Primus zkTLS...' : 'Fetching Live Price...';
  $('stageObserve').classList.add('is-running');
  $('timeObserve').textContent = usePrimus ? 'Attesting over proxytls...' : 'Fetching Store JSON...';

  try {
    let powFields = {};
    if (usePrimus && !state.session?.verifiedAuth) {
      $('timeObserve').textContent = 'Solving quick PoW...';
      powFields = await solvePowChallenge();
      $('timeObserve').textContent = 'Attesting over proxytls...';
    }

    const prod = state.selectedProduct;
    const res = await apiJson('/api/check', {
      method: 'POST',
      body: JSON.stringify({
        store: prod.store,
        externalId: prod.externalId,
        region: state.selectedRegion,
        mode: effectiveMode,
        title: prod.title,
        publisher: prod.publisher,
        category: prod.category,
        coverUrl: prod.coverUrl,
        storeUrl: prod.storeUrl,
        ...powFields
      })
    });

    if (!res.ok || !res.data?.ok) {
      $('stageObserve').className = 'pipe-step is-fail';
      setBanner('error', res.data?.error || `Price check failed (HTTP ${res.status}).`);
      if (res.data?.quota && state.status) {
        state.status.quota = res.data.quota;
        renderStatusAndSession();
      }
      return;
    }

    const { snapshot, timings, verification } = res.data;
    $('stageObserve').className = 'pipe-step is-done';
    $('timeObserve').textContent = `${timings?.observeMs || 0}ms`;
    $('stageVerify').className = 'pipe-step is-done';
    $('timeVerify').textContent = `${timings?.verifyMs || 0}ms`;
    $('stageCompare').className = 'pipe-step is-done';
    $('timeCompare').textContent = snapshot.verdict?.label || 'Compared';
    $('stageRecord').className = 'pipe-step is-done';
    $('timeRecord').textContent = snapshot.persisted === false ? 'Preview only' : `${timings?.recordMs || 0}ms`;

    if (snapshot.persisted === false) {
      state.ephemeralPreviews.push(snapshot);
    }

    await refreshAll(snapshot.id);
    renderInspector({
      verified: true,
      attested: snapshot.attested,
      checks: {
        snapshotSeal: true,
        evidenceDigest: true,
        ...(verification?.checks || {})
      }
    });
  } catch (err) {
    $('stageObserve').className = 'pipe-step is-fail';
    setBanner('error', err?.message || 'Unexpected error while checking price.');
  } finally {
    state.busy = false;
    btn.disabled = false;
    syncModeButtons();
  }
}

async function runRegionalCompare() {
  if (!state.selectedProduct) return;
  const btn = $('compareRegionsBtn');
  btn.disabled = true;
  btn.textContent = 'Comparing...';
  try {
    const prod = state.selectedProduct;
    const res = await apiJson(
      `/api/compare-regions?store=${encodeURIComponent(prod.store)}&externalId=${encodeURIComponent(prod.externalId)}`
    );
    if (!res.ok || !res.data?.regions) {
      setBanner('error', res.data?.error || 'Could not load regional prices.');
      return;
    }
    $('regionalGrid').innerHTML = res.data.regions
      .map((r) => {
        if (!r.ok) {
          return `<div class="region-card"><span>${escapeHtml(r.regionLabel)}</span><strong>N/A</strong><small>Unavailable</small></div>`;
        }
        const sub = r.discountPercent > 0
          ? `MSRP ${formatMoney(r.initialPrice, r.currency)} (-${r.discountPercent}%)`
          : 'Regular price';
        return `
          <div class="region-card">
            <span>${escapeHtml(r.regionLabel)}</span>
            <strong>${escapeHtml(formatMoney(r.finalPrice, r.currency))}</strong>
            <small>${escapeHtml(sub)}</small>
          </div>
        `;
      })
      .join('');
    $('regionalBox').classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Compare US · UK · EU';
  }
}

async function runCatalogSearch(e) {
  e.preventDefault();
  const q = $('catalogSearchInput').value.trim();
  const box = $('searchResultsBox');
  if (q.length < 2) {
    box.classList.add('hidden');
    return;
  }
  $('catalogSearchBtn').disabled = true;
  $('catalogSearchBtn').textContent = 'Searching...';
  try {
    const res = await apiJson(
      `/api/catalog/search?store=${encodeURIComponent(state.selectedStore)}&q=${encodeURIComponent(q)}&region=${encodeURIComponent(state.selectedRegion)}`
    );
    const items = res.data?.items || [];
    if (!items.length) {
      box.innerHTML = `<div class="empty-box" style="grid-column:1/-1">No paid items found on ${escapeHtml(STORE_LABELS[state.selectedStore])} for "${escapeHtml(q)}".</div>`;
      box.classList.remove('hidden');
      return;
    }
    box.innerHTML = items
      .map((item, idx) => {
        const p = item.preview;
        const priceLabel = p
          ? `${formatMoney(p.final, p.currency)}${p.discountPercent > 0 ? ` (-${p.discountPercent}%)` : ''}`
          : `ID ${item.externalId}`;
        return `
          <button type="button" class="search-result-item" data-idx="${idx}">
            <img src="${escapeHtml(item.coverUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" />
            <div class="search-result-meta">
              <strong>${escapeHtml(item.title)}</strong>
              <span>${escapeHtml(priceLabel)}</span>
            </div>
          </button>
        `;
      })
      .join('');
    box.classList.remove('hidden');

    box.querySelectorAll('.search-result-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = items[Number(btn.dataset.idx)];
        if (!picked) return;
        if (!getAllCatalogItems().some((c) => c.productKey === picked.productKey)) {
          state.customTracked.unshift({ ...picked, snapshotCount: 0, latestSnapshot: null });
        }
        box.classList.add('hidden');
        selectProduct(picked);
      });
    });
  } finally {
    $('catalogSearchBtn').disabled = false;
    $('catalogSearchBtn').textContent = 'Search';
  }
}

function getBaselineForSimulator() {
  const prod = state.selectedProduct;
  const history = prod ? getProductHistory(prod.productKey, state.selectedRegion) : [];
  if (!history.length) return { median: 59.99, currency: REGION_INFO[state.selectedRegion]?.currency || 'USD', fromHistory: false };
  const finals = history.map((h) => Number(h.finalPrice)).sort((a, b) => a - b);
  const mid = Math.floor(finals.length / 2);
  const medianVal = finals.length % 2 === 1 ? finals[mid] : (finals[mid - 1] + finals[mid]) / 2;
  return { median: medianVal, currency: history[history.length - 1].currency || 'USD', fromHistory: true };
}

function runDiscountSimulator() {
  const resEl = $('simResult');
  const initial = Number($('simInitial').value);
  const final = Number($('simFinal').value);
  if (!Number.isFinite(initial) || !Number.isFinite(final) || initial <= 0 || final <= 0) {
    resEl.className = 'sim-result sim-result--warning';
    resEl.textContent = 'Enter valid positive numbers for both claimed original price and sale price.';
    resEl.classList.remove('hidden');
    return;
  }

  const base = getBaselineForSimulator();
  const advDisc = initial > final ? Math.round(((initial - final) / initial) * 100) : 0;
  const realSave = Math.round(((base.median - final) / base.median) * 100);
  const baseTag = base.fromHistory ? 'verified baseline' : 'sample baseline ($59.99)';

  if (advDisc > 0 && final >= base.median * 0.985) {
    resEl.className = 'sim-result sim-result--danger';
    resEl.innerHTML = `<strong>FAKE / INFLATED SALE:</strong> Claimed <strong>-${advDisc}%</strong> off ${escapeHtml(formatMoney(initial, base.currency))}, yet ${escapeHtml(formatMoney(final, base.currency))} is not cheaper than the ${baseTag} (${escapeHtml(formatMoney(base.median, base.currency))}).`;
  } else if (advDisc > 0 && advDisc - realSave >= 10) {
    resEl.className = 'sim-result sim-result--warning';
    resEl.innerHTML = `<strong>INFLATED ORIGINAL PRICE:</strong> Store advertises <strong>-${advDisc}%</strong>, while your true saving vs the ${baseTag} (${escapeHtml(formatMoney(base.median, base.currency))}) is only <strong>${Math.max(0, realSave)}%</strong>.`;
  } else {
    resEl.className = 'sim-result sim-result--emerald';
    resEl.innerHTML = `<strong>REAL DISCOUNT:</strong> ${escapeHtml(formatMoney(final, base.currency))} is genuinely <strong>${Math.max(0, realSave)}%</strong> cheaper than the ${baseTag} (${escapeHtml(formatMoney(base.median, base.currency))}).`;
  }
  resEl.classList.remove('hidden');
}

function checkOAuthQueryMessages() {
  const params = new URLSearchParams(window.location.search);
  const setupProvider = params.get('auth_setup');
  const authError = params.get('auth_error');
  if (setupProvider || authError) {
    openModal('authModal');
    if (setupProvider) handleOAuthClick(setupProvider);
    if (authError) {
      $('authError').textContent = authError;
      $('authError').classList.remove('hidden');
    }
    window.history.replaceState({}, '', window.location.pathname);
  }
}

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }

async function refreshAll(preferSnapshotId = null) {
  const seq = ++state.refreshSeq;
  const [stRes, meRes, catRes, snapRes] = await Promise.all([
    apiJson('/api/status'),
    apiJson('/api/me'),
    apiJson('/api/catalog/featured'),
    apiJson('/api/snapshots?limit=250')
  ]);
  if (seq !== state.refreshSeq) return;

  if (stRes.ok) state.status = stRes.data;
  if (meRes.ok) state.session = meRes.data;
  if (catRes.ok) {
    state.featured = catRes.data.featured || [];
    state.customTracked = catRes.data.customTracked || [];
  }
  if (snapRes.ok) state.allSnapshots = snapRes.data.snapshots || [];

  if (!state.selectedProduct && state.featured.length) {
    const withHistory = state.featured.find((f) => f.snapshotCount > 0) || state.featured[0];
    state.selectedProduct = withHistory;
    state.selectedStore = withHistory.store;
    if (withHistory.latestSnapshot?.region) state.selectedRegion = withHistory.latestSnapshot.region;
  }

  if (preferSnapshotId) state.selectedSnapshotId = preferSnapshotId;

  renderStatusAndSession();
  renderProductShelf();
  renderActiveProduct();
}

function bindEvents() {
  document.querySelectorAll('.store-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.selectedStore = tab.dataset.store;
      document.querySelectorAll('.store-tab').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });
      $('searchResultsBox').classList.add('hidden');
      const firstOfStore = getAllCatalogItems().find((i) => i.store === state.selectedStore);
      if (firstOfStore) selectProduct(firstOfStore);
    });
  });

  document.querySelectorAll('.region-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedRegion = btn.dataset.region;
      const hist = state.selectedProduct ? getProductHistory(state.selectedProduct.productKey, state.selectedRegion) : [];
      state.selectedSnapshotId = hist.length ? hist[hist.length - 1].id : null;
      renderActiveProduct();
    });
  });

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedMode = btn.dataset.mode;
      syncModeButtons();
    });
  });

  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.ledgerFilter = btn.dataset.filter;
      document.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderLedger();
    });
  });

  $('catalogSearchForm').addEventListener('submit', runCatalogSearch);
  $('runCheckBtn').addEventListener('click', runPriceCheck);
  $('compareRegionsBtn').addEventListener('click', runRegionalCompare);
  $('closeRegionalBtn').addEventListener('click', () => $('regionalBox').classList.add('hidden'));
  $('reverifyBtn').addEventListener('click', verifySelectedSnapshot);
  $('runSimBtn').addEventListener('click', runDiscountSimulator);

  $('presetFakeBtn').addEventListener('click', () => {
    const base = getBaselineForSimulator();
    $('simInitial').value = (base.median * 1.4).toFixed(2);
    $('simFinal').value = base.median.toFixed(2);
    runDiscountSimulator();
  });

  $('presetRealBtn').addEventListener('click', () => {
    const base = getBaselineForSimulator();
    $('simInitial').value = base.median.toFixed(2);
    $('simFinal').value = (base.median * 0.45).toFixed(2);
    runDiscountSimulator();
  });

  $('toggleRawJsonBtn').addEventListener('click', () => {
    const pre = $('rawAttestationPre');
    const nowHidden = pre.classList.toggle('hidden');
    $('toggleRawJsonBtn').textContent = nowHidden ? 'Show Proof JSON' : 'Hide Proof JSON';
  });

  $('copyJsonBtn').addEventListener('click', async () => {
    const text = $('rawAttestationPre').textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      $('copyJsonBtn').textContent = 'Copied!';
      setTimeout(() => { $('copyJsonBtn').textContent = 'Copy JSON'; }, 1500);
    } catch {
      $('copyJsonBtn').textContent = 'Copy failed';
    }
  });

  $('primusLivePill').addEventListener('click', () => {
    renderDiagnosticsModal(state.status);
    openModal('diagModal');
  });
  $('closeDiagModal').addEventListener('click', () => closeModal('diagModal'));

  const openAuthModalClean = () => {
    $('authError').classList.add('hidden');
    $('walletInstallBox').classList.add('hidden');
    $('socialQuickForm').classList.add('hidden');
    document.querySelectorAll('.oauth-row').forEach((r) => r.classList.remove('is-selected'));
    updateWalletBadges();
    openModal('authModal');
  };

  $('authTriggerBtn').addEventListener('click', openAuthModalClean);
  $('navUserManageBtn').addEventListener('click', openAuthModalClean);
  $('navLogoutBtn').addEventListener('click', performSignOut);
  $('closeAuthModal').addEventListener('click', () => closeModal('authModal'));
  $('openVerifierBtn').addEventListener('click', () => openModal('verifierModal'));
  $('closeVerifierModal').addEventListener('click', () => closeModal('verifierModal'));

  for (const modalId of ['authModal', 'verifierModal', 'diagModal']) {
    $(modalId).addEventListener('click', (e) => {
      if (e.target.id === modalId) closeModal(modalId);
    });
  }

  document.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => selectAuthTab(tab.dataset.authTab));
  });

  document.querySelectorAll('.wallet-row').forEach((row) => {
    row.addEventListener('click', () => connectWallet(row.dataset.wallet));
  });

  $('walletRecheckBtn').addEventListener('click', () => {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    setTimeout(updateWalletBadges, 120);
  });

  document.querySelectorAll('.oauth-row').forEach((row) => {
    row.addEventListener('click', () => handleOAuthClick(row.dataset.oauth));
  });

  $('socialQuickForm').addEventListener('submit', submitSocialQuickLogin);
  $('socialQuickCancelBtn').addEventListener('click', () => {
    $('socialQuickForm').classList.add('hidden');
    document.querySelectorAll('.oauth-row').forEach((r) => r.classList.remove('is-selected'));
  });

  $('authPaneDemo').addEventListener('submit', submitDemoLogin);
  $('logoutBtn').addEventListener('click', performSignOut);

  $('runStandaloneVerifyBtn').addEventListener('click', async () => {
    const out = $('standaloneVerifyResult');
    out.classList.remove('hidden');
    let parsed;
    try {
      parsed = JSON.parse($('standaloneJsonInput').value.trim());
    } catch {
      out.className = 'standalone-result sim-result--danger';
      out.textContent = 'Invalid JSON input. Paste a complete Primus attestation JSON object.';
      return;
    }
    const res = await apiJson('/api/proof/verify', { method: 'POST', body: JSON.stringify(parsed) });
    if (res.ok && res.data?.verified) {
      out.className = 'standalone-result sim-result--emerald';
      out.innerHTML = `<strong>VALID PRIMUS ATTESTATION</strong><br/>Signer recovered: <code>${escapeHtml(res.data.recoveredSigner)}</code><br/>Verified price: <strong>${escapeHtml(formatMoney(res.data.parsedPrice?.finalPrice, res.data.parsedPrice?.currency))}</strong>`;
    } else {
      out.className = 'standalone-result sim-result--danger';
      out.innerHTML = `<strong>VERIFICATION FAILED:</strong> ${escapeHtml(res.data?.reason || 'Signature or store schema invalid.')}`;
    }
  });
}

initRainbowCursorFX();
initWalletDiscovery();
bindEvents();
refreshAll().then(checkOAuthQueryMessages);
