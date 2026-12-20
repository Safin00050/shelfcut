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
  selectedStore: 'steam',
  selectedRegion: 'us',
  selectedMode: 'primus',
  selectedProduct: null,
  selectedSnapshotId: null,
  ledgerFilter: 'product',
  selectedSocial: 'x',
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
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatShortDate(tsSec) {
  const d = new Date(Number(tsSec) * 1000);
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
    throw new Error('Could not initialize browser verification challenge.');
  }
  const { token, prefix } = res.data;
  for (let i = 0; i < 200000; i++) {
    const answer = String(i);
    const digest = await sha256HexBrowser(`${token}:${answer}`);
    if (digest.startsWith(prefix)) {
      return { powToken: token, powAnswer: answer };
    }
  }
  throw new Error('Could not solve browser verification challenge.');
}

/* Interactive Mouse-Reactive Editorial Canvas */
function initAmbientCanvas() {
  const canvas = $('ambientCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  const mouse = { x: -999, y: -999, tx: -999, ty: -999, active: false };
  const nodes = [];

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    nodes.length = 0;
    const spacing = width < 700 ? 84 : 74;
    const cols = Math.ceil(width / spacing) + 1;
    const rows = Math.ceil(height / spacing) + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        nodes.push({
          ox: c * spacing,
          oy: r * spacing,
          x: c * spacing,
          y: r * spacing,
          vx: 0,
          vy: 0,
          phase: (c * 0.45 + r * 0.72) % (Math.PI * 2)
        });
      }
    }
  }

  window.addEventListener('resize', resize);
  window.addEventListener('mousemove', (e) => {
    mouse.tx = e.clientX;
    mouse.ty = e.clientY;
    mouse.active = true;
  }, { passive: true });
  window.addEventListener('mouseleave', () => {
    mouse.active = false;
  });

  resize();

  let tick = 0;
  function render() {
    tick += 0.012;
    ctx.clearRect(0, 0, width, height);

    if (mouse.active) {
      mouse.x += (mouse.tx - mouse.x) * 0.14;
      mouse.y += (mouse.ty - mouse.y) * 0.14;
    }

    // Warm sunlit top-right and subtle mouse-tracking spotlight
    const topGlow = ctx.createRadialGradient(width * 0.84, 90, 20, width * 0.84, 90, 420);
    topGlow.addColorStop(0, 'rgba(240, 78, 31, 0.085)');
    topGlow.addColorStop(0.55, 'rgba(251, 146, 60, 0.035)');
    topGlow.addColorStop(1, 'rgba(250, 245, 238, 0)');
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, width, height);

    if (mouse.active && mouse.x > -100) {
      const aura = ctx.createRadialGradient(mouse.x, mouse.y, 10, mouse.x, mouse.y, 240);
      aura.addColorStop(0, 'rgba(240, 78, 31, 0.11)');
      aura.addColorStop(0.55, 'rgba(24, 32, 48, 0.03)');
      aura.addColorStop(1, 'rgba(250, 245, 238, 0)');
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, width, height);
    }

    const radius = 175;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const driftX = Math.sin(tick + n.phase) * 2.4;
      const driftY = Math.cos(tick * 0.85 + n.phase) * 2.4;
      let targetX = n.ox + driftX;
      let targetY = n.oy + driftY;
      let proximity = 0;

      if (mouse.active && mouse.x > -100) {
        const dx = mouse.x - n.ox;
        const dy = mouse.y - n.oy;
        const dist = Math.hypot(dx, dy);
        if (dist < radius && dist > 1) {
          proximity = 1 - dist / radius;
          const pull = proximity * proximity * 14;
          targetX += (dx / dist) * pull;
          targetY += (dy / dist) * pull;
        }
      }

      n.vx = (n.vx + (targetX - n.x) * 0.12) * 0.76;
      n.vy = (n.vy + (targetY - n.y) * 0.12) * 0.76;
      n.x += n.vx;
      n.y += n.vy;

      // Subtle hairline links near cursor
      if (proximity > 0.22) {
        ctx.beginPath();
        ctx.moveTo(n.x, n.y);
        ctx.lineTo(mouse.x, mouse.y);
        ctx.strokeStyle = `rgba(240, 78, 31, ${(proximity * 0.15).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.beginPath();
      const dotR = 1.45 + proximity * 2.3;
      ctx.arc(n.x, n.y, dotR, 0, Math.PI * 2);
      ctx.fillStyle = proximity > 0.18
        ? `rgba(240, 78, 31, ${(0.22 + proximity * 0.55).toFixed(3)})`
        : 'rgba(24, 32, 48, 0.11)';
      ctx.fill();
    }

    if (!prefersReduced) {
      requestAnimationFrame(render);
    }
  }

  render();
}

/* EIP-6963 Wallet Discovery */
function initWalletDiscovery() {
  window.addEventListener('eip6963:announceProvider', (event) => {
    const detail = event?.detail;
    if (!detail?.info?.rdns || !detail?.provider) return;
    if (!state.eip6963Providers.some((p) => p.info.uuid === detail.info.uuid)) {
      state.eip6963Providers.push(detail);
    }
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

function findInjectedProvider(walletKey) {
  const cfg = WALLET_CONFIG[walletKey];
  if (!cfg) return null;

  const byRdns = state.eip6963Providers.find((entry) =>
    cfg.rdns.some((r) => String(entry.info.rdns || '').toLowerCase() === r)
  );
  if (byRdns) return byRdns.provider;

  if (walletKey === 'bitget' && window.bitkeep?.ethereum) return window.bitkeep.ethereum;
  const eth = window.ethereum;
  if (!eth) return null;

  const list = Array.isArray(eth.providers) ? eth.providers : [eth];
  if (walletKey === 'rabby') return list.find((p) => p.isRabby) || null;
  if (walletKey === 'bitget') return list.find((p) => p.isBitKeep || p.isBitgetWallet) || null;
  if (walletKey === 'metamask') return list.find((p) => p.isMetaMask && !p.isRabby && !p.isBitKeep) || null;
  return null;
}

async function connectWallet(walletKey) {
  const cfg = WALLET_CONFIG[walletKey];
  const errEl = $('authError');
  errEl.classList.add('hidden');

  const provider = findInjectedProvider(walletKey);
  if (!provider) {
    window.open(cfg.downloadUrl, '_blank', 'noopener,noreferrer');
    errEl.textContent = `${cfg.name} was not detected in this browser. Opened its download page in a new tab.`;
    errEl.classList.remove('hidden');
    return;
  }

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

    await refreshAll();
    closeModal('authModal');
  } catch (err) {
    errEl.textContent = err?.message || 'Wallet sign-in cancelled.';
    errEl.classList.remove('hidden');
  }
}

/* UI Renderers */
function renderStatusAndSession() {
  const st = state.status;
  const pill = $('primusLivePill');
  const pillTxt = $('primusLiveText');
  if (st?.readyForLive) {
    pill.className = 'status-pill status-pill--live';
    pillTxt.textContent = `Primus Live (${st.defaultAlgorithmType || 'proxytls'})`;
  } else {
    pill.className = 'status-pill status-pill--warn';
    pillTxt.textContent = 'Live Preview Mode';
  }

  if (st?.quota) {
    $('quotaText').textContent = `${st.quota.clientDailyRemaining}/${st.quota.clientDailyLimit} · Global ${st.quota.globalDailyRemaining}`;
  }
  if (st?.stats) {
    $('statAttested').textContent = String(st.stats.attestedSnapshots);
    $('statProducts').textContent = String(st.stats.trackedProducts);
  }
  if (st?.storage) {
    $('statStorage').textContent = st.storage.label;
  }

  const s = state.session;
  const authBtn = $('authTriggerBtn');
  if (s?.loggedIn) {
    authBtn.textContent = s.name;
    $('signedInBox').classList.remove('hidden');
    $('signedInName').textContent = s.name;
    $('signedInAddr').textContent = s.address || `${s.provider} handle`;
  } else {
    authBtn.textContent = 'Connect Wallet';
    $('signedInBox').classList.add('hidden');
  }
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
      const key = btn.dataset.key;
      const found = getAllCatalogItems().find((i) => i.productKey === key);
      if (found) selectProduct(found);
    });
  });
}

function getProductHistory(productKey, region) {
  return state.allSnapshots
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

  // Sync region buttons & store tabs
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

  // Select latest snapshot for inspector if none selected for this product
  if (latest && (!state.selectedSnapshotId || !state.allSnapshots.some((s) => s.id === state.selectedSnapshotId))) {
    selectSnapshot(latest.id);
  } else if (state.selectedSnapshotId) {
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
    chip.textContent = 'Ready to verify';
    sourceChip.classList.add('hidden');
    nowEl.textContent = '--';
    wasEl.classList.add('hidden');
    discEl.classList.add('hidden');
    sumEl.textContent = `No snapshots saved for ${REGION_INFO[state.selectedRegion]?.label || 'US'} yet. Click "Verify Price with Primus" to record a signed live price.`;
    $('metricLow').textContent = '--';
    $('metricMedian').textContent = '--';
    $('metricHigh').textContent = '--';
    $('metricTrueSaving').textContent = '--';
    return;
  }

  const v = latest.verdict || { label: 'Verified', tone: 'neutral', summary: '' };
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
  $('metricTrueSaving').textContent = trueSave > 0 ? `-${trueSave}%` : `${trueSave}%`;

  // Pre-fill simulator with helpful values
  if (!$('simInitial').value) {
    $('simInitial').value = (high * 1.25).toFixed(2);
    $('simFinal').value = Number(medianVal).toFixed(2);
  }
}

function renderPriceChart(history) {
  const wrap = $('priceChartWrap');
  if (!history.length) {
    wrap.innerHTML = `<div class="chart-empty">No verified points for ${escapeHtml(REGION_INFO[state.selectedRegion]?.label || 'this region')} yet. Run a check above to plot the first Primus-signed point.</div>`;
    return;
  }

  const W = 640;
  const H = 205;
  const padL = 58;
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

  const xFor = (idx) => {
    if (history.length === 1) return padL + innerW / 2;
    return padL + (idx / (history.length - 1)) * innerW;
  };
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
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#E8DDD0" stroke-dasharray="3 4" />
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748B" font-size="10.5" font-family="JetBrains Mono, monospace">${escapeHtml(formatMoney(val, cur))}</text>
    `;
  }).join('');

  const dots = finalPts.map((p) => {
    const active = p.snap.id === state.selectedSnapshotId;
    const attested = p.snap.source === 'primus-live';
    return `
      <g>
        ${attested ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${active ? 11 : 8}" fill="rgba(240, 78, 31, 0.16)" />` : ''}
        <circle
          class="chart-point"
          data-snap-id="${escapeHtml(p.snap.id)}"
          cx="${p.x.toFixed(1)}"
          cy="${p.y.toFixed(1)}"
          r="${active ? 6.5 : 5}"
          fill="${attested ? '#F04E1F' : '#182030'}"
          stroke="#FFFFFF"
          stroke-width="2"
        >
          <title>${escapeHtml(formatMoney(p.snap.finalPrice, cur))} · ${escapeHtml(formatDateTime(p.snap.observedAt))} (${escapeHtml(p.snap.verdict?.label || '')})</title>
        </circle>
        <text x="${p.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#64748B" font-size="10" font-family="JetBrains Mono, monospace">${escapeHtml(formatShortDate(p.snap.observedAt))}</text>
      </g>
    `;
  }).join('');

  const singlePointRef = history.length === 1 && Number(history[0].initialPrice) > Number(history[0].finalPrice) + 0.009
    ? `
      <line x1="${padL}" y1="${msrpPts[0].y.toFixed(1)}" x2="${W - padR}" y2="${msrpPts[0].y.toFixed(1)}" stroke="#94A3B8" stroke-width="1.5" stroke-dasharray="5 5" />
      <line x1="${finalPts[0].x.toFixed(1)}" y1="${msrpPts[0].y.toFixed(1)}" x2="${finalPts[0].x.toFixed(1)}" y2="${finalPts[0].y.toFixed(1)}" stroke="#F04E1F" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.7" />
      <circle cx="${msrpPts[0].x.toFixed(1)}" cy="${msrpPts[0].y.toFixed(1)}" r="4.5" fill="#94A3B8" stroke="#FFFFFF" stroke-width="1.5" />
      <text x="${(msrpPts[0].x + 10).toFixed(1)}" y="${(msrpPts[0].y + 4).toFixed(1)}" fill="#64748B" font-size="10.5" font-family="JetBrains Mono, monospace">MSRP ${escapeHtml(formatMoney(history[0].initialPrice, cur))}</text>
      <text x="${(finalPts[0].x + 12).toFixed(1)}" y="${(finalPts[0].y + 4).toFixed(1)}" fill="#F04E1F" font-size="10.5" font-weight="700" font-family="JetBrains Mono, monospace">Verified ${escapeHtml(formatMoney(history[0].finalPrice, cur))}</text>
    `
    : '';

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
  const rows = [...state.allSnapshots]
    .filter((s) => state.ledgerFilter === 'all' || !prod || s.productKey === prod.productKey)
    .sort((a, b) => b.observedAt - a.observedAt);

  if (!rows.length) {
    listEl.innerHTML = '<div class="empty-box">No verified snapshots recorded here yet.</div>';
    return;
  }

  listEl.innerHTML = rows
    .map((s) => {
      const active = s.id === state.selectedSnapshotId;
      const tone = s.verdict?.tone || 'neutral';
      const srcLabel = s.source === 'primus-live' ? 'Primus Live' : 'Preview';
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
            <span class="ledger-tag ledger-tag--${escapeHtml(tone)}">${escapeHtml(s.verdict?.label || 'Verified')}</span>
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
  const snap = state.allSnapshots.find((s) => s.id === state.selectedSnapshotId);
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
  $('insSigner').textContent = snap.recoveredSigner ? shortHash(snap.recoveredSigner, 10, 8) : 'Unattested preview';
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
    titleEl.textContent = snap.attested ? 'Primus zkTLS Attested' : 'Live Preview Snapshot';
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

  const rawPre = $('rawAttestationPre');
  rawPre.textContent = JSON.stringify(snap.attestation || {
    note: 'Live Preview snapshot (switch to Primus zkTLS Live for a signed ECDSA attestation)',
    snapshotId: snap.id,
    storeUrlApi: snap.storeUrlApi,
    finalPrice: snap.finalPrice,
    initialPrice: snap.initialPrice,
    snapshotDigest: snap.snapshotDigest
  }, null, 2);
}

async function selectSnapshot(snapshotId, runLiveVerify = false) {
  state.selectedSnapshotId = snapshotId;
  const snap = state.allSnapshots.find((s) => s.id === snapshotId);
  if (snap && state.selectedProduct?.productKey !== snap.productKey) {
    const match = getAllCatalogItems().find((i) => i.productKey === snap.productKey);
    if (match) {
      state.selectedProduct = match;
      state.selectedRegion = snap.region || 'us';
    }
  }
  renderActiveProduct();
  renderInspector();
  if (runLiveVerify && snap) {
    await verifySelectedSnapshot();
  }
}

async function verifySelectedSnapshot() {
  if (!state.selectedSnapshotId) return;
  const btn = $('reverifyBtn');
  btn.disabled = true;
  btn.textContent = 'Checking...';
  try {
    const res = await apiJson(`/api/snapshots/${encodeURIComponent(state.selectedSnapshotId)}/verify`);
    if (res.ok) {
      renderInspector(res.data);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Verify Proof';
  }
}

function selectProduct(prod) {
  state.selectedProduct = prod;
  state.selectedStore = prod.store;
  if (prod.store === 'gog' && state.selectedRegion === 'jp') {
    state.selectedRegion = 'us';
  }
  document.querySelectorAll('.store-tab').forEach((t) => {
    const active = t.dataset.store === prod.store;
    t.classList.toggle('is-active', active);
    t.setAttribute('aria-selected', String(active));
  });
  const hist = getProductHistory(prod.productKey, state.selectedRegion);
  state.selectedSnapshotId = hist.length ? hist[hist.length - 1].id : null;
  $('simInitial').value = '';
  $('simFinal').value = '';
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

  const usePrimus = state.selectedMode === 'primus' && state.status?.readyForLive;
  label.textContent = usePrimus ? 'Running Primus zkTLS...' : 'Fetching Store Price...';
  $('stageObserve').classList.add('is-running');
  $('timeObserve').textContent = usePrimus ? 'Attesting over proxytls...' : 'Fetching JSON...';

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
        mode: state.selectedMode,
        title: prod.title,
        publisher: prod.publisher,
        category: prod.category,
        coverUrl: prod.coverUrl,
        storeUrl: prod.storeUrl,
        ...powFields
      })
    });

    if (!res.ok || !res.data?.ok) {
      $('stageObserve').classList.remove('is-running');
      $('stageObserve').classList.add('is-fail');
      setBanner('error', res.data?.error || `Verification failed (HTTP ${res.status}).`);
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
    $('timeRecord').textContent = `${timings?.recordMs || 0}ms`;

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
    setBanner('error', err?.message || 'Unexpected error while verifying price.');
  } finally {
    state.busy = false;
    btn.disabled = false;
    label.textContent = state.selectedMode === 'primus' ? 'Verify Price with Primus' : 'Check Live Preview';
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
    $('catalogSearchBtn').textContent = 'Search Store';
  }
}

function runDiscountSimulator() {
  const prod = state.selectedProduct;
  const resEl = $('simResult');
  const initial = Number($('simInitial').value);
  const final = Number($('simFinal').value);
  if (!Number.isFinite(initial) || !Number.isFinite(final) || initial <= 0 || final <= 0) {
    resEl.className = 'sim-result sim-result--warning';
    resEl.textContent = 'Enter valid positive numbers for both claimed original price and sale price.';
    resEl.classList.remove('hidden');
    return;
  }

  const history = prod ? getProductHistory(prod.productKey, state.selectedRegion) : [];
  const cur = history[history.length - 1]?.currency || REGION_INFO[state.selectedRegion]?.currency || 'USD';
  const advDisc = initial > final ? Math.round(((initial - final) / initial) * 100) : 0;

  if (!history.length) {
    resEl.className = 'sim-result';
    resEl.textContent = `Advertised drop is ${advDisc}% (${formatMoney(initial, cur)} -> ${formatMoney(final, cur)}). Record at least one Primus-verified snapshot first so Shelfcut can check for MSRP inflation.`;
    resEl.classList.remove('hidden');
    return;
  }

  const finals = history.map((h) => Number(h.finalPrice)).sort((a, b) => a - b);
  const mid = Math.floor(finals.length / 2);
  const baselineMedian = finals.length % 2 === 1 ? finals[mid] : (finals[mid - 1] + finals[mid]) / 2;
  const realSave = Math.round(((baselineMedian - final) / baselineMedian) * 100);

  if (advDisc > 0 && final >= baselineMedian * 0.985) {
    resEl.className = 'sim-result sim-result--danger';
    resEl.innerHTML = `<strong>FAKE / INFLATED SALE:</strong> Store claims <strong>-${advDisc}%</strong> off ${escapeHtml(formatMoney(initial, cur))}, yet ${escapeHtml(formatMoney(final, cur))} is not cheaper than the verified median baseline (${escapeHtml(formatMoney(baselineMedian, cur))}).`;
  } else if (advDisc > 0 && advDisc - realSave >= 10) {
    resEl.className = 'sim-result sim-result--warning';
    resEl.innerHTML = `<strong>INFLATED ORIGINAL PRICE:</strong> Claimed discount is <strong>-${advDisc}%</strong>, while your true saving vs verified baseline (${escapeHtml(formatMoney(baselineMedian, cur))}) is only <strong>${Math.max(0, realSave)}%</strong>.`;
  } else {
    resEl.className = 'sim-result sim-result--emerald';
    resEl.innerHTML = `<strong>REAL DROP:</strong> ${escapeHtml(formatMoney(final, cur))} is genuinely <strong>${Math.max(0, realSave)}%</strong> below the verified baseline of ${escapeHtml(formatMoney(baselineMedian, cur))}.`;
  }
  resEl.classList.remove('hidden');
}

function openModal(id) {
  $(id).classList.remove('hidden');
}

function closeModal(id) {
  $(id).classList.add('hidden');
}

async function refreshAll(preferSnapshotId = null) {
  const [stRes, meRes, catRes, snapRes] = await Promise.all([
    apiJson('/api/status'),
    apiJson('/api/me'),
    apiJson('/api/catalog/featured'),
    apiJson('/api/snapshots?limit=250')
  ]);

  if (stRes.ok) state.status = stRes.data;
  if (meRes.ok) state.session = meRes.data;
  if (catRes.ok) {
    state.featured = catRes.data.featured || [];
    state.customTracked = catRes.data.customTracked || [];
  }
  if (snapRes.ok) {
    state.allSnapshots = snapRes.data.snapshots || [];
  }

  if (!state.selectedProduct && state.featured.length) {
    // Pick the first product that has verified snapshots, else first featured
    const withHistory = state.featured.find((f) => f.snapshotCount > 0) || state.featured[0];
    state.selectedProduct = withHistory;
    state.selectedStore = withHistory.store;
    if (withHistory.latestSnapshot?.region) {
      state.selectedRegion = withHistory.latestSnapshot.region;
    }
  }

  if (preferSnapshotId) {
    state.selectedSnapshotId = preferSnapshotId;
  }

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
      const hist = state.selectedProduct
        ? getProductHistory(state.selectedProduct.productKey, state.selectedRegion)
        : [];
      state.selectedSnapshotId = hist.length ? hist[hist.length - 1].id : null;
      renderActiveProduct();
    });
  });

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedMode = btn.dataset.mode;
      document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      $('runCheckLabel').textContent = state.selectedMode === 'primus'
        ? 'Verify Price with Primus'
        : 'Check Live Preview';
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
  $('reverifyBtn').addEventListener('click', verifySelectedSnapshot);
  $('runSimBtn').addEventListener('click', runDiscountSimulator);

  $('toggleRawJsonBtn').addEventListener('click', () => {
    const pre = $('rawAttestationPre');
    const nowHidden = pre.classList.toggle('hidden');
    $('toggleRawJsonBtn').textContent = nowHidden ? 'Show Attestation JSON' : 'Hide Attestation JSON';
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

  $('authTriggerBtn').addEventListener('click', () => openModal('authModal'));
  $('closeAuthModal').addEventListener('click', () => closeModal('authModal'));
  $('openVerifierBtn').addEventListener('click', () => openModal('verifierModal'));
  $('closeVerifierModal').addEventListener('click', () => closeModal('verifierModal'));

  for (const modalId of ['authModal', 'verifierModal']) {
    $(modalId).addEventListener('click', (e) => {
      if (e.target.id === modalId) closeModal(modalId);
    });
  }

  document.querySelectorAll('.wallet-row').forEach((row) => {
    row.addEventListener('click', () => connectWallet(row.dataset.wallet));
  });

  document.querySelectorAll('.social-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      state.selectedSocial = pill.dataset.social;
      document.querySelectorAll('.social-pill').forEach((p) => p.classList.toggle('is-active', p === pill));
    });
  });

  $('handleLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const handle = $('handleInput').value.trim();
    if (!handle) return;
    const res = await apiJson('/api/login/social', {
      method: 'POST',
      body: JSON.stringify({ provider: state.selectedSocial, handle })
    });
    if (!res.ok) {
      $('authError').textContent = res.data?.error || 'Could not sign in.';
      $('authError').classList.remove('hidden');
      return;
    }
    $('handleInput').value = '';
    await refreshAll();
    closeModal('authModal');
  });

  $('logoutBtn').addEventListener('click', async () => {
    await apiJson('/api/logout', { method: 'POST', body: '{}' });
    await refreshAll();
    closeModal('authModal');
  });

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
    const res = await apiJson('/api/proof/verify', {
      method: 'POST',
      body: JSON.stringify(parsed)
    });
    if (res.ok && res.data?.verified) {
      out.className = 'standalone-result sim-result--emerald';
      out.innerHTML = `<strong>VALID PRIMUS ATTESTATION</strong><br/>Signer recovered: <code>${escapeHtml(res.data.recoveredSigner)}</code><br/>Verified price: <strong>${escapeHtml(formatMoney(res.data.parsedPrice?.finalPrice, res.data.parsedPrice?.currency))}</strong>`;
    } else {
      out.className = 'standalone-result sim-result--danger';
      out.innerHTML = `<strong>VERIFICATION FAILED:</strong> ${escapeHtml(res.data?.reason || 'Signature or store schema invalid.')}`;
    }
  });
}

initAmbientCanvas();
initWalletDiscovery();
bindEvents();
refreshAll();
