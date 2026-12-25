import { lookup as dnsLookup } from "node:dns";
import { isIP } from "node:net";
import * as cheerio from "cheerio";
import { Agent } from "undici";
import { extractCards } from "./extract";
import type { RawListing, Retailer, Stock } from "./types";

const UA = "DealScoutAU/0.1";

// ---- SSRF guard ----------------------------------------------------------------
// This server fetches URLs the caller supplies, so every destination must be a public
// address. Matching on the hostname is not enough: a name can resolve to a private
// address, "2130706433" is 127.0.0.1 written in decimal, and a redirect can land on
// either. So the resolved address is what gets checked, the socket is pinned to an
// address that passed, and every redirect hop is checked before it is followed.

/** Loopback, private, link-local (169.254.169.254 is the cloud metadata endpoint), CGNAT, multicast, reserved. */
export function isPrivateAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  // one spelling per IPv6 address: URL turns ::ffff:192.168.1.1 and 0:0:0:0:0:ffff:c0a8:101 into ::ffff:c0a8:101
  const plain = isIP(bare) === 6 ? new URL(`http://[${bare}]`).hostname.slice(1, -1) : bare;
  const mapped = /^::(?:ffff:(?:0:)?)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(plain)?.slice(1).map((h) => parseInt(h, 16));
  const v4 = isIP(plain) === 4 ? plain : mapped?.map((h) => `${h >> 8}.${h & 255}`).join(".");
  if (v4) {
    const [a = 0, b = 0, c = 0] = v4.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
      (a === 198 && (b === 18 || b === 19)) || // benchmarking
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  // 64:ff9b: (NAT64) and 2002: (6to4) also carry an IPv4 address inside
  return plain === "::" || plain === "::1" || /^(64:ff9b|2002):/.test(plain) || /^f[cd]/.test(plain) || /^fe[89a-f]/.test(plain); // fe80::/10 link-local, fec0::/10 site-local
}

/** Every address the host resolves to, or the literal itself when it is already an IP. */
function addressesOf(hostname: string): Promise<string[]> {
  const literal = hostname.replace(/^\[|\]$/g, "");
  if (isIP(literal)) return Promise.resolve([literal]);
  return new Promise((resolve, reject) =>
    dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) =>
      err ? reject(new Error(`Could not resolve ${hostname}`)) : resolve(addrs.map((a) => a.address)),
    ),
  );
}

/** Throws unless the URL is http(s) and every address its host resolves to is public. */
export async function assertPublicUrl(url: string): Promise<void> {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error("Only http(s) URLs");
  const addrs = await addressesOf(u.hostname);
  // one private answer condemns the host: round-robin could serve it on the next lookup
  if (!addrs.length || addrs.some(isPrivateAddress)) throw new Error("Private hosts not allowed");
}

// Pins the socket to an address that passed the check, so a name cannot answer with a
// public address here and a private one a moment later when the connection is opened.
const safeAgent = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      dnsLookup(hostname, { ...options, all: true, verbatim: true }, (err, addrs) => {
        if (err) return callback(err, "", 0);
        if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address)))
          return callback(new Error("Private hosts not allowed"), "", 0);
        // undici asks with all:true and wants the list back; anything else is "Invalid IP address: undefined"
        callback(null, options.all ? (addrs as never) : addrs[0].address, addrs[0].family);
      });
    },
  },
});

type FetchInit = RequestInit & { dispatcher?: Agent };

const REDIRECT = new Set([301, 302, 303, 307, 308]);
const MAX_HOPS = 5;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;

/** Stops reading a body past `max` bytes, counted after decompression. */
export function capBody(res: Response, max = MAX_PAGE_BYTES): Response {
  if (!res.body) return res;
  let size = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      size += chunk.byteLength;
      if (size > max) throw new Error("Page too large");
      out.enqueue(chunk);
    },
  });
  return new Response(res.body.pipeThrough(count), res);
}

async function get(url: string, init: RequestInit = {}, ms = 10000, retry = true): Promise<Response> {
  let target = url;
  let method = init.method ?? "GET";
  let body = init.body;
  for (let hop = 0; ; hop++) {
    await assertPublicUrl(target);
    const send: FetchInit = {
      ...init,
      method,
      body,
      headers: { "user-agent": UA, "accept-language": "en-AU,en;q=0.9", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(ms),
      redirect: "manual", // followed by hand below, so each hop is checked first
      dispatcher: safeAgent,
    };
    const res = await fetch(target, send);
    if (res.status === 429 && retry) {
      await new Promise((r) => setTimeout(r, 1200)); // rate limited: wait once
      return get(url, init, ms, false);
    }
    if (REDIRECT.has(res.status)) {
      const loc = res.headers.get("location");
      await res.body?.cancel();
      if (!loc) throw new Error(`HTTP ${res.status} without a location`);
      if (hop >= MAX_HOPS) throw new Error("Too many redirects");
      target = new URL(loc, target).toString();
      // 303, and 301/302 off a non-GET, continue as a GET without the body, as browsers do
      if (res.status === 303 || (res.status < 307 && method !== "GET" && method !== "HEAD")) {
        method = "GET";
        body = undefined;
      }
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return capBody(res);
  }
}

/** HTML for a page, read by the guarded fetch. */
export async function pageHtml(url: string, ms = 12000): Promise<string> {
  return (await get(url, {}, ms, false)).text();
}

const money = (s: string) => {
  const m = s.replace(/,/g, "").match(/\d+(?:\.\d{1,2})?/);
  return m ? parseFloat(m[0]) : NaN;
};

// ---- Shopify predictive search (JB Hi-Fi, Mwave, any Shopify AU store) ----
async function shopify(r: Retailer, q: string): Promise<RawListing[]> {
  const u = `https://${r.domain}/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product&resources[limit]=10`;
  const j = await (await get(u)).json();
  const items: any[] = j?.resources?.results?.products ?? [];
  return items
    .map((p): RawListing => {
      const tags: string[] = p.tags ?? [];
      const stock: Stock = !p.available ? "out_of_stock" : tags.includes("AwaitingStock") ? "backorder" : "in_stock";
      const was = parseFloat(p.compare_at_price_max);
      return {
        retailerId: r.id,
        title: String(p.title),
        url: `https://${r.domain}${String(p.url).split("?")[0]}`,
        priceAud: parseFloat(p.price),
        wasAud: was > 0 ? was : undefined,
        stock,
        image: p.image,
      };
    })
    .filter((l) => Number.isFinite(l.priceAud));
}

// ---- Scorptec (server-rendered SLI grid) ----
async function scorptec(r: Retailer, q: string): Promise<RawListing[]> {
  const html = await pageHtml(r.searchUrl.replace("{q}", encodeURIComponent(q)));
  const $ = cheerio.load(html);
  const out: RawListing[] = [];
  $(".grid-product-wrapper").each((_, el) => {
    const a = $(el).find('a[data-tb-sid="st_title-link"]').first();
    const href = a.attr("href") ?? "";
    const real = new URL(href, "https://www.scorptec.com.au").searchParams.get("url") ?? href;
    const status = ($(el).find(".grid-product-stock").attr("data-status") ?? "").toLowerCase();
    const price = money($(el).find(".grid-product-price").first().text());
    if (!a.text().trim() || !Number.isFinite(price)) return;
    out.push({
      retailerId: r.id,
      title: a.text().trim().replace(/\s+/g, " "),
      url: real,
      priceAud: price,
      stock: status.includes("in stock") ? "in_stock" : status.includes("sold") ? "out_of_stock" : "unknown",
      image: $(el).find("img").first().attr("src"),
    });
  });
  return out;
}

// ---- eBay AU ----
let ebayTok: { v: string; exp: number } | undefined;
/** Reads the public search results page; used when there are no API keys. */
async function ebayHtml(r: Retailer, q: string): Promise<RawListing[]> {
  const url = `https://${r.domain}/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_BIN=1&LH_ItemCondition=1000&_sop=15`;
  const html = await pageHtml(url, 15000);
  if (/Pardon our interruption/i.test(html)) throw new Error("eBay refused the request (try again in a few minutes)");
  const $ = cheerio.load(html);
  const out: RawListing[] = [];
  $("li.s-card").each((_, el) => {
    const e = $(el);
    const title = e.find(".s-card__title").first().text().replace(/^New Listing/i, "").replace(/Opens in a new window or tab/i, "").trim();
    const href = e.find('a[href*="/itm/"]').first().attr("href");
    const price = money(e.find(".s-card__price").first().text().replace(/.*?(AU\s*)?\$/, "$"));
    if (!title || !href || /^shop on ebay$/i.test(title) || !Number.isFinite(price)) return;
    const ship = e.text().match(/\+\s*(?:AU\s*)?\$\s*([\d,.]+)\s*delivery/i);
    out.push({
      retailerId: r.id,
      title,
      url: href.split("?")[0],
      priceAud: price + (ship ? parseFloat(ship[1].replace(/,/g, "")) : 0),
      stock: "in_stock",
      image: e.find("img").first().attr("src"),
    });
  });
  return out.slice(0, 24);
}

/** Browse API (needs EBAY_CLIENT_ID / EBAY_CLIENT_SECRET). */
async function ebay(r: Retailer, q: string): Promise<RawListing[]> {
  const id = process.env.EBAY_CLIENT_ID, secret = process.env.EBAY_CLIENT_SECRET;
  if (!id || !secret) return ebayHtml(r, q); // no API keys: scrape the results page
  if (!ebayTok || ebayTok.exp < Date.now()) {
    const t = await (
      await get("https://api.ebay.com/identity/v1/oauth2/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64") },
        body: "grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope",
      })
    ).json();
    ebayTok = { v: t.access_token, exp: Date.now() + (t.expires_in - 60) * 1000 };
  }
  const u = `https://api.ebay.com/buy/browse/v1/item_summary/search?q=${encodeURIComponent(q)}&limit=20&filter=${encodeURIComponent("buyingOptions:{FIXED_PRICE},conditions:{NEW},deliveryCountry:AU,priceCurrency:AUD")}`;
  const j = await (await get(u, { headers: { authorization: `Bearer ${ebayTok.v}`, "x-ebay-c-marketplace-id": "EBAY_AU" } })).json();
  return (j.itemSummaries ?? [])
    .filter((i: any) => i.price?.currency === "AUD")
    .map((i: any): RawListing => ({
      retailerId: r.id,
      title: i.title,
      url: i.itemWebUrl,
      priceAud: parseFloat(i.price.value) + parseFloat(i.shippingOptions?.[0]?.shippingCost?.value ?? "0"),
      stock: "in_stock",
      image: i.image?.imageUrl,
    }));
}

// ---- Amazon AU search results (server-rendered; includes third-party sellers) ----
async function amazon(r: Retailer, q: string): Promise<RawListing[]> {
  const html = await pageHtml(r.searchUrl.replace("{q}", encodeURIComponent(q)), 15000);
  if (/api-services-support@amazon|Enter the characters you see below/i.test(html)) throw new Error("Amazon refused the request");
  const $ = cheerio.load(html);
  const out: RawListing[] = [];
  $('div[data-component-type="s-search-result"]').each((_, el) => {
    const e = $(el);
    const asin = e.attr("data-asin");
    const title = e.find("img.s-image").attr("alt")?.trim();
    const price = money(e.find(".a-price .a-offscreen").first().text());
    if (!asin || !title || !Number.isFinite(price)) return;
    const text = e.text();
    const was = money(e.find(".a-price.a-text-price .a-offscreen").first().text());
    out.push({
      retailerId: r.id,
      title,
      url: `https://${r.domain}/dp/${asin}`,
      priceAud: price,
      wasAud: Number.isFinite(was) && was > price ? was : undefined,
      stock: /currently unavailable/i.test(text) ? "out_of_stock" : /only \d+ left/i.test(text) ? "low_stock" : "in_stock",
      image: e.find("img.s-image").attr("src"),
    });
  });
  return out.slice(0, 24);
}

// ---- generic search-page reader: product cards (link + price) from any rendered search page ----
async function page(r: Retailer, q: string): Promise<RawListing[]> {
  const url = r.searchUrl.replace("{q}", encodeURIComponent(q));
  const html = await pageHtml(url, 15000);
  return extractCards(html, url).map((c) => ({ ...c, retailerId: r.id }));
}

const ADAPTERS: Record<string, (r: Retailer, q: string) => Promise<RawListing[]>> = { shopify, scorptec, ebay, amazon, page };

export async function searchRetailer(r: Retailer, q: string): Promise<RawListing[]> {
  const fn = r.adapter && ADAPTERS[r.adapter];
  if (!fn) throw new Error("no live adapter");
  return fn(r, q);
}

// ---- accuracy pass: re-read price + availability from the product page's JSON-LD ----
const AVAIL: Array<[RegExp, Stock]> = [
  [/InStock|InStoreOnly|OnlineOnly/i, "in_stock"],
  [/LimitedAvailability/i, "low_stock"],
  [/OutOfStock|SoldOut|Discontinued/i, "out_of_stock"],
  [/BackOrder|PreOrder|PreSale/i, "backorder"],
];

export async function verifyListing(l: RawListing): Promise<RawListing> {
  try {
    const $ = cheerio.load(await pageHtml(l.url, 12000));
    const nodes: any[] = [];
    const walk = (n: any) => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === "object") {
        nodes.push(n);
        if (n["@graph"]) walk(n["@graph"]);
      }
    };
    $('script[type="application/ld+json"]').each((_, el) => {
      try { walk(JSON.parse($(el).text())); } catch {}
    });
    const prod = nodes.find((n) => ([] as string[]).concat(n["@type"] ?? []).includes("Product") && n.offers);
    const offers: any[] = ([] as any[]).concat(prod?.offers ?? []).flatMap((o) => (o?.offers ? o.offers : [o]));
    const offer = offers.find((o) => /^AUD$/i.test(o?.priceCurrency ?? "") && Number.isFinite(parseFloat(o?.price ?? o?.lowPrice)));
    if (!offer) return l;
    const price = parseFloat(offer.price ?? offer.lowPrice);
    const stock = AVAIL.find(([re]) => re.test(String(offer.availability ?? "")))?.[1];
    return {
      ...l,
      priceAud: price,
      stock: stock ?? l.stock,
      verified: true,
      searchPriceAud: Math.abs(price - l.priceAud) > 0.005 ? l.priceAud : undefined,
    };
  } catch {
    return l;
  }
}

// ---- Flow A: resolve a pasted product URL via JSON-LD / OpenGraph ----
export interface ResolvedPage {
  title: string;
  brand?: string;
  mpn?: string;
  gtin?: string;
  priceAud?: number;
  stock?: Stock;
  image?: string;
  /** product description + spec-table text, used to fill attributes the title leaves out */
  description?: string;
  specText?: string;
  host: string;
  url: string;
}

/** JSON-LD values can be numbers or objects: keep trimmed text only, empty counts as missing. */
const ldText = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() || undefined : undefined);

export async function resolveUrl(url: string): Promise<ResolvedPage> {
  const u = new URL(url);
  await assertPublicUrl(u.toString());
  const html = await pageHtml(u.toString(), 15000);
  const $ = cheerio.load(html);
  const nodes: any[] = [];
  const walk = (n: any) => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === "object") {
      nodes.push(n);
      if (n["@graph"]) walk(n["@graph"]);
    }
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      walk(JSON.parse($(el).text()));
    } catch {}
  });
  const prod = nodes.find((n) => ([] as string[]).concat(n["@type"] ?? []).includes("Product"));
  const offers: any[] = ([] as any[]).concat(prod?.offers ?? []).flatMap((o) => (o?.offers ? o.offers : [o]));
  const offer = offers.find((o) => /^AUD$/i.test(o?.priceCurrency ?? "") && Number.isFinite(parseFloat(o?.price ?? o?.lowPrice))) ?? offers[0];
  // every price here is shown as AUD, so one in another currency is no price
  const price = /^(AUD)?$/i.test(offer?.priceCurrency ?? "") ? (offer?.price ?? offer?.lowPrice) : undefined;
  const title = prod?.name ?? $('meta[property="og:title"]').attr("content") ?? $("title").text();
  if (!title) throw new Error("Could not read product title from page");

  const strip = (h: string) =>
    cheerio.load(`<div>${h.replace(/<\/(p|li|div|tr|h\d)>|<br\s*\/?>/gi, "\n")}</div>`)("div").text().replace(/[ \t]+/g, " ").replace(/\n\s*/g, "\n").trim();
  const description = strip(String(prod?.description ?? $('meta[name="description"]').attr("content") ?? $('meta[property="og:description"]').attr("content") ?? "")).slice(0, 2500);

  // spec tables / definition lists / "specs" lists
  const rows: string[] = [];
  $("table tr").slice(0, 120).each((_, tr) => {
    const c = $(tr).find("th,td");
    if (c.length >= 2) rows.push(`${$(c[0]).text().trim()}: ${$(c[1]).text().trim()}`);
  });
  $("dl").slice(0, 12).each((_, dl) => {
    const dts = $(dl).find("dt"), dds = $(dl).find("dd");
    dts.each((i, dt) => {
      rows.push(`${$(dt).text().trim()}: ${$(dds[i]).text().trim()}`);
    });
  });
  $('[class*="spec" i] li').slice(0, 60).each((_, li) => {
    rows.push($(li).text().trim());
  });
  (prod?.additionalProperty ? ([] as any[]).concat(prod.additionalProperty) : []).forEach((p: any) => rows.push(`${p?.name}: ${p?.value}`));
  const specText = rows.join("\n").replace(/[ \t]+/g, " ").slice(0, 3500);

  const availability = String(offer?.availability ?? "");
  const stock = AVAIL.find(([re]) => re.test(availability))?.[1];
  const img = ([] as any[]).concat(prod?.image ?? $('meta[property="og:image"]').attr("content") ?? [])[0];

  return {
    title: String(title).trim().slice(0, 300), // a page sets this, and some title regexes are quadratic
    brand: ldText(prod?.brand?.name ?? prod?.brand),
    mpn: ldText(prod?.mpn) ?? ldText(prod?.sku),
    gtin: prod?.gtin13 ?? prod?.gtin ?? prod?.gtin12,
    priceAud: price ? money(String(price)) : undefined,
    stock,
    image: typeof img === "string" ? img : img?.url,
    description,
    specText,
    host: u.hostname,
    url: u.toString(),
  };
}
