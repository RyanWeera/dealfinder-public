"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CompareOutput } from "@/lib/compare";
import type { PriceMatch, Store, Tier } from "@/lib/types";

const aud = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const TIER_LABEL: Record<Tier, string> = { T1: "Retailer", T1S: "Specialist", T2: "Marketplace", T3: "International" };
const CONDS = [
  ["new", "New"],
  ["refurb", "Refurb"],
  ["open_box", "Open box"],
  ["used", "Used"],
] as const;
const SCOPES = [
  ["market", "Retailers + marketplaces"],
  ["retail", "Proper retailers only"],
  ["all", "Include international"],
] as const;
type Scope = (typeof SCOPES)[number][0];
const EXAMPLES = ["ASUS ROG Strix GeForce RTX 5070 12GB", "Lenovo Yoga 9i 14 2.8K OLED 32GB 1TB", "Sony WH-1000XM5"];

const card = "rounded-2xl border border-line bg-surface";
const eyebrow = "text-xs font-semibold uppercase tracking-[0.07em] text-muted";

/** Price-match indicator: glyph + words, never colour alone. */
function MatchBadge({ pm }: { pm: PriceMatch }) {
  const s = {
    beat: { t: `Beats by ${pm.percent}%`, g: "✓✓", c: "badge-beat" },
    match: { t: "Price match", g: "✓", c: "badge-match" },
    none: { t: "No price match", g: "✗", c: "badge-none" },
    unknown: { t: "Price match unknown", g: "?", c: "badge-unknown" },
  }[pm.kind];
  return (
    <span
      title={`${pm.summary}${pm.conditions ? ` - ${pm.conditions}` : ""}${pm.verified ? "" : " (unverified: confirm with the store)"}`}
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${s.c}`}
    >
      <span aria-hidden>{s.g}</span>
      {s.t}
    </span>
  );
}

function PickupLine({ s }: { s: Store }) {
  const dir = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`;
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
      <span>
        <b className="font-semibold text-ink">{s.name}</b>
        {s.address ? `, ${s.address}` : ""} - <b className="font-semibold text-ink">{s.driveMin} min</b> drive ({s.distanceKm} km
        {s.estimated ? ", estimated" : ""})
      </span>
      <a href={dir} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-2">
        Directions
      </a>
    </p>
  );
}

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex items-center justify-between gap-3 text-sm ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <span>{label}</span>
      <input type="checkbox" className="h-[18px] w-[18px]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

type Slot = { label: string; data: CompareOutput | null; error?: string };

/** The specs most people compare on; everything else sits behind "Show all". */
const BASIC = new Set([
  "CPU", "CPU cores", "GPU", "RAM", "RAM speed", "Storage", "Size", "Resolution", "Panel",
  "Battery life (claimed)", "Power draw (TDP/TGP)", "Weight",
]);

function FillButton({ onFill, filling, msg }: { onFill?: () => void; filling?: boolean; msg?: string }) {
  if (!onFill) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={filling}
        onClick={onFill}
        title="Reads the same product on other stores' pages and fills in anything still missing"
        className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:brightness-110 disabled:opacity-60"
      >
        {filling ? "Filling in specs..." : "Fill in all specs"}
      </button>
      {msg && <span className="text-xs text-muted">{msg}</span>}
    </span>
  );
}

function SpecSheet({
  specs, source, onFill, filling, fillMsg,
}: { specs: CompareOutput["specs"]; source?: string; onFill?: () => void; filling?: boolean; fillMsg?: string }) {
  const [all, setAll] = useState(false);
  if (!specs.length) return null;
  const found = specs.filter((x) => x.value).length;
  const shown = all ? specs : specs.filter((x) => BASIC.has(x.label));
  const groups = [...new Set(shown.map((x) => x.group))];
  return (
    <section className={`${card} p-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold tracking-tight">{all ? "All specifications" : "Key specifications"}</h2>
        <span className="text-xs text-muted">{found} of {specs.length} found on the product page</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-sunken"
        >
          {all ? "Show key specs only" : `Show all ${specs.length} specs`}
        </button>
        <FillButton onFill={found < specs.length ? onFill : undefined} filling={filling} msg={fillMsg} />
      </div>
      <div className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {(all ? groups : ["Key specs"]).map((grp) => {
          const items = all ? shown.filter((x) => x.group === grp) : shown;
          return (
            <div key={grp} className={all ? "" : "sm:col-span-2"}>
              {all && <h3 className="text-xs font-semibold uppercase tracking-[0.07em] text-muted">{grp}</h3>}
              <dl className={`${all ? "mt-2" : "sm:grid sm:grid-cols-2 sm:gap-x-8"} divide-y divide-line text-sm`}>
                {items.map((x) => (
                  <div key={x.label} className="flex justify-between gap-4 py-1.5">
                    <dt className="text-muted">{x.label}</dt>
                    <dd className={`text-right ${x.value ? "font-medium" : "text-muted"}`}>{x.value ?? "Not listed"}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-expanded={all}
        onClick={() => setAll(!all)}
        className="mt-4 rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-sunken"
      >
        {all ? "Show key specs only" : `Show all ${specs.length} specs`}
      </button>
      <p className="mt-3 text-xs text-muted">
        Read from {source ? <a href={source} target="_blank" rel="noopener noreferrer" className="underline">the product page</a> : "the product page"}. Battery life and
        power figures are the maker&apos;s claims, not independent test results.
      </p>
    </section>
  );
}

/** Standalone spec-sheet HTML; rows where products differ are highlighted. */
function specSheetHtml(items: Array<{ data: CompareOutput }>): string {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const names = items.map((s) => s.data.query.text);
  const keys: Array<[string, string]> = [];
  for (const it of items)
    for (const x of it.data.specs) if (!keys.some(([g, l]) => g === x.group && l === x.label)) keys.push([x.group, x.label]);
  const rows = keys.map(([g, l]) => {
    const vals = items.map((it) => it.data.specs.find((x) => x.group === g && x.label === l)?.value);
    const differ = new Set(vals.map((v) => v ?? "")).size > 1 && vals.some((v) => v);
    return { g, l, vals, differ };
  });
  const diffCount = rows.filter((r) => r.differ).length;
  const cols = names.length + 1;
  let body = "";
  let group = "";
  for (const r of rows) {
    if (r.g !== group) {
      group = r.g;
      body += `<tr class="grp"><th colspan="${cols}">${esc(group)}</th></tr>`;
    }
    const cells = r.vals.map((v) => `<td>${v ? esc(v) : '<span class="na">Not listed</span>'}</td>`).join("");
    body += `<tr class="${r.differ ? "diff" : ""}"><td>${esc(r.l)}</td>${cells}</tr>`;
  }
  const price = items
    .map((it) => `<td>${it.data.best ? `${aud(it.data.best.effectiveAud)} at ${esc(it.data.best.name)}` : "No live price"}</td>`)
    .join("");
  const css =
    "*{-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{margin:14mm}" +
    "body{font:14px/1.45 system-ui,sans-serif;margin:32px;color:#14201c}h1{font-size:22px;margin:0 0 4px}p{color:#5b6b66;margin:0 0 16px}" +
    "table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:7px 10px;border-bottom:1px solid #d5dfdc;vertical-align:top}" +
    "thead th{border-bottom:2px solid #14201c}tr.grp th{background:#e8eeec;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#5b6b66}" +
    "tr.diff td{background:#fff3c4;font-weight:600}tr.diff td:first-child{border-left:4px solid #e0a100}.na{color:#8a9893;font-weight:400}" +
    ".key{display:inline-block;background:#fff3c4;border-left:4px solid #e0a100;padding:2px 8px;margin-left:6px}";
  const html =
    `<!doctype html><html lang="en-AU"><meta charset="utf-8"><title>Spec comparison</title><style>${css}</style>` +
    `<h1>Spec comparison</h1><p>${new Date().toLocaleDateString("en-AU")} &middot; ${diffCount} of ${rows.length} specs differ <span class="key">highlighted</span></p>` +
    `<table><thead><tr><th>Spec</th>${names.map((n) => `<th>${esc(n)}</th>`).join("")}</tr></thead><tbody>` +
    `<tr><td>Best true cost</td>${price}</tr>${body}</tbody></table>` +
    `<p style="margin-top:16px">Specs are read from each product page; battery and power figures are the maker's claims.</p></html>`;
  return html;
}

function downloadSpecSheet(items: Array<{ data: CompareOutput }>) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([specSheetHtml(items)], { type: "text/html" }));
  a.download = `spec-comparison-${new Date().toISOString().slice(0, 10)}.html`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Print only the spec sheet (not the whole page) through a hidden frame. */
function printSpecSheet(items: Array<{ data: CompareOutput }>) {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  f.srcdoc = specSheetHtml(items);
  f.onload = () => {
    f.contentWindow?.focus();
    f.contentWindow?.print();
    setTimeout(() => f.remove(), 60000);
  };
  document.body.appendChild(f);
}

/** Side-by-side view of 2+ searched products. */
function CompareTable({
  slots, onFill, filling, fillMsg, getFilled,
}: { slots: Slot[]; onFill?: () => void; filling?: boolean; fillMsg?: string; getFilled?: () => Promise<Slot[]> }) {
  /** Print / download always use the filled-in sheet: fill first if that has not run yet. */
  const exportWith = async (fn: (items: Array<{ data: CompareOutput }>) => void) => {
    const src = getFilled ? await getFilled() : slots;
    fn(src.filter((s): s is Slot & { data: CompareOutput } => !!s.data));
  };
  const [allSpecs, setAllSpecs] = useState(false);
  const items = slots.filter((s): s is Slot & { data: CompareOutput } => !!s.data);
  const costs = items.map((s) => s.data.best?.effectiveAud ?? Infinity);
  const min = Math.min(...costs);
  const sorted = [...costs].sort((a, b) => a - b);
  const gap = Number.isFinite(sorted[1]) && Number.isFinite(sorted[0]) ? sorted[1] - sorted[0] : 0;
  const winner = Number.isFinite(min) ? items[costs.indexOf(min)] : undefined;
  const cols = `minmax(150px,170px) repeat(${items.length}, minmax(200px, 1fr))`;

  const row = (label: string, cells: Array<ReactNode>, differ = false) => (
    <div key={label} className="grid items-start gap-x-4 border-t border-line py-3 text-sm" style={{ gridTemplateColumns: cols }}>
      <div className="font-medium text-muted">{label}</div>
      {cells.map((c, i) => (
        <div key={i} className={differ ? "font-semibold text-ink" : ""}>
          {c ?? <span className="text-muted">-</span>}
        </div>
      ))}
    </div>
  );

  return (
    <section className={`${card} overflow-x-auto p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold tracking-tight">Side by side</h2>
        <span className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={allSpecs}
            onClick={() => setAllSpecs(!allSpecs)}
            className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-sunken"
          >
            {allSpecs ? "Show key specs only" : "Show all specs"}
          </button>
          <FillButton onFill={onFill} filling={filling} msg={fillMsg} />
        </span>
      </div>
      {winner && gap > 0.5 && (
        <p className="mt-1 text-sm text-muted">
          <b className="text-ink">{winner.data.query.text}</b> is <b className="num text-accent">{aud(gap)}</b> cheaper in true cost.
        </p>
      )}
      <div className="mt-4 min-w-[560px]">
        <div className="grid gap-x-4 pb-3" style={{ gridTemplateColumns: cols }}>
          <div />
          {items.map((s, i) => (
            <div key={i}>
              <div className="text-xs font-semibold uppercase tracking-[0.07em] text-muted">Product {i + 1}</div>
              <div className="mt-1 font-semibold leading-snug">{s.data.query.text}</div>
            </div>
          ))}
        </div>

        {row(
          "Best true cost",
          items.map((s, i) => (
            <div key={i}>
              <div className={`num text-2xl font-semibold ${costs[i] === min ? "text-accent" : ""}`}>
                {s.data.best ? aud(s.data.best.effectiveAud) : "No live price"}
              </div>
              {costs[i] === min && items.length > 1 && Number.isFinite(min) && (
                <span className="mt-1 inline-block rounded-md badge-beat px-2 py-0.5 text-xs font-semibold">Cheapest</span>
              )}
            </div>
          )),
        )}
        {row("Where", items.map((s) => s.data.best?.name))}
        {row(
          "Sticker price",
          items.map((s) => {
            const q = s.data.results.find((r) => r.retailerId === s.data.best?.retailerId);
            return q ? <span className="num">{aud(q.breakdown.stickerAud)}</span> : undefined;
          }),
        )}
        {row(
          "You save",
          items.map((s) => {
            const q = s.data.results.find((r) => r.retailerId === s.data.best?.retailerId);
            const v = q ? q.breakdown.stickerAud - q.effectiveAud : 0;
            return q ? <span className="num">{v > 0.5 ? aud(v) : "-"}</span> : undefined;
          }),
        )}
        {row(
          "Price match there",
          items.map((s) => {
            const q = s.data.results.find((r) => r.retailerId === s.data.best?.retailerId);
            return q ? <MatchBadge pm={q.priceMatch} /> : undefined;
          }),
        )}
        {row(
          "Stock",
          items.map((s) => s.data.results.find((r) => r.retailerId === s.data.best?.retailerId)?.listing.stock.replace("_", " ")),
        )}
        {row(
          "Nearest pickup",
          items.map((s) => {
            const p = s.data.results.find((r) => r.retailerId === s.data.best?.retailerId)?.pickup;
            return p ? `${p.name}, ${p.driveMin} min` : undefined;
          }),
        )}
        {row("Stores priced live", items.map((s) => String(s.data.results.length)))}
        {row(
          "Other stores (cost)",
          items.map((s) => (
            <ul key={s.label} className="space-y-0.5">
              {s.data.results.slice(0, 4).map((r) => (
                <li key={r.retailerId} className="flex justify-between gap-2">
                  <span className="truncate">{r.retailerName}</span>
                  <span className="num">{aud(r.effectiveAud)}</span>
                </li>
              ))}
            </ul>
          )),
        )}

        {(() => {
          const base = items[0].data.specs.filter((x) => allSpecs || BASIC.has(x.label));
          const groups = [...new Set(base.map((x) => x.group))];
          return groups.map((grp) => (
            <div key={grp}>
              <div className="mt-2 border-t-2 border-line pt-3 text-xs font-semibold uppercase tracking-[0.07em] text-muted">{grp}</div>
              {base
                .filter((x) => x.group === grp)
                .map((spec) => {
                  const vals = items.map((it) => it.data.specs.find((x) => x.group === grp && x.label === spec.label)?.value);
                  const differ = new Set(vals.map((v) => v ?? "")).size > 1 && vals.some((v) => v);
                  return row(
                    spec.label,
                    vals.map((v) =>
                      v === undefined ? (
                        <span className="text-muted">Not listed</span>
                      ) : differ ? (
                        <span className="rounded bg-[var(--unk-bg)] px-1.5 py-0.5 text-[var(--unk-ink)]">{v}</span>
                      ) : (
                        v
                      ),
                    ),
                  );
                })}
            </div>
          ));
        })()}
        <button
          type="button"
          aria-expanded={allSpecs}
          onClick={() => setAllSpecs(!allSpecs)}
          className="mt-4 rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-sunken"
        >
          {allSpecs ? "Show key specs only" : "Show all specs"}
        </button>
        <button
          type="button"
          disabled={filling}
          onClick={() => void exportWith(downloadSpecSheet)}
          className="ml-2 mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:brightness-110"
        >
          Download spec sheet
        </button>
        <button
          type="button"
          disabled={filling}
          onClick={() => void exportWith(printSpecSheet)}
          className="ml-2 mt-4 rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-sunken"
        >
          Print spec sheet
        </button>
      </div>
    </section>
  );
}

/** The one colour choice: dark unless this browser saved light. */
function Colours() {
  const [light, setLight] = useState(false);
  useEffect(() => setLight(document.documentElement.dataset.theme === "light"), []);
  useEffect(() => document.querySelector("meta[name=theme-color]")?.setAttribute("content", light ? "#ffffff" : "#121a26"), [light]);
  return (
    <button
      type="button"
      className="rounded-lg border border-line-strong px-3 py-1.5 text-sm"
      onClick={() => {
        const next = light ? "dark" : "light";
        document.documentElement.dataset.theme = next;
        localStorage.setItem("theme", next);
        setLight(!light);
      }}
    >
      Colours: {light ? "Light" : "Dark"}
    </button>
  );
}

export default function Home() {
  const [input, setInput] = useState("");
  const [scope, setScope] = useState<Scope>("market");
  const [maxSavings, setMaxSavings] = useState(true);
  const [warranty, setWarranty] = useState(0);
  const [conds, setConds] = useState<string[]>(["new"]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [datas, setDatas] = useState<Slot[]>([]);
  const [active, setActive] = useState(0);
  const [view, setView] = useState<"results" | "compare">("results");
  const [extra, setExtra] = useState<string[]>([]);
  const data = datas[active]?.data ?? null;
  const [onlyMatch, setOnlyMatch] = useState(false);
  const [inStock, setInStock] = useState(true);
  const [addr, setAddr] = useState("");
  const [place, setPlace] = useState<{ label: string; lat: number; lon: number } | null>(null);
  const [options, setOptions] = useState<Array<{ label: string; lat: number; lon: number }>>([]);
  const [maxDrive, setMaxDrive] = useState(30);
  const [pickupOnly, setPickupOnly] = useState(false);
  const [lookalike, setLookalike] = useState(false);
  const [deliverable, setDeliverable] = useState(false);
  const [freeShipping, setFreeShipping] = useState(false);
  const [geoMsg, setGeoMsg] = useState("");
  const filledFor = useRef(new Set<string>());
  const [filling, setFilling] = useState(false);
  const [fillMsg, setFillMsg] = useState("");

  /** Read other stores' pages for each product and merge in the spec values they state. */
  async function fillSpecs(indexes: number[], skipDone = false): Promise<Slot[]> {
    const todo = indexes.filter((i) => datas[i]?.data && !(skipDone && filledFor.current.has(datas[i].data!.query.text)));
    if (!todo.length) return datas;
    setFilling(true);
    setFillMsg("");
    let total = 0;
    let failed = 0;
    const next = [...datas];
    for (const i of todo) {
      const d = next[i]?.data;
      if (!d) continue;
      const urls = [d.specSource, ...d.results.map((r) => r.listing.url)].filter((u): u is string => !!u);
      try {
        const res = await fetch("/api/specs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: d.query.text,
            brand: d.query.fingerprint?.brand,
            model: d.query.fingerprint?.model,
            have: d.specs,
            urls: [...new Set(urls)],
          }),
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? "failed");
        total += j.filled;
        filledFor.current.add(d.query.text);
        next[i] = { ...next[i], data: { ...d, specs: j.specs } };
      } catch {
        failed++;
      }
    }
    setDatas(next);
    setFillMsg(
      failed === todo.length
        ? "Could not read any other product pages."
        : `Filled ${total} more spec${total === 1 ? "" : "s"}. Anything still "Not listed" is not stated on any page we could read.`,
    );
    setFilling(false);
    return next;
  }

  // remember address + drive time between visits (browser only; sent only to our own API)
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem("dealscout.loc") ?? "null");
      if (s?.place) {
        setPlace(s.place);
        setAddr(s.place.label);
      }
      if (s?.maxDrive) setMaxDrive(s.maxDrive);
      if (s?.pickupOnly) setPickupOnly(true);
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("dealscout.loc", JSON.stringify({ place, maxDrive, pickupOnly }));
    } catch {}
  }, [place, maxDrive, pickupOnly]);

  async function locate() {
    setGeoMsg("");
    setOptions([]);
    try {
      const res = await fetch("/api/geocode?q=" + encodeURIComponent(addr));
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Lookup failed");
      if (!j.places.length) throw new Error("No match - try adding the suburb and state");
      if (j.places.length === 1) {
        setPlace(j.places[0]);
        setAddr(j.places[0].label);
      } else setOptions(j.places);
    } catch (e) {
      setGeoMsg(e instanceof Error ? e.message : "Lookup failed");
    }
  }

  function useMyLocation() {
    if (!navigator.geolocation) return setGeoMsg("Your browser cannot share location");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { label: "My current location", lat: pos.coords.latitude, lon: pos.coords.longitude };
        setPlace(p);
        setAddr(p.label);
        setOptions([]);
        setGeoMsg("");
      },
      () => setGeoMsg("Location permission denied"),
    );
  }

  async function run(text?: string, bestEverywhere = false) {
    const list = (text !== undefined ? [text] : [input, ...extra]).map((x) => x.trim()).filter(Boolean);
    if (!list.length) return;
    setLoading(true);
    setErr("");
    // "best price anywhere": every store tier, every saving, in stock, distance ignored
    const tiers: Tier[] = ["T1", "T1S"];
    if (bestEverywhere || scope !== "retail") tiers.push("T2");
    if (bestEverywhere || scope === "all") tiers.push("T3");
    const prefs = {
      tiers,
      maxSavings: bestEverywhere || maxSavings,
      warrantyValueAud: warranty,
      conditions: conds,
      inStockOnly: bestEverywhere || inStock,
      deliverable,
      freeShipping,
      lookalike,
      ...(place ? { location: { lat: place.lat, lon: place.lon }, maxDriveMin: maxDrive, pickupOnly: bestEverywhere || deliverable || freeShipping ? false : pickupOnly } : {}),
    };
    const one = async (v: string): Promise<Slot> => {
      try {
        const res = await fetch("/api/compare", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...(/^https?:\/\//i.test(v) ? { url: v } : { q: v }), prefs }),
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? "Request failed");
        return { label: v, data: j };
      } catch (e) {
        return { label: v, data: null, error: e instanceof Error ? e.message : "Something went wrong" };
      }
    };
    // two at a time: stores throttle bursts
    const out: Slot[] = [];
    for (let i = 0; i < list.length; i += 2) out.push(...(await Promise.all(list.slice(i, i + 2).map(one))));
    setDatas(out);
    setActive(0);
    setView(out.filter((x) => x.data).length > 1 ? "compare" : "results");
    if (out.length === 1 && !out[0].data) setErr(out[0].error ?? "Something went wrong");
    setLoading(false);
  }

  const isMatch = (k: PriceMatch["kind"]) => k === "beat" || k === "match";
  const results = data?.results.filter((r) => !onlyMatch || isMatch(r.priceMatch.kind)) ?? [];
  const unchecked = data?.unchecked.filter((r) => !onlyMatch || isMatch(r.priceMatch.kind)) ?? [];
  const best = data?.best;
  const topQuote = best && data ? data.results.find((r) => r.retailerId === best.retailerId) : undefined;
  const saving = topQuote ? Math.max(0, topQuote.breakdown.stickerAud - topQuote.effectiveAud) : 0;

  return (
    <div className="min-h-screen">
      {/* top bar */}
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-accent-ink">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M4 14l5 5L20 6" />
              </svg>
            </span>
            <span className="text-lg font-bold tracking-tight">
              DealScout <span className="font-medium text-muted">AU</span>
            </span>
          </div>
          <div className="flex items-center gap-4">
            <p className="hidden text-sm text-muted sm:block">True-cost comparison for Australian shoppers</p>
            <Colours />
          </div>
        </div>
      </header>

      {/* search band */}
      <section className="border-b border-line bg-surface">
        <div className="mx-auto max-w-[1280px] px-4 py-7 sm:px-8">
          <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px]">Find the real cheapest price in Australia</h1>
          <p className="mt-1.5 max-w-2xl text-[15px] text-muted">
            Paste a product link or type a name. We rank by true cost: shipping, cashback, loyalty and price-match included.
          </p>
          <form
            className="mt-5 flex flex-wrap gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              run();
            }}
          >
            <label htmlFor="q" className="sr-only">
              Product link or name
            </label>
            <div className="flex h-[52px] min-w-0 flex-[1_1_320px] items-center gap-2.5 rounded-xl border border-line-strong bg-surface px-4 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/30">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-muted" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <input
                id="q"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="https://www.jbhifi.com.au/products/...   or   Lenovo Yoga 9i 14 2.8K OLED 32GB 1TB, Nike Air Max 90, Brother HL-L2350DW"
                className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted/70"
              />
            </div>
            <button
              disabled={loading}
              className="h-[52px] rounded-xl bg-accent px-7 text-base font-semibold text-accent-ink transition hover:brightness-110 disabled:opacity-60"
            >
              {loading ? "Searching..." : "Find deals"}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setScope("all");
                setMaxSavings(true);
                setInStock(true);
                setPickupOnly(false);
                run(undefined, true);
              }}
              title="Every store type, every saving, in stock only, distance ignored"
              className="h-[52px] rounded-xl border-2 border-accent px-5 text-base font-semibold text-accent transition hover:bg-accent-soft disabled:opacity-60"
            >
              Best price anywhere
            </button>
          </form>
          {extra.length > 0 && (
            <div className="mt-3 flex flex-col gap-2.5">
              {extra.map((v, i) => (
                <div key={i} className="flex gap-2.5">
                  <label className="sr-only" htmlFor={`q${i + 2}`}>
                    Product {i + 2}
                  </label>
                  <input
                    id={`q${i + 2}`}
                    value={v}
                    onChange={(e) => setExtra(extra.map((x, j) => (j === i ? e.target.value : x)))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        run();
                      }
                    }}
                    placeholder={`Product ${i + 2}: link or name`}
                    className="h-12 min-w-0 flex-1 rounded-xl border border-line-strong bg-surface px-4 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
                  />
                  <button
                    type="button"
                    onClick={() => setExtra(extra.filter((_, j) => j !== i))}
                    aria-label={`Remove product ${i + 2}`}
                    className="h-12 rounded-xl border border-line-strong px-4 text-sm font-semibold text-muted hover:text-ink"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
          {extra.length < 3 && (
            <button
              type="button"
              onClick={() => setExtra([...extra, ""])}
              className="mt-3 text-sm font-semibold text-accent underline underline-offset-2"
            >
              + Add another product to compare (up to 4)
            </button>
          )}
        </div>
      </section>

      <div className="mx-auto flex max-w-[1280px] flex-wrap items-start gap-7 px-4 pb-16 pt-7 sm:px-8">
        {/* filters */}
        <aside className="flex w-full flex-col gap-4 lg:w-[300px] lg:shrink-0">
          <div className={`${card} p-[18px]`}>
            <h2 className={eyebrow}>Where to look</h2>
            <div role="radiogroup" aria-label="Where to look" className="mt-3 flex flex-col gap-1 rounded-xl bg-sunken p-1">
              {SCOPES.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={scope === k}
                  onClick={() => setScope(k)}
                  className={`rounded-lg px-3 py-2 text-left text-sm transition ${scope === k ? "bg-surface font-semibold shadow-sm ring-1 ring-line" : "text-muted hover:text-ink"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-4 flex flex-col gap-3">
              <Check label="In stock only" checked={inStock} onChange={setInStock} />
              <Check label="Assume price-match claims" checked={maxSavings} onChange={setMaxSavings} />
              <Check label="Price-match stores only" checked={onlyMatch} onChange={setOnlyMatch} />
              <Check label="Find similar items (not the exact product)" checked={lookalike} onChange={setLookalike} />
              <Check label="Can be delivered" checked={deliverable} onChange={setDeliverable} />
              <Check label="Free shipping" checked={freeShipping} onChange={setFreeShipping} />
            </div>
          </div>

          <fieldset className={`${card} p-[18px]`}>
            <legend className="sr-only">Pick up in store</legend>
            <h2 className={eyebrow}>Pick up in store</h2>
            <div className="mt-3 flex gap-2">
              <input
                value={addr}
                onChange={(e) => {
                  setAddr(e.target.value);
                  if (place && e.target.value !== place.label) setPlace(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    locate();
                  }
                }}
                placeholder="Address or suburb"
                aria-label="Your address"
                className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 text-sm"
              />
              <button type="button" onClick={locate} className="h-10 rounded-lg border border-line-strong px-3 text-sm font-semibold hover:bg-sunken">
                Set
              </button>
            </div>
            <button type="button" onClick={useMyLocation} className="mt-2 text-sm font-medium text-accent underline underline-offset-2">
              Use my current location
            </button>
            {options.length > 0 && (
              <ul className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line text-sm">
                {options.map((o) => (
                  <li key={o.label}>
                    <button
                      type="button"
                      className="w-full px-3 py-2 text-left hover:bg-sunken"
                      onClick={() => {
                        setPlace(o);
                        setAddr(o.label);
                        setOptions([]);
                      }}
                    >
                      {o.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {geoMsg && (
              <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                {geoMsg}
              </p>
            )}
            <p className={`mt-2 text-xs ${place ? "text-accent" : "text-muted"}`}>
              {place ? `Using ${place.label}` : "Set an address to see stores you can collect from."}
            </p>

            <div className="mt-4 flex items-baseline justify-between text-sm">
              <label htmlFor="drive">Max drive time</label>
              <span className="num font-semibold">{maxDrive >= 90 ? "90+ min" : `${maxDrive} min`}</span>
            </div>
            <input
              id="drive"
              type="range"
              min={5}
              max={90}
              step={5}
              value={maxDrive}
              onChange={(e) => setMaxDrive(+e.target.value)}
              className="mt-2 w-full"
            />
            <div className="mt-1 flex justify-between text-xs text-muted">
              <span>5</span>
              <span>30</span>
              <span>60</span>
              <span>90</span>
            </div>
            <div className="mt-4">
              <Check label="Only stores I can collect from" checked={pickupOnly} disabled={!place} onChange={setPickupOnly} />
            </div>
          </fieldset>

          <div className={`${card} p-[18px]`}>
            <h2 className={eyebrow}>Condition and warranty</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {CONDS.map(([k, label]) => {
                const on = conds.includes(k);
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setConds(on ? conds.filter((c) => c !== k) : [...conds, k])}
                    className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${on ? "bg-ink text-bg" : "border border-line-strong text-muted hover:text-ink"}`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <label className="mt-4 flex items-center justify-between gap-3 text-sm">
              <span>Extended warranty is worth</span>
              <select
                value={warranty}
                onChange={(e) => setWarranty(+e.target.value)}
                className="num rounded-lg border border-line-strong bg-surface px-2 py-1.5 font-semibold"
              >
                <option value={0}>$0</option>
                <option value={150}>$150</option>
                <option value={250}>$250</option>
              </select>
            </label>
          </div>
        </aside>

        {/* results */}
        <main className="flex min-w-0 flex-[999_1_520px] flex-col gap-5">
          {err && (
            <p role="alert" className="rounded-xl border border-line bg-[var(--danger-bg)] p-4 text-sm font-medium text-[var(--danger-ink)]">
              {err}
            </p>
          )}

          {loading && (
            <div aria-busy="true" aria-label="Searching" className="flex flex-col gap-4">
              <div className="h-40 animate-pulse rounded-2xl bg-hero/90" />
              <div className="h-32 animate-pulse rounded-2xl bg-line" />
              <div className="h-32 animate-pulse rounded-2xl bg-line" />
            </div>
          )}

          {datas.length === 0 && !loading && !err && (
            <div className={`${card} p-8`}>
              <h2 className="text-lg font-bold">Start with a product</h2>
              <p className="mt-1 max-w-xl text-sm text-muted">
                Every result shows the price after shipping, cashback and loyalty, plus whether the store will price match or beat a competitor.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {EXAMPLES.map((x) => (
                  <button
                    key={x}
                    type="button"
                    onClick={() => {
                      setInput(x);
                      run(x);
                    }}
                    className="rounded-full border border-line-strong px-3.5 py-1.5 text-sm font-medium hover:bg-sunken"
                  >
                    {x}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && datas.filter((x) => x.data).length > 1 && (
            <div role="tablist" aria-label="Products" className="flex flex-wrap gap-2">
              <button
                role="tab"
                aria-selected={view === "compare"}
                onClick={() => setView("compare")}
                className={`rounded-full px-4 py-2 text-sm font-semibold transition ${view === "compare" ? "bg-ink text-bg" : "border border-line-strong text-muted hover:text-ink"}`}
              >
                Compare side by side
              </button>
              {datas.map((s, i) => (
                <button
                  key={i}
                  role="tab"
                  aria-selected={view === "results" && active === i}
                  onClick={() => {
                    setActive(i);
                    setView("results");
                  }}
                  className={`max-w-[260px] truncate rounded-full px-4 py-2 text-sm font-medium transition ${view === "results" && active === i ? "bg-ink text-bg" : "border border-line-strong text-muted hover:text-ink"}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {!loading && view === "compare" && datas.filter((x) => x.data).length > 1 && <CompareTable
              slots={datas}
              filling={filling}
              fillMsg={fillMsg}
              onFill={() => void fillSpecs(datas.flatMap((s, i) => (s.data ? [i] : [])))}
              getFilled={() => fillSpecs(datas.flatMap((s, i) => (s.data ? [i] : [])), true)}
            />}

          {!loading && datas[active] && !datas[active].data && view === "results" && (
            <p role="alert" className="rounded-xl border border-line bg-[var(--danger-bg)] p-4 text-sm font-medium text-[var(--danger-ink)]">
              {datas[active].label}: {datas[active].error}
            </p>
          )}

          {data && !loading && view === "results" && (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
                <span>
                  Matched on <b className="font-semibold text-ink">{data.query.text}</b>
                </span>
                {data.history && (
                  <span>
                    Lowest price seen <b className="num font-semibold text-ink">{aud(data.history.lowestSeenAud)}</b>
                  </span>
                )}
              </div>

              {data.location?.error && (
                <p role="alert" className="rounded-xl bg-[var(--unk-bg)] p-3 text-sm font-medium text-[var(--unk-ink)]">
                  Could not load store locations: {data.location.error}. Prices are still shown.
                </p>
              )}
              {data.location && !data.location.error && data.location.storesFound === 0 && (
                <p className="rounded-xl bg-[var(--unk-bg)] p-3 text-sm font-medium text-[var(--unk-ink)]">
                  No known stores within {data.location.maxDriveMin} min of your address. Try a longer drive time.
                </p>
              )}

              {best ? (
                <section className="flex flex-wrap items-stretch gap-x-10 gap-y-6 rounded-[18px] bg-hero p-7 text-hero-ink">
                  <div className="min-w-[220px] flex-1">
                    <div className="text-xs font-semibold uppercase tracking-[0.08em] text-hero-accent">Best deal possible</div>
                    <div className="num mt-2.5 text-5xl font-semibold leading-none">{aud(best.effectiveAud)}</div>
                    <div className="mt-2.5 text-base text-hero-muted">
                      true cost at <b className="text-hero-ink">{best.name}</b>
                      {topQuote ? <>, sticker {aud(topQuote.breakdown.stickerAud)}</> : null}
                    </div>
                    {saving > 0.5 && (
                      <div className="mt-4 inline-flex rounded-full bg-hero-accent/15 px-3 py-1.5 text-[13px] font-semibold text-hero-accent">
                        You save {aud(saving)} vs sticker
                      </div>
                    )}
                  </div>
                  <ol className="m-0 flex min-w-[260px] flex-[1_1_320px] list-none flex-col gap-3 p-0">
                    {best.steps.map((s, i) => (
                      <li key={i} className="flex items-start gap-3">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-hero-line text-[13px] font-semibold text-hero-accent">
                          {i + 1}
                        </span>
                        <span className="text-[15px] leading-snug text-hero-ink/90">{s}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : (
                <p className="rounded-xl bg-[var(--unk-bg)] p-4 text-sm font-medium text-[var(--unk-ink)]">{data.notes[0]}</p>
              )}

              {data.specs && <SpecSheet specs={data.specs} source={data.specSource} filling={filling} fillMsg={fillMsg} onFill={() => fillSpecs([active])} />}

              {results.length > 0 && (
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-lg font-bold tracking-tight">Ranked by true cost</h2>
                  <span className="text-[13px] text-muted">{results.length} store{results.length === 1 ? "" : "s"} checked live</span>
                </div>
              )}

              <div className="flex flex-col gap-3.5">
                {results.map((r) => (
                  <article
                    key={r.listing.url}
                    className={`${card} p-5 ${r.rank === 1 ? "border-accent ring-1 ring-accent/40" : ""} ${r.deEmphasised ? "opacity-75" : ""}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                      <div className="min-w-0 flex-[1_1_300px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-[26px] w-[26px] items-center justify-center rounded-lg bg-sunken text-[13px] font-bold">{r.rank}</span>
                          <h3 className="text-lg font-bold">{r.retailerName}</h3>
                          <span className="rounded-md bg-sunken px-2 py-0.5 text-xs font-semibold text-muted">{TIER_LABEL[r.tier]}</span>
                          <MatchBadge pm={r.priceMatch} />
                        </div>
                        <p className="mt-2 text-sm leading-snug text-muted" title={r.listing.title}>
                          {r.listing.title}
                        </p>
                      </div>
                      <div className="text-right">
                        <div className="num text-[28px] font-semibold leading-tight">{aud(r.effectiveAud)}</div>
                        <div className="mt-0.5 text-xs text-muted">true cost, sticker {aud(r.breakdown.stickerAud)}</div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-col gap-2 border-t border-line pt-3.5">
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            aria-hidden
                            className={`h-2 w-2 rounded-full ${r.listing.stock === "in_stock" || r.listing.stock === "low_stock" ? "bg-accent" : "bg-[var(--unk-ink)]"}`}
                          />
                          {r.listing.stock.replace("_", " ")}
                        </span>
                        <span>Match {r.match.confidence}%{r.deEmphasised ? " (lower confidence)" : ""}</span>
                        {r.listing.verified && (
                          <span className="font-medium text-accent">
                            ✓ Price verified on product page
                            {r.listing.searchPriceAud !== undefined ? ` (search showed ${aud(r.listing.searchPriceAud)})` : ""}
                          </span>
                        )}
                        {r.warnings.map((w) => (
                          <span key={w} className="font-medium text-[var(--unk-ink)]">
                            {w}
                          </span>
                        ))}
                      </div>
                      {r.pickup && <PickupLine s={r.pickup} />}
                    </div>

                    {r.breakdown.claim && (
                      <p className="mt-3.5 rounded-xl bg-accent-soft p-3 text-sm leading-relaxed text-accent-soft-ink">
                        <b>{r.retailerName}</b> will{" "}
                        {r.breakdown.claim.percent
                          ? `beat ${r.breakdown.claim.refRetailerName}'s ${aud(r.breakdown.claim.refPriceAud)} by ${r.breakdown.claim.percent}%`
                          : `match ${r.breakdown.claim.refRetailerName}'s ${aud(r.breakdown.claim.refPriceAud)}`}{" "}
                        for <b className="num">{aud(r.breakdown.claim.resultAud)}</b>
                        <span className="ml-2 text-[11px] font-bold uppercase tracking-wider opacity-70">Estimate, must be claimed</span>
                      </p>
                    )}

                    <details className="mt-3.5 text-sm">
                      <summary className="cursor-pointer font-semibold text-accent">Why this ranked here</summary>
                      <table className="mt-3 w-full max-w-sm text-sm">
                        <tbody>
                          {[
                            ["Sticker price", r.breakdown.stickerAud],
                            ["Shipping (est.)", r.breakdown.shippingAud],
                            ["Import GST", r.breakdown.importGstAud],
                            ["Cashback", -r.breakdown.cashbackAud],
                            ["Loyalty points", -r.breakdown.loyaltyAud],
                            ["Discounted gift card", -r.breakdown.giftCardAud],
                            ["Warranty value", -r.breakdown.perkAud],
                            ["Pickup value", -r.breakdown.pickupAud],
                          ]
                            .filter(([, v]) => v !== 0)
                            .map(([k, v]) => (
                              <tr key={k as string}>
                                <td className="py-1 text-muted">{k}</td>
                                <td className="num py-1 text-right">{aud(v as number)}</td>
                              </tr>
                            ))}
                          <tr className="border-t border-line font-semibold">
                            <td className="py-1.5">Without a claim</td>
                            <td className="num py-1.5 text-right">{aud(r.baseEffectiveAud)}</td>
                          </tr>
                          {r.effectiveAud < r.baseEffectiveAud && (
                            <tr className="font-semibold text-accent">
                              <td className="py-1">With price {r.breakdown.claim?.percent ? "beat" : "match"} claim</td>
                              <td className="num py-1 text-right">{aud(r.effectiveAud)}</td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                      <p className="mt-3 text-xs text-muted">
                        Price match: {r.priceMatch.summary}
                        {r.priceMatch.conditions ? ` - ${r.priceMatch.conditions}` : ""}
                        {r.priceMatch.verified ? "" : " (unverified, confirm with the store)"}
                      </p>
                      {r.notes.map((n) => (
                        <p key={n} className="mt-1 text-xs text-muted">
                          {n}
                        </p>
                      ))}
                      {r.claimScript && (
                        <div className="mt-3">
                          <pre className="whitespace-pre-wrap rounded-lg bg-sunken p-3 text-xs leading-relaxed">{r.claimScript}</pre>
                          <button
                            type="button"
                            className="mt-1.5 text-xs font-semibold text-accent underline underline-offset-2"
                            onClick={() => navigator.clipboard?.writeText(r.claimScript!)}
                          >
                            Copy claim wording
                          </button>
                        </div>
                      )}
                    </details>

                    <div className="mt-4 flex justify-end">
                      <a
                        href={r.listing.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-[10px] bg-ink px-[18px] py-2.5 text-sm font-semibold text-bg transition hover:opacity-90"
                      >
                        View at {r.retailerName}
                      </a>
                    </div>
                  </article>
                ))}
              </div>

              {unchecked.length > 0 && (
                <details className={`${card} p-5`} open={!data.results.length}>
                  <summary className="cursor-pointer text-base font-bold">Not auto-checked ({unchecked.length})</summary>
                  <p className="mt-1 text-[13px] text-muted">
                    These stores block automated price reads or have no adapter yet. Their price-match status is still shown, so you know who you can use as leverage.
                  </p>
                  <ul className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
                    {unchecked.map((u) => (
                      <li key={u.retailerId} className="rounded-xl border border-line p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <a href={u.searchUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold hover:underline">
                            {u.name}
                          </a>
                          <MatchBadge pm={u.priceMatch} />
                        </div>
                        <p className="mt-1.5 text-xs text-muted">
                          {TIER_LABEL[u.tier]} - {u.reason}
                        </p>
                        {u.pickup && (
                          <div className="mt-1.5">
                            <PickupLine s={u.pickup} />
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {data.similar.length > 0 && (
                <details className={`${card} p-5`}>
                  <summary className="cursor-pointer text-base font-bold">Similar but different ({data.similar.length})</summary>
                  <p className="mt-1 text-[13px] text-muted">Not the same product, so never ranked against yours.</p>
                  <ul className="mt-3 space-y-2 text-sm">
                    {data.similar.slice(0, 40).map((s) => (
                      <li key={s.url} className="rounded-xl border border-line p-3">
                        <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">
                          {s.name}: {s.title}
                        </a>
                        <span className="num ml-2 text-muted">{aud(s.priceAud)}</span>
                        <div className="mt-1 text-xs font-medium text-[var(--unk-ink)]">
                          {s.diff.map((d) => `${d.attr}: wanted ${d.want}, got ${d.got}`).join("; ")}
                        </div>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <section className={`${card} p-5`}>
                <h2 className="text-base font-bold">Local and deal hunt</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {data.local.map((l) => (
                    <a
                      key={l.label}
                      href={l.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium hover:bg-sunken"
                    >
                      {l.label}
                    </a>
                  ))}
                </div>
                <p className="mt-2.5 text-xs text-muted">Facebook Marketplace cannot be read by a server; use these links.</p>
              </section>

              <div className="space-y-1">
                {data.notes.map((n) => (
                  <p key={n} className="text-xs text-muted">
                    {n}
                  </p>
                ))}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
