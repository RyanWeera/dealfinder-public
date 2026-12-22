import type { Breakdown, MatchResult, Prefs, Quote, RawListing, Retailer, Store } from "./types";

export interface Candidate {
  listing: RawListing;
  match: MatchResult;
  retailer: Retailer;
  /** nearest in-range store, if the buyer set a location */
  pickupStore?: Store;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Money components that do not depend on a price-beat claim. */
function components(c: Candidate, sticker: number, prefs: Prefs, claimed: boolean) {
  const { retailer: r } = c;
  const shipping = c.pickupStore ? 0 : r.shipping.assumedAud;
  const gst = r.intl ? r2(0.1 * (sticker + shipping)) : 0;
  const bestCashback = Math.max(0, ...r.perks.filter((p) => p.type === "cashback").map((p) => p.rate ?? 0));
  const loyalty = r.perks.filter((p) => p.type === "loyalty").reduce((a, p) => a + (p.rate ?? 0), 0);
  const warranty = r.perks.find((p) => p.type === "extended_warranty");
  return {
    shippingAud: shipping,
    importGstAud: gst,
    importDutyAud: 0,
    // cashback needs a tracked online click-through; an in-store claim forfeits it
    cashbackAud: claimed ? 0 : r2(sticker * bestCashback),
    loyaltyAud: r2(sticker * loyalty),
    giftCardAud: prefs.maxSavings && r.giftCard ? r2(sticker * r.giftCard.pct) : 0,
    perkAud: warranty ? Math.min(warranty.estValueAud ?? 0, prefs.warrantyValueAud) : 0,
    pickupAud: c.pickupStore ? prefs.pickupValueAud : 0,
  };
}

const total = (stickerAud: number, c: ReturnType<typeof components>) =>
  Math.max(
    0,
    r2(stickerAud + c.shippingAud + c.importGstAud + c.importDutyAud - c.cashbackAud - c.loyaltyAud - c.giftCardAud - c.perkAud - c.pickupAud),
  );

export function priceAll(cands: Candidate[], prefs: Prefs): Quote[] {
  const quotes = cands.map((c): Quote => {
    const sticker = c.listing.priceAud;
    const comp = components(c, sticker, prefs, false);
    const base = total(sticker, comp);
    const breakdown: Breakdown = { stickerAud: sticker, ...comp };
    const warnings: string[] = [];
    const notes: string[] = [];
    const { retailer: r } = c;

    if (r.intl) warnings.push("No Australian warranty. GST + import duty may apply.");
    if (!r.shipping.known && !c.pickupStore) warnings.push("Shipping is an estimate - confirm at checkout");
    if (c.listing.stock === "backorder") warnings.push("Backorder");
    if (c.listing.stock === "out_of_stock") warnings.push("Out of stock");
    if (comp.giftCardAud) notes.push(`Gift card saving assumes a discounted card: ${r.giftCard!.note}`);
    if (comp.cashbackAud) notes.push("Cashback needs a click-through via a cashback portal; rates are typical, not live");
    if (comp.perkAud) notes.push("Warranty value counts only if you buy the extended warranty");

    // price-beat / price-match claim against the cheapest eligible competitor
    let effective = base;
    const pmk = r.priceMatch.kind;
    if ((pmk === "beat" || pmk === "match") && !r.intl) {
      const refs = cands
        .filter(
          (o) =>
            o.retailer.id !== r.id &&
            !o.retailer.intl &&
            (o.retailer.tier === "T1" || o.retailer.tier === "T1S") &&
            o.listing.stock === "in_stock" &&
            o.match.confidence >= 85,
        )
        .sort((a, b) => a.listing.priceAud - b.listing.priceAud);
      const ref = refs[0];
      if (ref) {
        const pct = pmk === "beat" ? r.priceMatch.percent : 0;
        const claimedPrice = r2(ref.listing.priceAud * (1 - pct / 100));
        if (claimedPrice < sticker) {
          const cc = components(c, claimedPrice, prefs, true);
          const claimEffective = total(claimedPrice, cc);
          breakdown.claim = {
            refRetailerId: ref.retailer.id,
            refRetailerName: ref.retailer.name,
            refPriceAud: ref.listing.priceAud,
            refUrl: ref.listing.url,
            percent: pct,
            resultAud: claimedPrice,
            savingAud: r2(sticker - claimedPrice),
            policySummary: r.priceMatch.summary,
            isEstimate: true,
          };
          if (prefs.maxSavings && claimEffective < base) effective = claimEffective;
        }
      }
    }
    return { retailerId: r.id, listing: c.listing, match: c.match, baseEffectiveAud: base, effectiveAud: effective, breakdown, warnings, notes, pickup: c.pickupStore };
  });

  quotes.sort((a, b) => a.effectiveAud - b.effectiveAud || b.match.confidence - a.match.confidence);
  quotes.forEach((q, i) => (q.rank = i + 1));
  return quotes;
}

/** Wording for an in-store / online price-beat claim. */
export function claimScript(q: Quote, retailerName: string): string | null {
  const c = q.breakdown.claim;
  if (!c) return null;
  return [
    `Hi, I'd like to make a price ${c.percent ? "beat" : "match"} claim at ${retailerName}.`,
    `Item: ${q.listing.title}`,
    `Your price: $${q.breakdown.stickerAud.toFixed(2)}`,
    `${c.refRetailerName} price: $${c.refPriceAud.toFixed(2)} (in stock) - ${c.refUrl}`,
    c.percent ? `Your policy: beat by ${c.percent}% -> $${c.resultAud.toFixed(2)}` : `Your policy: match -> $${c.resultAud.toFixed(2)}`,
    `I can show the page on my phone.`,
  ].join("\n");
}
