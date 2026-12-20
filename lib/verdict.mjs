function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

/**
 * Compare a freshly verified price snapshot against prior verified snapshots
 * for the same product + region to classify whether a discount is real or inflated.
 */
export function evaluateDiscountVerdict({
  initialPrice,
  finalPrice,
  discountPercent,
  currency = 'USD',
  priorSnapshots = []
}) {
  const initial = Number(initialPrice);
  const final = Number(finalPrice);
  const advertisedDiscount = Math.max(
    0,
    Math.min(
      99,
      Number.isFinite(Number(discountPercent))
        ? Math.round(Number(discountPercent))
        : initial > final && initial > 0
          ? Math.round(((initial - final) / initial) * 100)
          : 0
    )
  );

  const validHistory = priorSnapshots
    .filter((s) => Number.isFinite(Number(s?.finalPrice)) && Number(s.finalPrice) > 0)
    .sort((a, b) => Number(a.observedAt || 0) - Number(b.observedAt || 0));

  const priorFinals = validHistory.map((s) => Number(s.finalPrice));
  const priorInitials = validHistory
    .map((s) => Number(s.initialPrice || s.finalPrice))
    .filter((n) => Number.isFinite(n) && n > 0);
  const priorRegularFinals = validHistory
    .filter((s) => {
      const sFinal = Number(s.finalPrice);
      const sInit = Number(s.initialPrice || sFinal);
      const sDisc = Number(s.discountPercent || 0);
      return sDisc === 0 && sInit <= sFinal + 0.009;
    })
    .map((s) => Number(s.finalPrice));

  const historyCount = priorFinals.length;
  const historicalLow = historyCount ? Math.min(...priorFinals) : final;
  const historicalHigh = historyCount ? Math.max(...priorFinals) : Math.max(initial, final);
  const baselineMsrp = priorInitials.length ? median(priorInitials) : initial;
  const previousPrice = historyCount ? priorFinals[priorFinals.length - 1] : null;

  // Detect whether prior history spans at least 7 days of perpetual discounts
  const historySpanSec = historyCount >= 2
    ? Number(validHistory[validHistory.length - 1].observedAt || 0) - Number(validHistory[0].observedAt || 0)
    : 0;
  const hasRegularBaseline = priorRegularFinals.length > 0;
  const isPerpetualSaleHistory = !hasRegularBaseline && historyCount >= 3 && historySpanSec >= 7 * 86400;

  // Use regular (non-sale) verified median when available, or perpetual-sale median across weeks;
  // otherwise use verified MSRP so checking the same live sale twice does not falsely flag FAKE_DISCOUNT.
  const baselineMedian = hasRegularBaseline
    ? median(priorRegularFinals)
    : isPerpetualSaleHistory
      ? median(priorFinals)
      : baselineMsrp;

  const trueSavingVsBaselinePct =
    baselineMedian > 0 ? round2(((baselineMedian - final) / baselineMedian) * 100) : 0;
  const anchorInflationPct =
    baselineMsrp > 0 ? round2(((initial - baselineMsrp) / baselineMsrp) * 100) : 0;

  let code = 'REGULAR_PRICE';
  let label = 'Regular Price';
  let tone = 'neutral';
  let summary = '';

  const isAdvertisedSale = advertisedDiscount > 0 || initial > final + 0.009;

  if (historyCount > 0 && isAdvertisedSale) {
    // Fake Sale Case 1: Store shows a discount, yet current price is NOT cheaper than verified regular / perpetual baseline
    if ((hasRegularBaseline || isPerpetualSaleHistory) && final >= baselineMedian * 0.985) {
      code = 'FAKE_DISCOUNT';
      label = 'Fake / Inflated Sale';
      tone = 'danger';
      summary = `Store advertises ${advertisedDiscount}% off, yet ${final} ${currency} is not cheaper than the verified median price (${round2(baselineMedian)} ${currency}).`;
    } else if (anchorInflationPct >= 8 && advertisedDiscount - trueSavingVsBaselinePct >= 10) {
      // Fake Sale Case 2: Store inflated the "original" price before applying a discount badge
      code = 'INFLATED_ANCHOR';
      label = 'Inflated Original Price';
      tone = 'warning';
      summary = `Claimed original price rose ${anchorInflationPct}% above prior verified MSRP (${round2(baselineMsrp)} ${currency}). True saving vs history is ${Math.max(0, trueSavingVsBaselinePct)}%, not ${advertisedDiscount}%.`;
    } else if (final < historicalLow - 0.009) {
      code = 'ALL_TIME_LOW';
      label = 'All-Time Low';
      tone = 'emerald';
      summary = `Lowest Primus-verified price recorded so far (${advertisedDiscount}% off, beating prior low of ${round2(historicalLow)} ${currency}).`;
    } else if (!hasRegularBaseline && !isPerpetualSaleHistory) {
      code = 'REAL_DROP';
      label = 'Verified Live Sale';
      tone = 'emerald';
      summary = `Confirmed ${advertisedDiscount}% off verified ${round2(baselineMsrp)} ${currency} MSRP (${final} ${currency} across ${historyCount + 1} verified checks; no MSRP inflation detected).`;
    } else {
      code = 'REAL_DROP';
      label = 'Real Discount';
      tone = 'emerald';
      summary = `Genuine ${advertisedDiscount}% price drop below the verified median price of ${round2(baselineMedian)} ${currency}.`;
    }
  } else if (isAdvertisedSale) {
    // First verified observation and it is already discounted on the store
    code = 'REAL_DROP';
    label = 'Verified Live Sale';
    tone = 'emerald';
    summary = `Store lists ${advertisedDiscount}% off (${initial} -> ${final} ${currency}). First verified baseline recorded; future checks will detect anchor markups.`;
  } else if (historyCount > 0 && final < historicalLow - 0.009) {
    code = 'ALL_TIME_LOW';
    label = 'All-Time Low';
    tone = 'emerald';
    summary = `Regular price dropped to a new verified low (${final} ${currency}, down from ${round2(historicalLow)} ${currency}).`;
  } else if (historyCount > 0 && previousPrice !== null && final > previousPrice * 1.015) {
    const hikePct = round2(((final - previousPrice) / previousPrice) * 100);
    code = 'PRICE_HIKE';
    label = 'Price Increased';
    tone = 'warning';
    summary = `Price increased ${hikePct}% from the previous verified snapshot (${round2(previousPrice)} ${currency}).`;
  } else {
    code = historyCount === 0 ? 'BASELINE_RECORDED' : 'REGULAR_PRICE';
    label = historyCount === 0 ? 'Baseline Recorded' : 'Regular Price';
    tone = 'neutral';
    summary = historyCount === 0
      ? `Initial Primus-verified baseline recorded at ${final} ${currency}. Check again during sales to audit discount claims.`
      : `Price matches the verified regular baseline (${round2(baselineMedian)} ${currency}) with no active discount.`;
  }

  return {
    code,
    label,
    tone,
    summary,
    advertisedDiscountPct: advertisedDiscount,
    trueSavingVsBaselinePct: round2(trueSavingVsBaselinePct),
    anchorInflationPct: round2(anchorInflationPct),
    historyCount,
    metrics: {
      historicalLow: round2(Math.min(historicalLow, final)),
      historicalHigh: round2(Math.max(historicalHigh, initial, final)),
      baselineMedian: round2(baselineMedian),
      baselineMsrp: round2(baselineMsrp),
      previousPrice: previousPrice !== null ? round2(previousPrice) : null
    }
  };
}
