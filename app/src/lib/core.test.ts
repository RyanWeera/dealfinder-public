import assert from "node:assert/strict";
import { test } from "node:test";
import { lookalike, matchListing, matchLookalike, parseFingerprint } from "./fingerprint";
import { priceAll } from "./pricing";
import { resolveUrl } from "./adapters";
import { proxy } from "../proxy";
import type { Prefs, Retailer } from "./types";
import registry from "../data/retailers.json";

const R = registry as unknown as Retailer[];
const get = (id: string) => R.find((r) => r.id === id)!;
const m = (want: string, got: string) => matchListing(parseFingerprint(want), want, parseFingerprint(got), got);

test("parses RAM and storage from 'Nn GB 1TB'", () => {
  const fp = parseFingerprint("Lenovo Yoga 9i 14 2.8K OLED 32GB 1TB");
  assert.equal(fp.ramGb, 32);
  assert.equal(fp.storageGb, 1024);
  assert.equal(fp.panel, "oled");
  assert.equal(fp.brand, "lenovo");
});

test("rejects 512GB for a 1TB query, 16GB for 32GB", () => {
  const a = m("Lenovo Yoga 9i 14 2.8K OLED 32GB 1TB", 'Lenovo Yoga 9 14" 2.8K OLED Laptop 32GB 512GB');
  assert.equal(a.kind, "rejected");
  assert.ok(a.diff.some((d) => d.attr === "storageGb"));
  const b = m("Lenovo Yoga 9i 14 2.8K OLED 32GB 1TB", 'Lenovo Yoga 9 14" 2.8K OLED Laptop 16GB 1TB');
  assert.ok(b.diff.some((d) => d.attr === "ramGb"));
});

test("accepts same product with family 9i == 9", () => {
  const a = m("Lenovo Yoga 9i 14 2.8K OLED 32GB 1TB", 'Lenovo Yoga 9 14" 2.8K OLED 2-in-1 Laptop (Core Ultra 7) 32GB 1TB');
  assert.notEqual(a.kind, "rejected");
});

test("rejects different family number and variant suffix", () => {
  assert.equal(m("Lenovo Yoga 9i 14 OLED", 'Lenovo Yoga 7 14" OLED').kind, "rejected");
  assert.equal(m("RTX 4070", "ASUS RTX 4070 Ti 12GB").kind, "rejected");
});

test("price-beat: Officeworks beats $2999 by 5% -> 2849.05", () => {
  const prefs: Prefs = { warrantyValueAud: 0, pickupValueAud: 0, maxSavings: true, tiers: ["T1", "T1S"], conditions: ["new"] };
  const mk = (id: string, price: number) => ({
    retailer: get(id),
    match: { kind: "exact" as const, confidence: 97, diff: [], unknown: [] },
    listing: { retailerId: id, title: "X", url: `https://${id}.test/x`, priceAud: price, stock: "in_stock" as const },
  });
  const q = priceAll([mk("domayne", 2999), mk("officeworks", 3100)], prefs);
  const ow = q.find((x) => x.retailerId === "officeworks")!;
  assert.equal(ow.breakdown.claim?.resultAud, 2849.05);
  assert.equal(ow.breakdown.claim?.refRetailerId, "domayne");
  assert.ok(ow.effectiveAud < 2849.05 + 1); // minus gift card/loyalty
  assert.equal(q[0].retailerId, "officeworks");
});

test("every retailer carries a price-match indicator", () => {
  for (const r of R) assert.ok(["beat", "match", "none", "unknown"].includes(r.priceMatch.kind), r.id);
});

test("'32GB RAM 1TB' reads as 32 GB memory and 1 TB storage; WUXGA parsed", () => {
  const fp = parseFingerprint('Lenovo Yoga 7i 2-in-1 14" Gen 11 Aura Edition WUXGA OLED Core Ultra 7 355 32GB RAM 1TB Laptop - Luna Grey');
  assert.equal(fp.ramGb, 32);
  assert.equal(fp.storageGb, 1024);
  assert.equal(fp.resolution, "wuxga");
  assert.equal(fp.screen, 14);
});

test("description-style text: '1TB SSD storage with 32GB RAM'", () => {
  const fp = parseFingerprint("Intel Core Ultra 7 processor. 1TB SSD storage with 32GB RAM. Integrated graphics");
  assert.equal(fp.ramGb, 32);
  assert.equal(fp.storageGb, 1024);
});

test("spec sheet: JB-style description yields cores, RAM, storage, ports, wifi", async () => {
  const { extractSpecs } = await import("./specs");
  const s = extractSpecs({
    title: 'Lenovo Yoga 9 14" 2.8K OLED 2-in-1 Copilot+ AI PC Laptop (Intel Core Ultra 7-355)[1TB]',
    description:
      '14" 2.8K WQXGA+ (2880 x 1800) OLED touch display\nIntel Core Ultra 7 - 355 8 core processor (up to 4.7GHz)\n1TB SSD storage with 32GB RAM\nIntegrated Intel graphics\n1 x HDMI port\n2 x Thunderbolt 4.0 ports\nBluetooth v5.4\nWi-Fi 7 (802.11 be)\nWindows 11 Home',
    specText: "Battery capacity: 75 Wh\nBattery life: Up to 14 hours\nWeight: 1.32 kg",
  });
  const v = (l: string) => s.find((x) => x.label === l)?.value;
  assert.equal(v("CPU cores"), "8");
  assert.equal(v("RAM"), "32 GB");
  assert.match(v("Storage") ?? "", /1\s?TB/i);
  assert.match(v("Wi-Fi") ?? "", /Wi-Fi 7/i);
  assert.match(v("Bluetooth") ?? "", /5\.4/);
  assert.match(v("Ports") ?? "", /Thunderbolt/i);
  assert.match(v("Battery capacity") ?? "", /75/);
  assert.match(v("Battery life (claimed)") ?? "", /14/);
  assert.equal(v("Weight"), "1.32 kg");
});

test("spec sheet: RAM speed, TGP and PSU for a graphics card page", async () => {
  const { extractSpecs } = await import("./specs");
  const s = extractSpecs({
    title: "ASUS ROG Strix GeForce RTX 5070 12GB GDDR7 OC Edition",
    description: "12GB GDDR7 memory. Total graphics power 250W. Recommended power supply 750W. DDR5 6000 MHz kit compatible.",
  });
  const v = (l: string) => s.find((x) => x.label === l)?.value;
  assert.equal(v("Video memory"), "12 GB");
  assert.equal(v("Power draw (TDP/TGP)"), "250 W");
  assert.equal(v("PSU needed"), "750 W");
});

test("non-electronics: shoes and printers match on name, reject accessories and other models", () => {
  assert.equal(parseFingerprint("Nike Air Max 90 Men's Shoes").brand, "nike");
  assert.notEqual(m("Nike Air Max 90", "Nike Air Max 90 Mens Sneakers White").kind, "rejected");
  assert.equal(m("Nike Air Max 90", "Nike Air Max 95 Mens Sneakers").kind, "rejected");
  assert.notEqual(m("Brother HL-L2350DW Mono Laser Printer", "Brother HLL2350DW Wireless Mono Laser Printer").kind, "rejected");
  assert.equal(m("Brother HL-L2350DW Printer", "Brother TN-2450 Toner Cartridge for HL-L2350DW").kind, "rejected");
});

test("look-alike: page description gives garment + style; similar tees pass, other items and accessories do not", () => {
  const w = lookalike("Happy Sprout", "Heavy knit, oversized and boxy with a drop shoulder", "beantees.example")!;
  assert.equal(w.query, "oversized boxy t-shirt");
  assert.equal(matchLookalike(w, "Plain Oversized Boxy T-Shirt").kind, "fuzzy");
  assert.equal(matchLookalike(w, "Cargo Shorts").kind, "rejected");
  assert.equal(matchLookalike(w, "T-Shirt Hanger").kind, "rejected");
  assert.ok(matchLookalike(w, "Boxy T-Shirt").confidence < 85);
});

test("a page title is cut to 300 characters", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(`<title>${"a -".repeat(1000)}</title>`));
  assert.equal((await resolveUrl("http://1.1.1.1/p")).title.length, 300); // a literal address: no DNS, no network
});

test("JSON-LD ids and brand that are not strings are read as text or left out", async (t) => {
  let ld: object = {};
  t.mock.method(globalThis, "fetch", async () => new Response(`<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Thing", ...ld })}</script>`));
  ld = { sku: 12345, brand: { name: 360 } };
  const a = await resolveUrl("http://1.1.1.1/p");
  assert.deepEqual([a.mpn, a.brand], ["12345", "360"]);
  ld = { mpn: " ", sku: " AB-1 ", brand: { name: { "@value": "x" } } };
  const b = await resolveUrl("http://1.1.1.1/p");
  assert.deepEqual([b.mpn, b.brand], ["AB-1", undefined]);
});

test("the API answers only to local or allowed Host names, and not to other sites", () => {
  const call = (host: string, site?: string) =>
    proxy(new Request("http://x/api/geocode", { headers: { host, ...(site && { "sec-fetch-site": site }) } }))?.status;
  process.env.ALLOWED_HOSTS = "my-box";
  for (const host of ["localhost:3000", "127.0.0.1", "my-box:3000"]) assert.equal(call(host), undefined, host);
  for (const host of ["evil.example", "localhost.evil.example:3000", ""]) assert.equal(call(host), 403, host);
  assert.equal(call("localhost", "same-origin"), undefined);
  assert.equal(call("localhost", "cross-site"), 403);
  delete process.env.ALLOWED_HOSTS;
});
