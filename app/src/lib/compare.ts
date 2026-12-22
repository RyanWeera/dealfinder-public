import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import registry from "@/data/retailers.json";
import { resolveUrl, searchRetailer, verifyListing, type ResolvedPage } from "./adapters";
import { lookalike, matchListing, matchLookalike, parseFingerprint } from "./fingerprint";
import { findStores } from "./geo";
import { claimScript, priceAll, type Candidate } from "./pricing";
import { extractSpecs, type SpecItem } from "./specs";
import type { Diff, Fingerprint, MatchResult, Prefs, PriceMatch, Quote, RawListing, Retailer, Store, Tier } from "./types";

export const RETAILERS = registry as unknown as Retailer[];
const byId = new Map(RETAILERS.map((r) => [r.id, r]));

export const DEFAULT_PREFS: Prefs = {
  warrantyValueAud: 0,
  pickupValueAud: 0,
  maxSavings: true,
  tiers: ["T1", "T1S", "T2"],
  conditions: ["new"],
};

export interface CompareInput {
  q?: string;
  url?: string;
  prefs?: Partial<Prefs>;
}

export interface UncheckedRetailer {
  retailerId: string;
  name: string;
  tier: Tier;
  searchUrl: string;
  reason: string;
  priceMatch: PriceMatch;
  pickup?: Store;
}

export interface CompareOutput {
  query: { text: string; searchQuery: string; fingerprint: Fingerprint; source?: ResolvedPage };
  best?: { retailerId: string; name: string; effectiveAud: number; headline: string; steps: string[] };
  results: Array<Quote & { retailerName: string; tier: Tier; priceMatch: PriceMatch; claimScript: string | null; deEmphasised: boolean }>;
  similar: Array<{ retailerId: string; name: string; title: string; url: string; priceAud: number; diff: Diff[] }>;
  unchecked: UncheckedRetailer[];
  local: Array<{ label: string; url: string }>;
  history?: { lowestSeenAud: number; samples: number };
  /** full spec sheet read from the product page (undefined value = page does not state it) */
  specs: SpecItem[];
  specSource?: string;
  location?: { maxDriveMin: number; storesFound: number; error?: string; estimated: boolean };
  notes: string[];
}

// ---------- tiny per-retailer cache (10 min) ----------
const cache = new Map<string, { exp: number; v: RawListing[] | Error }>();
async function cached(r: Retailer, q: string): Promise<RawListing[]> {
  const key = `${r.id}|${q}`;
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) {
    if (hit.v instanceof Error) throw hit.v;
    return hit.v;
  }
  try {
    // full query plus a short brand+family query; sites rank long queries unpredictably
    const short = q.split(" ").slice(0, 3).join(" ");
    const lists: RawListing[][] = [];
    for (const x of short !== q ? [q, short] : [q]) lists.push(await searchRetailer(r, x)); // sequential: be gentle
    const seen = new Set<string>();
    const v = lists.flat().filter((l) => !seen.has(l.url) && seen.add(l.url));
    cache.set(key, { exp: Date.now() + 10 * 60_000, v });
    return v;
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    cache.set(key, { exp: Date.now() + 60_000, v: err });
    throw err;
  }
}

// ---------- price history (file-backed, MVP) ----------
const HIST = "data/history.json";
type Hist = Record<string, Array<{ t: number; r: string; p: number }>>;
function recordHistory(key: string, quotes: Quote[]) {
  try {
    let h: Hist = {};
    try { h = JSON.parse(readFileSync(HIST, "utf8")); } catch {}
    const arr = (h[key] ??= []);
    const t = Date.now();
    for (const q of quotes) arr.push({ t, r: q.retailerId, p: q.listing.priceAud });
    h[key] = arr.slice(-2000);
    mkdirSync(dirname(HIST), { recursive: true });
    // written beside it first, so a stop halfway cannot leave a damaged file
    writeFileSync(HIST + ".part", JSON.stringify(h));
    renameSync(HIST + ".part", HIST);
    const ps = h[key].map((x) => x.p);
    return { lowestSeenAud: Math.min(...ps), samples: ps.length };
  } catch {
    return undefined;
  }
}

function buildSearchQuery(text: string): string {
  return text
    .replace(/[\[\](){}"“”,]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 8)
    .join(" ");
}

export async function compare(input: CompareInput): Promise<CompareOutput> {
  const prefs: Prefs = { ...DEFAULT_PREFS, ...input.prefs };
  const notes: string[] = [];
  let text = (input.q ?? "").trim();
  let source: ResolvedPage | undefined;
  let wantIds: { wantGtin?: string; wantMpn?: string } = {};

  if (input.url) {
    source = await resolveUrl(input.url);
    text = source.title;
    wantIds = { wantGtin: source.gtin, wantMpn: source.mpn };
  }
  if (!text) throw new Error("Provide a product name or URL");

  // store lookup runs alongside the price fetches
  const loc = prefs.location;
  const maxDrive = prefs.maxDriveMin ?? 30;
  const storesP = loc ? findStores(loc.lat, loc.lon, maxDrive).catch((e: Error) => e) : undefined;

  const want = parseFingerprint(text);
  if (!want.brand && source?.brand) want.brand = source.brand.toLowerCase();
  // fill attributes the title leaves out from the page's own description / spec table
  if (source) {
    const more = parseFingerprint(`${source.specText ?? ""}\n${source.description ?? ""}`);
    for (const k of ["screen", "ramGb", "storageGb", "cpu", "gpu", "panel", "resolution"] as const) {
      if (want[k] === undefined && more[k] !== undefined) (want as unknown as Record<string, unknown>)[k] = more[k];
    }
  }
  const adhoc = new Map<string, Retailer>();
  const lookup = (id: string) => (byId.get(id) ?? adhoc.get(id))!;
  const like = prefs.lookalike ? lookalike(text, source?.description, source?.host) : undefined;
  if (prefs.lookalike && !like) notes.push("Could not tell what kind of item this is, so searched for the exact product instead.");
  const searchQuery = like ? like.query : buildSearchQuery(text);

  const pool = RETAILERS.filter((r) => prefs.tiers.includes(r.tier));
  const live = pool.filter((r) => r.adapter);
  const unchecked: UncheckedRetailer[] = [];

  const settled = await Promise.allSettled(live.map((r) => cached(r, searchQuery)));
  const raw: RawListing[] = [];
  settled.forEach((s, i) => {
    const r = live[i];
    if (s.status === "fulfilled") {
      if (!s.value.length) unchecked.push(mk(r, searchQuery, "No matching listing found"));
      raw.push(...s.value);
    } else unchecked.push(mk(r, searchQuery, `Live check failed (${s.reason?.message ?? "error"})`));
  });
  for (const r of pool) {
    if (!live.includes(r)) unchecked.push(mk(r, searchQuery, r.adapter === "ebay" ? "Needs eBay API keys" : "No price reader for this store yet - open the search link"));
  }

  // nearest in-range store per retailer
  const nearest = new Map<string, Store>();
  let location: CompareOutput["location"];
  if (storesP) {
    const s = await storesP;
    if (s instanceof Error) location = { maxDriveMin: maxDrive, storesFound: 0, error: s.message, estimated: false };
    else {
      for (const st of s) if (st.driveMin <= maxDrive && !nearest.has(st.retailerId)) nearest.set(st.retailerId, st);
      location = { maxDriveMin: maxDrive, storesFound: nearest.size, estimated: [...nearest.values()].some((x) => x.estimated) };
    }
  }
  for (const u of unchecked) u.pickup = nearest.get(u.retailerId);

  // the page the user pasted counts as a listing even if the retailer has no adapter
  if (source?.priceAud) {
    let sr = RETAILERS.find((r) => source!.host.endsWith(r.domain.replace(/^www\./, "")));
    if (!sr) {
      // a store we do not list: still price the page the user gave us
      const name = source.host.replace(/^www\./, "");
      sr = {
        id: `page:${name}`, name, tier: "T1S", country: "AU", domain: source.host, searchUrl: source.url, adapter: null,
        pickup: false, returnDays: 30, shipping: { assumedAud: 15, known: false }, perks: [],
        priceMatch: { kind: "unknown", percent: 0, summary: "Policy not confirmed - ask in store or check site", verified: false },
      };
      adhoc.set(sr.id, sr);
    }
    if (!raw.some((l) => l.url === source!.url)) {
      raw.push({ retailerId: sr.id, title: source.title, url: source.url, priceAud: source.priceAud, stock: source.stock ?? "unknown", image: source.image, gtin: source.gtin, mpn: source.mpn });
      const i = unchecked.findIndex((u) => u.retailerId === sr!.id);
      if (i >= 0) unchecked.splice(i, 1);
    }
  }

  // ---- match ----
  const accepted: Candidate[] = [];
  let notStocked = 0;
  const similar: CompareOutput["similar"] = [];
  for (const l of raw) {
    const r = lookup(l.retailerId);
    const got = parseFingerprint(l.title);
    // the page the user gave us is the product by definition
    const m: MatchResult =
      l.url === source?.url
        ? { kind: "exact", confidence: 100, diff: [], unknown: [] }
        : like
          ? matchLookalike(like, l.title)
          : matchListing(want, text, got, l.title, { ...wantIds, gotGtin: l.gtin, gotMpn: l.mpn });
    if (m.kind === "rejected") {
      if (m.diff.length) similar.push({ retailerId: r.id, name: r.name, title: l.title, url: l.url, priceAud: l.priceAud, diff: m.diff });
      continue;
    }
    if (!prefs.conditions.includes(got.condition)) continue;
    if (m.confidence < 70) continue;
    // the page the user pasted is always shown (flagged), even when the store lists it as backorder
    if (prefs.inStockOnly && l.url !== source?.url && (l.stock === "out_of_stock" || l.stock === "backorder")) {
      notStocked++;
      continue;
    }
    if (prefs.freeShipping && r.shipping.assumedAud > 0) continue;
    accepted.push({ listing: l, match: m, retailer: r, pickupStore: prefs.deliverable || prefs.freeShipping ? undefined : nearest.get(r.id) });
  }
  // price sanity: an unlisted accessory or part slips through title matching; drop prices far below the pack
  if (accepted.length >= 4) {
    const ps = accepted.map((a) => a.listing.priceAud).sort((a, b) => a - b);
    const median = ps[Math.floor(ps.length / 2)];
    for (let i = accepted.length - 1; i >= 0; i--) {
      if (accepted[i].listing.url !== source?.url && accepted[i].listing.priceAud < median * 0.35) accepted.splice(i, 1);
    }
  }

  // best candidate per retailer: in-stock first, then cheapest
  const perRetailer = new Map<string, Candidate>();
  for (const c of accepted) {
    // look-alikes are different products: keep the cheapest few per store, not just one
    const key = like ? `${c.retailer.id}|${c.listing.url}` : c.retailer.id;
    const cur = perRetailer.get(key);
    const score = (x: Candidate) => (x.listing.stock === "out_of_stock" ? 1e9 : 0) + x.listing.priceAud;
    if (!cur || score(c) < score(cur)) perRetailer.set(key, c);
  }
  // accuracy pass: confirm price + stock on the product page itself (search snippets go stale)
  let cands = await Promise.all(
    [...perRetailer.values()].sort((a, b) => a.listing.priceAud - b.listing.priceAud).slice(0, like ? 24 : undefined).map(async (c) =>
      c.retailer.adapter === "shopify" || c.retailer.adapter === "scorptec" ? { ...c, listing: await verifyListing(c.listing) } : c,
    ),
  );
  if (prefs.inStockOnly) {
    const ok = (s: string) => s === "in_stock" || s === "low_stock";
    const before = cands.length;
    // the page the user pasted always stays, even when it does not state stock
    cands = cands.filter((c) => ok(c.listing.stock) || c.listing.url === source?.url);
    notStocked += before - cands.length;
  }
  const quotes = priceAll(cands, prefs);

  const results = quotes
    .filter((q) => !(prefs.pickupOnly && loc) || q.pickup)
    .map((q, i) => ({ ...q, rank: i + 1 }))
    .map((q) => {
    const r = lookup(q.retailerId);
    return {
      ...q,
      retailerName: r.name,
      tier: r.tier,
      priceMatch: r.priceMatch,
      claimScript: claimScript(q, r.name),
      deEmphasised: q.match.confidence < 85,
    };
  });

  let best: CompareOutput["best"];
  const top = results.find((x) => x.listing.stock !== "out_of_stock");
  if (top) {
    const steps: string[] = [];
    const c = top.breakdown.claim;
    const claimed = !!c && top.effectiveAud < top.baseEffectiveAud;
    const px = claimed ? c!.resultAud : top.breakdown.stickerAud;
    const f = px / top.breakdown.stickerAud; // gift card / loyalty scale with the price actually paid
    if (claimed) {
      steps.push(`Show ${c!.refRetailerName}'s $${c!.refPriceAud.toFixed(2)} listing at ${top.retailerName} and claim: ${c!.policySummary} -> $${c!.resultAud.toFixed(2)} (estimate).`);
    } else steps.push(`Buy online at ${top.retailerName} for $${px.toFixed(2)}.`);
    if (top.breakdown.giftCardAud) steps.push(`Pay with a discounted ${top.retailerName} gift card when one is available (-$${(top.breakdown.giftCardAud * f).toFixed(2)}).`);
    if (top.breakdown.cashbackAud && !claimed) steps.push(`Click through a cashback portal first (-$${top.breakdown.cashbackAud.toFixed(2)}).`);
    if (top.breakdown.loyaltyAud) steps.push(`Scan loyalty card (worth ~$${(top.breakdown.loyaltyAud * f).toFixed(2)}).`);
    best = {
      retailerId: top.retailerId,
      name: top.retailerName,
      effectiveAud: top.effectiveAud,
      headline: `$${top.effectiveAud.toFixed(2)} true cost at ${top.retailerName}`,
      steps,
    };
  } else notes.push("No in-stock match found among live-checked retailers. Open the unchecked links below.");

  // spec sheet: the page the user gave us, else the product page of the best-ranked store
  let specPage: ResolvedPage | undefined = source;
  if (!specPage && top) {
    specPage = await Promise.race([
      resolveUrl(top.listing.url).catch(() => undefined),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 25000)),
    ]);
  }
  const allSpecs = extractSpecs({
    title: specPage?.title ?? text,
    description: specPage?.description,
    specText: specPage?.specText,
  });
  // the spec sheet is electronics-shaped: for clothes, homewares etc. it would be rows of blanks
  const specs = like ? [] : allSpecs.filter((x) => x.value).length >= 3 ? allSpecs : [];

  const history = cands.length ? recordHistory(fpKey(want, text), quotes) : undefined;

  const q = encodeURIComponent(searchQuery);
  const local = [
    { label: "Facebook Marketplace", url: `https://www.facebook.com/marketplace/search/?query=${q}` },
    { label: "Gumtree", url: `https://www.gumtree.com.au/s-${encodeURIComponent(searchQuery.replace(/\s+/g, "-"))}/k0` },
    { label: "eBay AU (local pickup)", url: `https://www.ebay.com.au/sch/i.html?_nkw=${q}&LH_PrefLoc=1&LH_LocalPickup=1` },
    { label: "OzBargain", url: `https://www.ozbargain.com.au/search/node/${q}` },
  ];

  if (prefs.inStockOnly && notStocked) notes.push(`${notStocked} matching listing(s) hidden: backorder, out of stock or stock unknown.`);
  notes.push("Prices and policies marked estimate come from a hand-maintained registry - confirm before buying.");
  const uncheckedOut = prefs.pickupOnly && loc ? unchecked.filter((u) => u.pickup) : unchecked;
  return { query: { text, searchQuery, fingerprint: want, source }, best, results, similar, unchecked: uncheckedOut, local, history, specs, specSource: specPage?.url, location, notes };
}

function mk(r: Retailer, q: string, reason: string): UncheckedRetailer {
  return {
    retailerId: r.id, name: r.name, tier: r.tier, reason, priceMatch: r.priceMatch,
    searchUrl: r.searchUrl.replace("{q}", encodeURIComponent(q)),
  };
}

function fpKey(fp: Fingerprint, text: string) {
  return [fp.brand, fp.model, fp.screen, fp.ramGb, fp.storageGb, fp.cpu, fp.gpu].filter(Boolean).join("|") || text.toLowerCase().slice(0, 60);
}
