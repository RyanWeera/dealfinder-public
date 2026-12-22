import net from "node:net";
import type { Store } from "./types";

// default 250ms per-address connect attempt is too tight on some networks (ETIMEDOUT)
net.setDefaultAutoSelectFamilyAttemptTimeout(4000);

const UA = "DealScoutAU/0.1";

export interface Place {
  label: string;
  lat: number;
  lon: number;
}

/** Nominatim (OpenStreetMap) address lookup, Australia only. Max 1 req/s per their policy. */
export async function geocode(q: string): Promise<Place[]> {
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=au&limit=5&q=${encodeURIComponent(q)}`;
  const res = await fetch(u, { headers: { "user-agent": UA, "accept-language": "en-AU" }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Address lookup failed (HTTP ${res.status})`);
  const j: any[] = await res.json();
  const seen = new Set<string>();
  return j
    .map((p) => ({ label: String(p.display_name), lat: parseFloat(p.lat), lon: parseFloat(p.lon) }))
    .filter((p) => !seen.has(p.label) && seen.add(p.label)); // Nominatim often returns the same place as several OSM objects
}

// OSM name prefix -> registry retailer id
const OSM_NAMES: Array<[string, RegExp]> = [
  ["jbhifi", /^jb hi-?fi/i],
  ["harveynorman", /^harvey norman/i],
  ["domayne", /^domayne/i],
  ["goodguys", /^the good guys/i],
  ["officeworks", /^officeworks/i],
  ["binglee", /^bing lee/i],
  ["bigw", /^big w\b/i],
  ["kmart", /^kmart/i],
  ["target", /^target\b/i],
  ["scorptec", /^scorptec/i],
  ["umart", /^umart/i],
  ["computeralliance", /^computer alliance/i],
  ["mwave", /^mwave/i],
  ["pccg", /^pc case gear/i],
  ["jw", /^jw computers/i],
  ["centrecom", /^centre ?com/i],
  ["wireless1", /^wireless 1/i],
  ["ple", /^ple\b/i],
];
const OSM_REGEX = "^(JB Hi-?Fi|Harvey Norman|Domayne|The Good Guys|Officeworks|Bing Lee|Big W|Kmart|Target|Scorptec|Umart|Computer Alliance|Mwave|PC Case Gear|JW Computers|Centre ?Com|Wireless 1|PLE)";

const km = (a: [number, number], b: [number, number]) => {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.openstreetmap.fr/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const cache = new Map<string, { exp: number; v: Store[] }>();

/** Stores of known retailers around a point, with drive time (OSRM, or straight-line estimate on failure). */
export async function findStores(lat: number, lon: number, maxMinutes: number): Promise<Store[]> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${Math.ceil(maxMinutes / 15)}`;
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.v;

  const radiusM = Math.min(Math.max(maxMinutes, 10), 90) * 1000; // ~1 km per drive minute upper bound
  const q = `[out:json][timeout:20];nwr["shop"]["name"~"${OSM_REGEX}",i](around:${radiusM},${lat},${lon});out center tags 300;`;
  let els: any[] | undefined;
  let lastErr: unknown;
  for (const ep of [...OVERPASS, ...OVERPASS]) { // two passes: public mirrors are flaky
    try {
      const res = await fetch(ep, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA },
        body: "data=" + encodeURIComponent(q),
        signal: AbortSignal.timeout(22000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      els = (await res.json()).elements;
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!els) throw new Error(`Store locations unavailable (${lastErr instanceof Error ? lastErr.message : "error"})`);

  const raw: Store[] = [];
  for (const e of els) {
    const t = e.tags ?? {};
    const name: string = t.name ?? "";
    const id = OSM_NAMES.find(([, re]) => re.test(name))?.[0];
    const sLat = e.lat ?? e.center?.lat, sLon = e.lon ?? e.center?.lon;
    if (!id || sLat === undefined || sLon === undefined) continue;
    const addr = [[t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" "), t["addr:suburb"] ?? t["addr:city"], t["addr:postcode"]]
      .filter(Boolean).join(", ");
    const distanceKm = km([lat, lon], [sLat, sLon]);
    raw.push({
      retailerId: id,
      name: t.branch && !name.includes(t.branch) ? `${name} ${t.branch}` : name,
      address: addr || undefined,
      lat: sLat,
      lon: sLon,
      distanceKm: Math.round(distanceKm * 10) / 10,
      driveMin: Math.round((distanceKm * 1.35 / 45) * 60), // fallback: road factor 1.35 @ 45 km/h
      estimated: true,
    });
  }
  raw.sort((a, b) => a.distanceKm - b.distanceKm);
  const near = raw.slice(0, 40);

  // real driving time/distance, one OSRM table call
  if (near.length) {
    try {
      const coords = [[lon, lat], ...near.map((s) => [s.lon, s.lat])].map((c) => c.join(",")).join(";");
      const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=duration,distance`, {
        headers: { "user-agent": UA },
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        const j = await r.json();
        const dur: Array<number | null> = j.durations?.[0] ?? [];
        const dist: Array<number | null> = j.distances?.[0] ?? [];
        near.forEach((s, i) => {
          const d = dur[i + 1];
          if (d != null) {
            s.driveMin = Math.max(1, Math.round(d / 60));
            s.estimated = false;
            if (dist[i + 1] != null) s.distanceKm = Math.round((dist[i + 1]! / 1000) * 10) / 10;
          }
        });
      }
    } catch {
      /* keep estimates */
    }
  }
  near.sort((a, b) => a.driveMin - b.driveMin);
  cache.set(key, { exp: Date.now() + 60 * 60_000, v: near });
  return near;
}
