import { pageHtml } from "./adapters";
import * as cheerio from "cheerio";
import { extractCards } from "./extract";
import RETAILERS from "../data/retailers.json";
import type { Retailer } from "./types";

/** Brand -> id of that brand's own AU store in the registry, where the id is not the brand name. */
const BRAND_STORE: Record<string, string> = {
  asus: "asusstore", google: "googlestore", sony: "sony", "western digital": "westerndigital", wd: "westerndigital",
  tp: "tplink", "tp-link": "tplink", sandisk: "sandisk", apple: "apple", playstation: "playstation", ps5: "playstation",
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Product pages on the maker's own store for this product (their spec lists are the most complete).
 * Searches the brand's store, then keeps results whose title carries the model code / most query tokens.
 */
export async function manufacturerPages(brand: string | undefined, model: string | undefined, text: string, minHits = 3): Promise<string[]> {
  if (!brand) return [];
  const b = brand.toLowerCase();
  const id = BRAND_STORE[b] ?? b.replace(/[^a-z0-9]/g, "");
  const store = (RETAILERS as unknown as Retailer[]).find((r) => r.id === id);
  if (!store || store.searchUrl.includes("google.com/search")) return [];

  const q = text.split(/\s+/).slice(0, 6).join(" ");
  const url = store.searchUrl.replace("{q}", encodeURIComponent(q));
  // cards (link + price) where the store shows prices; plain product links where it does not (spec pages)
  const harvest = (html: string): Array<{ title: string; url: string }> => {
    const out = extractCards(html, url).map((c) => ({ title: c.title, url: c.url }));
    const $ = cheerio.load(html);
    $("a[href]").each((_, el) => {
      const t = ($(el).attr("title") || $(el).text() || $(el).find("img").attr("alt") || "").replace(/\s+/g, " ").trim();
      let href = "";
      try {
        href = new URL($(el).attr("href") ?? "", url).href;
      } catch {}
      if (t.length >= 8 && /^https?:/.test(href)) out.push({ title: t, url: href.split("#")[0] });
    });
    return out;
  };
  const toks = text.toLowerCase().split(/[^a-z0-9.+]+/).filter((t) => t.length >= 3 && !["the", "and", "with", "for", "laptop"].includes(t));
  const m = model ? norm(model) : "";
  const best = (cards: Array<{ title: string; url: string }>) =>
    cards
      .map((c) => {
        const title = norm(c.title);
        const hit = toks.filter((t) => title.includes(norm(t))).length;
        return { url: c.url, score: hit + (m && title.includes(m) ? 5 : 0) };
      })
      .filter((c) => c.score >= Math.min(minHits, toks.length))
      .sort((a, b2) => b2.score - a.score)
      .slice(0, 3)
      .map((c) => c.url);

  try {
    return best(harvest(await pageHtml(url, 15000)));
  } catch {
    return [];
  }
}
