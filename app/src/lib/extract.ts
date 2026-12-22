import * as cheerio from "cheerio";
import type { RawListing, Stock } from "./types";

const PRICE_RE = /^\s*(?:AU?\$|\$)\s?(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{2}))?\s*$/;
const WAS_RE = /was|rrp|old|strike|save|saving|before|compare|list-?price|from-?price|monthly|per-?month|\/mo|instal|afterpay|zip|klarna/i;
const parsePrice = (s: string) => {
  const m = s.match(PRICE_RE);
  return m ? parseFloat(m[1].replace(/,/g, "") + (m[2] ? "." + m[2] : "")) : NaN;
};

/** Pull "name + link + price" cards out of any server- or client-rendered search page. */
export function extractCards(html: string, base: string): RawListing[] {
  const $ = cheerio.load(html);
  $("script,style,noscript,svg,header,footer,nav").remove();
  const byUrl = new Map<string, RawListing & { score: number }>();
  const abs = (h: string) => {
    try {
      const u = new URL(h, base);
      return /^https?:$/.test(u.protocol) ? u.origin + u.pathname + (u.search.length < 40 ? u.search : "") : "";
    } catch {
      return "";
    }
  };

  $("*").each((_, el) => {
    const node = $(el);
    if (node.children().length > 1) return;
    const text = node.text().trim();
    if (text.length > 14) return;
    const price = parsePrice(text);
    if (!Number.isFinite(price) || price < 5) return;
    // skip struck-through / "was" / finance prices
    const cls = `${node.attr("class") ?? ""} ${node.parent().attr("class") ?? ""}`;
    if (node.closest("del,s,strike").length || WAS_RE.test(cls)) return;

    // climb to the smallest ancestor holding exactly one product link with real text
    let card = node;
    for (let depth = 0; depth < 7; depth++) {
      card = card.parent();
      if (!card.length) return;
      const links = card
        .find("a[href]")
        .toArray()
        .map((a) => ({ href: abs($(a).attr("href") ?? ""), t: ($(a).attr("title") || $(a).text() || $(a).find("img").attr("alt") || "").replace(/\s+/g, " ").trim() }))
        .filter((l) => l.href && l.t.length >= 12 && !/^\$|add to|compare|wishlist|review|view all|see more/i.test(l.t));
      const urls = new Set(links.map((l) => l.href));
      if (urls.size === 1) {
        const l = links.sort((a, b) => b.t.length - a.t.length)[0];
        const cardText = card.text();
        const was = card
          .find("del,s,strike,[class*=was],[class*=old],[class*=rrp],[class*=strike]")
          .toArray()
          .map((w) => parsePrice($(w).text().trim()))
          .find((n) => Number.isFinite(n) && n > price);
        const stock: Stock = /out of stock|sold out|unavailable/i.test(cardText)
          ? "out_of_stock"
          : /pre-?order|backorder|coming soon/i.test(cardText)
            ? "backorder"
            : "in_stock";
        const prev = byUrl.get(l.href);
        const score = l.t.length - depth; // prefer long titles from tight cards
        if (!prev || score > prev.score)
          byUrl.set(l.href, { retailerId: "", title: l.t.slice(0, 200), url: l.href, priceAud: price, wasAud: was, stock, image: card.find("img").first().attr("src"), score });
        return;
      }
      if (urls.size > 1) return; // climbed into a multi-product container
    }
  });
  return [...byUrl.values()].map(({ score: _s, ...l }) => l).slice(0, 40);
}
