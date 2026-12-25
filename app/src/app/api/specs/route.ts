import { resolveUrl } from "@/lib/adapters";
import { extractSpecs, type SpecItem } from "@/lib/specs";
import { manufacturerPages } from "@/lib/manufacturer";
import { rateLimited } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Fill the gaps in a spec sheet from other stores' product pages for the same product.
 * Only values a page actually states are used; a field no page states stays "Not listed".
 */
export async function POST(req: Request) {
  // a web page on another site can post plain text here, but not JSON
  if (!req.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "Send JSON" }, { status: 415 });
  try {
    const body = await req.json();
    const title: string = String(body.title ?? "").slice(0, 200);
    const have: SpecItem[] = Array.isArray(body.have) ? body.have : [];
    const urls: string[] = (Array.isArray(body.urls) ? body.urls : [])
      .filter((u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u))
      .slice(0, 8);
    const busy = rateLimited("specs");
    if (busy) return busy;
    // the maker's own store has the fullest spec list; read it first
    const maker = await Promise.race([
      manufacturerPages(
        typeof body.brand === "string" ? body.brand : undefined,
        typeof body.model === "string" ? body.model : undefined,
        title,
        have.some((s) => s.label === "CPU" && s.value) ? 2 : 3, // products with a CPU get the variant check below, so a looser title match is safe
      ).catch(() => [] as string[]),
      new Promise<string[]>((r) => setTimeout(() => r([]), 45000)),
    ]);
    // maker product pages keep their spec table on a /Specification sub-page
    const makerUrls = maker.flatMap((u) => [u, `${u.replace(/\/$/, "")}/Specification`]);
    urls.unshift(...makerUrls.filter((u) => !urls.includes(u)));
    urls.splice(10);
    if (!urls.length) return Response.json({ error: "No product pages to read" }, { status: 400 });

    const pages = await Promise.all(
      urls.map((u) =>
        Promise.race([
          resolveUrl(u).catch(() => undefined),
          new Promise<undefined>((r) => setTimeout(() => r(undefined), 80000)),
        ]),
      ),
    );

    const merged = have.map((s) => ({ ...s }));
    const key = (s: SpecItem) => `${s.group}\u0000${s.label}`;
    const index = new Map(merged.map((s, i) => [key(s), i]));
    let filled = 0;
    let read = 0;
    let skipped = 0;
    for (const p of pages) {
      if (!p) continue;
      read++;
      const got = extractSpecs({ title: p.title || title, description: p.description, specText: p.specText });
      // maker pages list several variants: skip a page whose CPU model number does not match this product's
      const cpuNums = (v?: string) => new Set(v?.match(/\b\d{3,5}[a-z]{0,2}\b/gi)?.map((x) => x.toLowerCase()));
      const mine = cpuNums(merged.find((s) => s.label === "CPU")?.value);
      const theirs = cpuNums(got.find((s) => s.label === "CPU")?.value);
      // a maker page must positively match (same CPU number); a retailer page for the same listing only must not conflict
      const isMaker = makerUrls.includes(p.url) || makerUrls.some((m) => p.url.startsWith(m));
      const overlap = [...theirs].some((n) => mine.has(n));
      if (mine.size && (isMaker ? !overlap : theirs.size > 0 && !overlap)) {
        skipped++;
        continue;
      }
      for (const s of got) {
        const i = index.get(key(s));
        if (i === undefined) {
          index.set(key(s), merged.push({ ...s }) - 1);
          if (s.value) filled++;
        } else if (!merged[i].value && s.value) {
          merged[i].value = s.value;
          filled++;
        }
      }
    }
    return Response.json({ specs: merged, filled, pagesRead: read, pagesTried: urls.length, makerPages: maker.length, skippedOtherVariant: skipped });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "failed" }, { status: 400 });
  }
}
