import type { Diff, Fingerprint, MatchResult } from "./types";

const BRANDS = [
  "lenovo", "asus", "acer", "apple", "dell", "hp", "msi", "gigabyte", "samsung", "lg", "sony", "microsoft",
  "razer", "corsair", "logitech", "nvidia", "amd", "intel", "crucial", "kingston", "western digital", "wd",
  "seagate", "sandisk", "tp-link", "netgear", "dyson", "bose", "jbl", "nintendo", "canon", "nikon", "dji",
  "zotac", "palit", "sapphire", "powercolor", "xfx", "evga", "inno3d", "galax", "hisense", "tcl", "philips",
  "brother", "epson", "xerox", "kyocera", "ricoh", "lexmark", "nike", "adidas", "puma", "new balance", "asics", "converse",
  "vans", "under armour", "reebok", "skechers", "uggs", "ugg", "levi's", "levis", "the north face", "patagonia", "champion",
  "lululemon", "columbia", "birkenstock", "crocs", "hoka", "brooks", "dewalt", "makita", "ryobi", "bosch", "milwaukee",
  "stanley", "karcher", "weber", "breville", "delonghi", "nespresso", "kitchenaid", "tefal", "sunbeam", "fisher & paykel",
  "lego", "fitbit", "garmin", "gopro", "ninja", "shark", "miele", "electrolux", "bissell", "oral-b", "braun", "thule",
];

const num = (s: string) => parseFloat(s.replace(",", "."));
const gb = (v: string, unit: string) => Math.round(num(v) * (unit.toLowerCase() === "tb" ? 1024 : 1));

export function parseFingerprint(raw: string): Fingerprint {
  const t = raw.replace(/\s+/g, " ").trim();
  const lower = t.toLowerCase();
  const fp: Fingerprint = { condition: "new" };

  fp.brand = BRANDS.find((b) => new RegExp(`\\b${b.replace(/[-.]/g, "\\$&")}\\b`).test(lower));
  if (fp.brand === "wd") fp.brand = "western digital";

  if (/\b(refurb(ished)?|renewed|reconditioned)\b/.test(lower)) fp.condition = "refurb";
  else if (/\bopen[- ]?box\b/.test(lower)) fp.condition = "open_box";
  else if (/\b(ex[- ]?display|ex[- ]?demo)\b/.test(lower)) fp.condition = "open_box";
  else if (/\b(pre-?owned|second[- ]?hand|used)\b/.test(lower)) fp.condition = "used";

  const scr = t.match(/\b(\d{2}(?:\.\d)?)\s?(?:"|”|inch|in\b|-inch)/i);
  if (scr) fp.screen = num(scr[1]);

  fp.panel = (lower.match(/\b(oled|qled|mini[- ]?led|ips|va|tn)\b/) ?? [])[1]?.replace(/[- ]/g, "");
  const res = lower.match(/\b(2\.8k|2\.5k|3k|3\.2k|4k|8k|qhd|wqhd|wqxga\+?|wuxga|fhd|uhd|1080p|1440p|2160p|1920x1200|2880x1800)\b/);
  if (res) fp.resolution = normaliseRes(res[1]);

  const cpu =
    lower.match(/\bcore ultra [3579]\b[- ]?\s?\d{3}[a-z]*/) ??
    lower.match(/\bcore ultra [3579]\b/) ??
    lower.match(/\bi[3579][- ]?\d{4,5}[a-z]{0,2}\b/) ??
    lower.match(/\bryzen [3579] \d{4}[a-z0-9]*/) ??
    lower.match(/\bsnapdragon x[a-z]* ?\w*/) ??
    lower.match(/\bm[1-4]( pro| max| ultra)?\b/);
  if (cpu) fp.cpu = cpu[0].replace(/[- ]+/g, " ").trim();

  const gpu = lower.match(/\b(rtx|gtx|rx|arc)\s?(\d{3,4})(\s?(ti super|ti|super|xt|xtx|gre))?/);
  if (gpu) fp.gpu = `${gpu[1]} ${gpu[2]}${gpu[4] ? " " + gpu[4] : ""}`;

  // capacity tokens, labelled by the word that follows
  let ram: number | undefined, storage: number | undefined;
  const loose: number[] = [];
  let consumed = -1; // end of a label already claimed by the previous capacity ("32GB RAM 1TB")
  for (const m of lower.matchAll(/\b(\d{1,4}(?:\.\d)?)\s?(gb|tb)\b/g)) {
    const val = gb(m[1], m[2]);
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const after = lower.slice(end).match(/^\s*\[?(ram|memory|ddr\d?x?|lpddr\d?x?|unified|ssd|storage|nvme|hdd|m\.2|pcie|emmc|flash|gddr\d?x?|vram)/);
    const beforeM = lower.slice(Math.max(0, start - 10), start).match(/(ram|memory|ddr\d?x?|ssd|storage|nvme)\s*:?\s*$/);
    let tag = "";
    if (after) {
      tag = after[1];
      consumed = end + after[0].length;
    } else if (beforeM && start - beforeM[0].length >= consumed) tag = beforeM[1];
    if (/^(gddr|vram)/.test(tag)) continue;
    if (/^(ram|memory|ddr|lpddr|unified)/.test(tag)) ram = val;
    else if (/^(ssd|storage|nvme|hdd|m\.2|pcie|emmc|flash)/.test(tag)) storage = val;
    else loose.push(val);
  }
  // bracketed tag like "[1TB]" at end of JB titles
  for (const val of loose) {
    if (val >= 256 && storage === undefined) storage = val;
    else if (val < 256 && val >= 4 && ram === undefined && !gpu) ram = val;
  }
  fp.ramGb = ram;
  fp.storageGb = storage;

  fp.model = extractModel(t, fp.brand);
  return fp;
}

function normaliseRes(r: string) {
  const m: Record<string, string> = { wqhd: "qhd", "1080p": "fhd", "1440p": "qhd", "2160p": "4k", uhd: "4k", "wqxga+": "2.8k", "2880x1800": "2.8k", "1920x1200": "wuxga" };
  return m[r] ?? r;
}

/** Model code: token mixing letters+digits with length>=5 that is not a capacity/size/cpu/gpu token. */
function extractModel(t: string, brand?: string): string | undefined {
  const skip = /^(2-?in-?1|wi-?fi\d*e?|usb-?[a-c]\d*|\d+(gb|tb|hz|mhz|w|mah|mp|k|in)|ddr\d|gddr\d.*|usb\d?.*|wifi\d.*|i[3579]\d{4}.*|rtx\d+.*|gtx\d+.*|core.*|ryzen.*)$/i;
  for (const tok of t.split(/[\s,()[\]/]+/)) {
    const c = tok.replace(/[^a-z0-9-]/gi, "");
    if (c.length < 5 || !/[a-z]/i.test(c) || !/\d/.test(c) || skip.test(c)) continue;
    if (brand && c.toLowerCase() === brand) continue;
    return c.toLowerCase().replace(/-/g, "");
  }
  return undefined;
}

const KEY_ATTRS: Array<keyof Fingerprint> = ["screen", "ramGb", "storageGb", "cpu", "gpu", "panel", "resolution"];
const VARIANT = new Set(["pro", "max", "plus", "ultra", "ti", "super", "mini", "lite", "slim", "se", "air", "xt", "xtx", "gre", "fe"]);
const ATTR_TOK = /^(\d+(\.\d)?(gb|tb|k|hz|w|mah|mp)|qhd|fhd|uhd|wuxga|oled|ips|qled)$/;
const STOP = new Set(["the", "a", "and", "with", "for", "in", "of", "new", "gb", "tb"]);
// marketing / colour words that differ between stores for the same product
const NOISE = new Set([
  "laptop", "notebook", "pc", "edition", "aura", "gen", "copilot", "ai", "windows", "w11", "w11h", "home", "touch", "intel",
  "graphics", "card", "video", "ram", "memory", "ssd", "storage", "display", "grey", "gray", "black", "silver", "white", "blue",
  "luna", "storm", "platinum", "gold", "pink", "green", "red", "titanium", "cosmic", "arctic",
]);
const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b2-?in-?1\b/g, "2in1")
    .replace(/[^a-z0-9.]+/g, " ")
    .split(" ")
    .filter((w) => (w.length > 1 || /\d/.test(w)) && !STOP.has(w) && !NOISE.has(w));

/** Accessory / spare-part words: a listing with one of these is not the product unless the user searched for it. */
const ACCESSORY = /(?:^|[^a-z])(cases?|covers?|ear ?pads?|ear ?cups?|cushions?|replacement|protectors?|skins?|straps?|stands?|holders?|mounts?|chargers?|cables?|pouch|sleeves?|ear ?tips?|filters?|compatible|screen guard|tempered|decals?|brackets?|remote|repair|hinge|kit|parts?|spare|lot of|lot|headband|pads?|dongle|adapters?|ink|toners?|cartridges?|drums?|refills?|ribbons?|labels?|laces?|insoles?|hangers?|swatch(?:es)?)(?![a-z])/i;

/** want = fingerprint of the product the user is after; got = candidate listing */
export function matchListing(
  want: Fingerprint, wantText: string, got: Fingerprint, gotText: string,
  ids?: { wantGtin?: string; gotGtin?: string; wantMpn?: string; gotMpn?: string },
): MatchResult {
  const diff: Diff[] = [];
  const unknown: string[] = [];

  const acc = gotText.match(ACCESSORY);
  if (acc && !ACCESSORY.test(wantText)) return { kind: "rejected", confidence: 0, diff: [{ attr: "accessory", want: "the product itself", got: acc[0] }], unknown };

  if (ids?.wantGtin && ids.gotGtin) {
    if (ids.wantGtin === ids.gotGtin) return { kind: "exact", confidence: 99, diff, unknown };
  }
  const norm = (s?: string) => s?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wm = norm(ids?.wantMpn) ?? want.model;
  const gm = norm(ids?.gotMpn) ?? got.model;
  const modelEq = !!wm && !!gm && (wm === gm || gotText.toLowerCase().replace(/[^a-z0-9]/g, "").includes(wm));

  if (want.brand && got.brand && want.brand !== got.brand) diff.push({ attr: "brand", want: want.brand, got: got.brand });
  for (const k of KEY_ATTRS) {
    const w = want[k];
    if (w === undefined) continue;
    const g = got[k];
    if (g === undefined) unknown.push(k);
    else if (g !== w) diff.push({ attr: k, want: w as string | number, got: g as string | number });
  }
  if (diff.length) return { kind: "rejected", confidence: 0, diff, unknown };

  if (modelEq) {
    // same model code, no attribute contradiction
    return { kind: "exact", confidence: unknown.length ? 90 : 97, diff, unknown };
  }

  const wt = tokens(wantText);
  const canon = (t: string) => t.replace(/^(\d+)i$/, "$1");
  const gotAll = new Set(tokens(gotText).map(canon));
  // digit-bearing want tokens (family number, e.g. "9i", "14") must appear in the listing
  // only the family/model part of the query (first tokens) must match exactly; later tokens just add confidence
  const missing = wt.slice(0, 5).filter((w) => /\d/.test(w) && !ATTR_TOK.test(w) && !gotAll.has(canon(w)));
  if (missing.length) {
    return { kind: "rejected", confidence: 0, diff: [{ attr: "model", want: missing.join(" "), got: "not in listing" }], unknown };
  }
  // variant words ("pro", "max", "ti"...) in the listing but not in the query => different product
  const strip = (s: string) => s.toLowerCase().replace(/core ultra [3579]|ultra [3579]\b/g, " ");
  const wv = new Set(tokens(strip(wantText)));
  const extra = tokens(strip(gotText)).filter((w) => VARIANT.has(w) && !wv.has(w));
  if (extra.length) {
    return { kind: "rejected", confidence: 0, diff: [{ attr: "variant", want: "base model", got: extra.join(" ") }], unknown };
  }
  const gt = new Set(tokens(gotText));
  const cover = wt.length ? wt.filter((w) => gt.has(w)).length / wt.length : 0;
  const confirmed = KEY_ATTRS.filter((k) => want[k] !== undefined && got[k] === want[k]).length;
  const wanted = KEY_ATTRS.filter((k) => want[k] !== undefined).length;
  let conf = 35 + 45 * cover + (wanted ? 15 * (confirmed / wanted) : 5);
  if (want.brand && got.brand === want.brand) conf += 5;
  if (unknown.length) conf = Math.min(conf, 84);
  if (cover < 0.75) return { kind: "rejected", confidence: Math.round(conf), diff: [{ attr: "title", want: wantText, got: gotText }], unknown };
  return { kind: "fuzzy", confidence: Math.round(Math.min(conf, 95)), diff, unknown };
}

// ---------- look-alike search ----------
const GARMENTS: Array<[RegExp, string]> = [
  [/\b(t-?shirts?|tees?)\b/, "t-shirt"],
  [/\b(hoodies?|hooded)\b/, "hoodie"],
  [/\b(sweatshirts?|crew ?necks?|jumpers?|sweaters?)\b/, "sweatshirt"],
  [/\bpolos?\b/, "polo shirt"],
  [/\b(singlets?|tank tops?)\b/, "singlet"],
  [/\bshirts?\b/, "shirt"],
  [/\bjackets?\b/, "jacket"],
  [/\bshorts\b/, "shorts"],
  [/\b(jeans|pants|trousers)\b/, "pants"],
  [/\bdress(es)?\b/, "dress"],
];
const STYLES = ["oversized", "boxy", "cropped", "vintage", "graphic", "heavyweight", "relaxed", "slim", "longline", "washed"];

export interface Lookalike { query: string; type: string; typeRe: RegExp; style: string[] }

/** What kind of garment and which style words a product page/query describes, for a "find similar" search. */
export function lookalike(title: string, description = "", host = ""): Lookalike | undefined {
  const text = `${title} ${description}`.toLowerCase();
  const hit = GARMENTS.find(([re]) => re.test(text)) ?? (/tees?$/.test(host.split(".")[0]) ? GARMENTS[0] : undefined);
  if (!hit) return undefined;
  const style = STYLES.filter((w) => new RegExp(`\\b${w}\\b`).test(text)).slice(0, 2);
  if (/drop[- ]shoulder/.test(text) && style.length < 2) style.push("drop shoulder");
  return { query: [...style, hit[1]].join(" "), type: hit[1], typeRe: hit[0], style };
}

/** Similar-item match: same garment type; style words in the listing title raise confidence. */
export function matchLookalike(want: Lookalike, gotText: string): MatchResult {
  const g = gotText.toLowerCase();
  if (ACCESSORY.test(gotText) || !want.typeRe.test(g)) return { kind: "rejected", confidence: 0, diff: [], unknown: [] };
  const hits = want.style.filter((w) => g.includes(w)).length;
  return { kind: "fuzzy", confidence: Math.min(84, 70 + 7 * hits) /* < 85: never a price-match reference */, diff: [], unknown: [] };
}
