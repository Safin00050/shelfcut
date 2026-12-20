export const REGIONS = {
  us: { code: 'us', label: 'United States', currency: 'USD', symbol: '$', gogCountry: 'US' },
  gb: { code: 'gb', label: 'United Kingdom', currency: 'GBP', symbol: '£', gogCountry: 'GB' },
  de: { code: 'de', label: 'Europe (DE)', currency: 'EUR', symbol: '€', gogCountry: 'DE' },
  jp: { code: 'jp', label: 'Japan', currency: 'JPY', symbol: '¥', gogCountry: 'JP' }
};

export const STORES = {
  steam: {
    id: 'steam',
    label: 'Steam Store',
    host: 'store.steampowered.com',
    regions: ['us', 'gb', 'de', 'jp']
  },
  gog: {
    id: 'gog',
    label: 'GOG Store',
    host: 'api.gog.com',
    regions: ['us', 'gb', 'de']
  },
  appstore: {
    id: 'appstore',
    label: 'Apple App Store',
    host: 'itunes.apple.com',
    regions: ['us', 'gb', 'de', 'jp']
  }
};

export const FEATURED_PRODUCTS = [
  {
    store: 'steam',
    externalId: '1091500',
    title: 'Cyberpunk 2077',
    publisher: 'CD PROJEKT RED',
    category: 'PC Game',
    coverUrl: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1091500/header.jpg',
    storeUrl: 'https://store.steampowered.com/app/1091500'
  },
  {
    store: 'steam',
    externalId: '1245620',
    title: 'ELDEN RING',
    publisher: 'FromSoftware',
    category: 'PC Game',
    coverUrl: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/header.jpg',
    storeUrl: 'https://store.steampowered.com/app/1245620'
  },
  {
    store: 'steam',
    externalId: '1174180',
    title: 'Red Dead Redemption 2',
    publisher: 'Rockstar Games',
    category: 'PC Game',
    coverUrl: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1174180/header.jpg',
    storeUrl: 'https://store.steampowered.com/app/1174180'
  },
  {
    store: 'steam',
    externalId: '1086940',
    title: "Baldur's Gate 3",
    publisher: 'Larian Studios',
    category: 'PC Game',
    coverUrl: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1086940/header.jpg',
    storeUrl: 'https://store.steampowered.com/app/1086940'
  },
  {
    store: 'gog',
    externalId: '1207658924',
    title: 'The Witcher: Enhanced Edition',
    publisher: 'CD PROJEKT RED',
    category: 'DRM-Free PC',
    coverUrl: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/20900/header.jpg',
    storeUrl: 'https://www.gog.com/en/game/the_witcher'
  },
  {
    store: 'appstore',
    externalId: '425073498',
    title: 'Procreate',
    publisher: 'Savage Interactive',
    category: 'iPad App',
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/60/60/a1/6060a16d-f36e-9bc9-cdd2-a77fd6abc420/AppIcon-0-0-1x_U007emarketing-0-5-0-85-220.png/512x512bb.jpg',
    storeUrl: 'https://apps.apple.com/us/app/procreate/id425073498'
  }
];

export function makeProductKey(store, externalId) {
  return `${String(store || '').toLowerCase()}:${String(externalId || '').trim()}`;
}

export function normalizeRegion(store, regionCode) {
  const s = STORES[store];
  const code = String(regionCode || 'us').toLowerCase();
  if (s && s.regions.includes(code)) return code;
  return 'us';
}

export function validateProductRef(store, externalId) {
  const normalizedStore = String(store || '').toLowerCase().trim();
  const id = String(externalId || '').trim();
  if (!STORES[normalizedStore]) {
    return { ok: false, reason: `Unsupported store "${store}". Supported stores: steam, gog, appstore.` };
  }
  if (!/^\d{2,14}$/.test(id)) {
    return { ok: false, reason: 'Product ID must be a valid numeric store identifier.' };
  }
  return { ok: true, store: normalizedStore, externalId: id };
}

export function buildStoreFeedSpec(store, externalId, regionCode = 'us') {
  const check = validateProductRef(store, externalId);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  const region = REGIONS[normalizeRegion(check.store, regionCode)] || REGIONS.us;

  if (check.store === 'steam') {
    const id = check.externalId;
    return {
      store: 'steam',
      storeLabel: STORES.steam.label,
      externalId: id,
      productKey: makeProductKey('steam', id),
      region: region.code,
      regionLabel: region.label,
      url: `https://store.steampowered.com/api/appdetails?appids=${id}&cc=${region.code}&filters=price_overview`,
      responseResolves: [
        {
          keyName: 'initial',
          parseType: 'json',
          parsePath: `$.${id}.data.price_overview.initial`
        },
        {
          keyName: 'final',
          parseType: 'json',
          parsePath: `$.${id}.data.price_overview.final`
        },
        {
          keyName: 'discountPercent',
          parseType: 'json',
          parsePath: `$.${id}.data.price_overview.discount_percent`
        },
        {
          keyName: 'currency',
          parseType: 'json',
          parsePath: `$.${id}.data.price_overview.currency`
        }
      ]
    };
  }

  if (check.store === 'gog') {
    const id = check.externalId;
    return {
      store: 'gog',
      storeLabel: STORES.gog.label,
      externalId: id,
      productKey: makeProductKey('gog', id),
      region: region.code,
      regionLabel: region.label,
      url: `https://api.gog.com/products/${id}/prices?countryCode=${region.gogCountry}&currency=${region.currency}`,
      responseResolves: [
        {
          keyName: 'basePrice',
          parseType: 'json',
          parsePath: '$._embedded.prices[0].basePrice'
        },
        {
          keyName: 'finalPrice',
          parseType: 'json',
          parsePath: '$._embedded.prices[0].finalPrice'
        },
        {
          keyName: 'currency',
          parseType: 'json',
          parsePath: '$._embedded.prices[0].currency.code'
        }
      ]
    };
  }

  const id = check.externalId;
  return {
    store: 'appstore',
    storeLabel: STORES.appstore.label,
    externalId: id,
    productKey: makeProductKey('appstore', id),
    region: region.code,
    regionLabel: region.label,
    url: `https://itunes.apple.com/lookup?id=${id}&country=${region.code}`,
    responseResolves: [
      {
        keyName: 'price',
        parseType: 'json',
        parsePath: '$.results[0].price'
      },
      {
        keyName: 'currency',
        parseType: 'json',
        parsePath: '$.results[0].currency'
      },
      {
        keyName: 'trackName',
        parseType: 'json',
        parsePath: '$.results[0].trackName'
      }
    ]
  };
}

export function formatMoney(amount, currency = 'USD') {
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

export function parseGogPriceString(raw) {
  const match = String(raw || '').trim().match(/^(\d+)/);
  if (!match) return NaN;
  return Number(match[1]) / 100;
}

export function findFeaturedProduct(store, externalId) {
  const key = makeProductKey(store, externalId);
  return FEATURED_PRODUCTS.find((p) => makeProductKey(p.store, p.externalId) === key) || null;
}

export async function searchStoreCatalog(store, query, regionCode = 'us') {
  const normalizedStore = String(store || 'steam').toLowerCase();
  const term = String(query || '').trim();
  const region = normalizeRegion(normalizedStore, regionCode);

  if (!term || term.length < 2) {
    return FEATURED_PRODUCTS
      .filter((p) => !store || p.store === normalizedStore)
      .map((p) => ({
        ...p,
        productKey: makeProductKey(p.store, p.externalId)
      }));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    if (normalizedStore === 'steam') {
      const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=${region}`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'Shelfcut/1.0' },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`Steam search returned HTTP ${res.status}`);
      const data = await res.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      return items
        .filter((item) => item?.id && item?.price && Number(item.price.final) > 0)
        .slice(0, 8)
        .map((item) => {
          const cur = item.price.currency || REGIONS[region].currency;
          // Steam storesearch always reports amounts in minor units (x100), including JPY
          const divisor = 100;
          const initial = Number(item.price.initial || item.price.final) / divisor;
          const final = Number(item.price.final) / divisor;
          const discountPercent = initial > final ? Math.round(((initial - final) / initial) * 100) : 0;
          return {
            store: 'steam',
            externalId: String(item.id),
            productKey: makeProductKey('steam', item.id),
            title: String(item.name || `Steam App ${item.id}`),
            publisher: 'Steam Store',
            category: 'PC Game',
            coverUrl: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${item.id}/header.jpg`,
            storeUrl: `https://store.steampowered.com/app/${item.id}`,
            preview: {
              initial,
              final,
              currency: cur,
              discountPercent
            }
          };
        });
    }

    if (normalizedStore === 'appstore') {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${region}&entity=software&limit=12`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'Shelfcut/1.0' },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`App Store search returned HTTP ${res.status}`);
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      return results
        .filter((item) => item?.trackId && Number(item.price) > 0)
        .slice(0, 8)
        .map((item) => ({
          store: 'appstore',
          externalId: String(item.trackId),
          productKey: makeProductKey('appstore', item.trackId),
          title: String(item.trackName || `App ${item.trackId}`),
          publisher: String(item.artistName || 'App Store'),
          category: String(item.primaryGenreName || 'App'),
          coverUrl: item.artworkUrl512 || item.artworkUrl100 || '',
          storeUrl: item.trackViewUrl || `https://apps.apple.com/${region}/app/id${item.trackId}`,
          preview: {
            initial: Number(item.price),
            final: Number(item.price),
            currency: item.currency || REGIONS[region].currency,
            discountPercent: 0
          }
        }));
    }

    if (normalizedStore === 'gog') {
      const regInfo = REGIONS[region] || REGIONS.us;
      const url = `https://catalog.gog.com/v1/catalog?query=like:${encodeURIComponent(term)}&productType=in:game&countryCode=${regInfo.gogCountry}&currencyCode=${regInfo.currency}&limit=8`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'Shelfcut/1.0' },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`GOG search returned HTTP ${res.status}`);
      const data = await res.json();
      const products = Array.isArray(data?.products) ? data.products : [];
      return products
        .filter((item) => item?.id && item?.price?.finalMoney?.amount && Number(item.price.finalMoney.amount) > 0)
        .slice(0, 8)
        .map((item) => {
          const final = Number(item.price.finalMoney.amount);
          const initial = Number(item.price.baseMoney?.amount || final);
          const cur = item.price.finalMoney.currency || regInfo.currency;
          const discountPercent = initial > final ? Math.round(((initial - final) / initial) * 100) : 0;
          return {
            store: 'gog',
            externalId: String(item.id),
            productKey: makeProductKey('gog', item.id),
            title: String(item.title || `GOG Game ${item.id}`),
            publisher: Array.isArray(item.developers) && item.developers[0] ? String(item.developers[0]) : 'GOG Store',
            category: 'DRM-Free PC',
            coverUrl: item.coverHorizontal || '',
            storeUrl: item.slug ? `https://www.gog.com/en/game/${item.slug}` : 'https://www.gog.com/',
            preview: { initial, final, currency: cur, discountPercent }
          };
        });
    }

    return [];
  } finally {
    clearTimeout(timer);
  }
}
