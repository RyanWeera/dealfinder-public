export type Tier = "T1" | "T1S" | "T2" | "T3";
export type PriceMatchKind = "beat" | "match" | "none" | "unknown";
export type Stock = "in_stock" | "low_stock" | "backorder" | "out_of_stock" | "unknown";

export interface Perk {
  type: "extended_warranty" | "loyalty" | "cashback" | "service" | "other";
  label: string;
  program?: string;
  rate?: number;
  estValueAud?: number;
}

export interface PriceMatch {
  kind: PriceMatchKind;
  percent: number;
  summary: string;
  conditions?: string;
  url?: string;
  verified: boolean;
}

export interface Retailer {
  id: string;
  name: string;
  tier: Tier;
  country: string;
  intl?: boolean;
  domain: string;
  searchUrl: string; // contains {q}
  adapter: "shopify" | "scorptec" | "ebay" | "amazon" | "page" | null;
  pickup: boolean;
  returnDays: number;
  shipping: { assumedAud: number; known: boolean };
  perks: Perk[];
  priceMatch: PriceMatch;
  giftCard?: { pct: number; note: string };
}

export interface Fingerprint {
  brand?: string;
  model?: string;
  screen?: number;
  ramGb?: number;
  storageGb?: number;
  cpu?: string;
  gpu?: string;
  panel?: string;
  resolution?: string;
  condition: "new" | "refurb" | "open_box" | "used";
}

export interface RawListing {
  retailerId: string;
  title: string;
  url: string;
  priceAud: number;
  wasAud?: number;
  stock: Stock;
  image?: string;
  gtin?: string;
  mpn?: string;
  /** price/stock re-read from the product page's own structured data */
  verified?: boolean;
  /** the search-result price, when the product page disagreed */
  searchPriceAud?: number;
}

export interface Diff {
  attr: string;
  want: string | number;
  got: string | number;
}

export interface MatchResult {
  kind: "exact" | "fuzzy" | "rejected";
  confidence: number;
  diff: Diff[];
  unknown: string[];
}

export interface Store {
  retailerId: string;
  name: string;
  address?: string;
  lat: number;
  lon: number;
  distanceKm: number;
  driveMin: number;
  /** true when drive time is a straight-line estimate rather than a routed time */
  estimated: boolean;
}

export interface Prefs {
  /** buyer location; enables in-store pickup lookup */
  location?: { lat: number; lon: number };
  maxDriveMin?: number;
  /** drop anything you can't collect from a store within maxDriveMin */
  pickupOnly?: boolean;
  /** find look-alike items (same garment type and style) instead of the exact product */
  lookalike?: boolean;
  /** price as delivered to the buyer: no store-pickup shipping saving */
  deliverable?: boolean;
  /** only retailers whose shipping is free */
  freeShipping?: boolean;
  /** drop backorder / out-of-stock / unknown-stock listings */
  inStockOnly?: boolean;
  /** value placed on extended warranty: 0 | 150 | 250 */
  warrantyValueAud: number;
  pickupValueAud: number;
  /** assume every price-beat/match claim succeeds, best cashback portal, discounted gift cards */
  maxSavings: boolean;
  tiers: Tier[];
  conditions: Array<Fingerprint["condition"]>;
}

export interface Breakdown {
  stickerAud: number;
  shippingAud: number;
  importGstAud: number;
  importDutyAud: number;
  cashbackAud: number;
  loyaltyAud: number;
  giftCardAud: number;
  perkAud: number;
  pickupAud: number;
  claim?: {
    refRetailerId: string;
    refRetailerName: string;
    refPriceAud: number;
    refUrl: string;
    percent: number;
    resultAud: number;
    savingAud: number;
    policySummary: string;
    isEstimate: true;
  };
}

export interface Quote {
  retailerId: string;
  listing: RawListing;
  match: MatchResult;
  /** true cost if you buy it online with no claim */
  baseEffectiveAud: number;
  /** best achievable true cost (== base if no claim helps) */
  effectiveAud: number;
  breakdown: Breakdown;
  warnings: string[];
  notes: string[];
  rank?: number;
  pickup?: Store;
}
