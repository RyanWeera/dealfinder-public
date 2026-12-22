/**
 * Spec-sheet extraction from a product page's own text (spec table rows first, then description, then title).
 * Nothing is invented: a field the page does not state comes back with value undefined.
 */
export interface SpecItem {
  group: string;
  label: string;
  value?: string;
}

interface Input {
  title: string;
  description?: string;
  specText?: string;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const first = (text: string, re: RegExp, pick: (m: RegExpMatchArray) => string): string | undefined => {
  const m = text.match(re);
  return m ? clean(pick(m)) : undefined;
};

export function extractSpecs({ title, description = "", specText = "" }: Input): SpecItem[] {
  // spec-table rows as "Label: value"
  const rows: Array<[string, string]> = specText
    .split("\n")
    .map((l): [string, string] => {
      const i = l.indexOf(": ");
      return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 2).trim()] : [l.trim(), ""];
    })
    .filter(([k, v]) => k.length < 80 && v);
  const bare = (k: string) => k.replace(/\s*\([^)]*\)/g, "").trim(); // "RAM (GB)" -> "RAM"
  const UNITS: Array<[RegExp, string]> = [
    [/\(gb\)/i, " GB"], [/\(ghz\)/i, " GHz"], [/\(kg\)/i, " kg"], [/\(mm\)/i, " mm"], [/\((inches|in)\)/i, '"'],
    [/\(w\)/i, " W"], [/\bwhr?\b/i, " Wh"], [/\(hz\)/i, " Hz"], [/\(nits\)/i, " nits"], [/\(mah\)/i, " mAh"],
  ];
  const withUnit = (label: string, v: string) => (/^[\d.,]+$/.test(v) ? v + (UNITS.find(([re]) => re.test(label))?.[1] ?? "") : v);
  const kv = (re: RegExp): string | undefined => {
    const hit = rows.find(([k, v]) => re.test(bare(k)) && v && !/^(yes|no|n\/a|-)$/i.test(v.trim()));
    return hit ? withUnit(hit[0], clean(hit[1])) : undefined;
  };
  const yes = (re: RegExp) => rows.some(([k, v]) => re.test(bare(k)) && /^yes/i.test(v));
  const num = (v?: string) => v?.match(/\d+(?:\.\d+)?/)?.[0];
  // free text: description first, then spec table, then title
  const T = `${description}\n${specText}\n${title}`;

  // ---- processor ----
  const cpuKv = kv(/^(processor|cpu)( model| name| type)?$/i);
  const cpuNum = kv(/^(processor|cpu) model number$/i);
  const cpu =
    (cpuKv ? clean(`${cpuKv}${cpuNum && !cpuKv.includes(cpuNum) ? " " + cpuNum : ""}`) : undefined) ??
    first(T, /(intel core ultra [3579] ?(?:processor )?\d{3}[a-z]{0,2}|intel core i[3579][- ]\d{4,5}[a-z]{0,2}|amd ryzen (?:ai )?[3579] \w+(?: \d+)?|apple m\d(?: pro| max| ultra)?|snapdragon x\w* ?\w*)/i, (m) => m[1]);
  const pe = T.match(/(\d{1,2})\s?P[- ]?(?:cores?)?\s?(?:\+|and|,)\s?(\d{1,2})\s?E/i);
  const coreTotal =
    num(kv(/^(number of )?(cpu |processor )?cores?( count)?$/i)) ??
    first(T, /(\d{1,2})[- ]cores?\b(?! gpu)/i, (m) => m[1]);
  const cores = coreTotal ? (pe ? `${coreTotal} (${pe[1]}P + ${pe[2]}E)` : coreTotal) : pe ? `${+pe[1] + +pe[2]} (${pe[1]}P + ${pe[2]}E)` : undefined;
  const threads = kv(/threads/i) ?? first(T, /(\d{1,3})\s?threads/i, (m) => m[1]);
  const clock =
    kv(/(max|boost|turbo).*(clock|freq|speed)|clock speed/i)?.replace(/^([\d.]+)$/, "$1 GHz") ?? first(T, /(?:max(?:imum)?\.?\s?turbo(?: boost)?(?: frequency)?|turbo boost(?: frequency)?|boost clock|max(?:imum)? (?:clock|frequency))[^\n\d]{0,20}(\d(?:\.\d{1,2})?)\s?GHz/i, (m) => `${m[1]} GHz`) ??
    first(T, /up to (\d(?:\.\d{1,2})?)\s?GHz/i, (m) => `up to ${m[1]} GHz`);
  const npu = first(T, /(\d{2,3})\s?(?:NPU\s?)?TOPS/i, (m) => `${m[1]} TOPS`);
  const cache = kv(/cache/i) ?? first(T, /(\d{1,3})\s?MB\s?(?:Intel\W{0,3}\s?)?(?:Smart\s?)?(?:L\d\s?)?cache/i, (m) => `${m[1]} MB`);

  // ---- graphics ----
  const gpu =
    kv(/^(graphics|gpu|graphics card|video card|graphics processor)( model| type)?$/i) ??
    first(T, /(nvidia geforce rtx \d{4}[a-z ]*?(?: ti super| ti| super)?|geforce rtx \d{4}(?: ti super| ti| super)?|rtx \d{4}(?: ti super| ti| super)?|radeon rx \d{3,4}(?: xtx| xt| gre)?|amd radeon \d+m?|intel arc [a-z0-9 ]+|intel iris xe|integrated (?:intel )?graphics|intel graphics)/i, (m) => m[1]);
  const vram = first(T, /(\d{1,2})\s?GB\s?(?:of\s)?(?:GDDR\d\w*|VRAM|video memory)/i, (m) => `${m[1]} GB`);

  // ---- memory ----
  const ramSize =
    kv(/^(system |installed |total )?(memory|ram)( size| capacity| installed)?$/i) ??
    first(T, /(\d{1,3})\s?GB\s?(?:of\s)?(?:unified |system )?(?:RAM|memory|LPDDR\d\w*|DDR\d\w*)/i, (m) => `${m[1]} GB`);
  const ramType = first(`${kv(/memory|ram/i) ?? ""} ${T}`, /\b(LPDDR5X|LPDDR5|LPDDR4X|DDR5|DDR4|DDR3)\b/i, (m) => m[1].toUpperCase());
  const ramSpeed =
    kv(/(memory|ram).*(speed|frequency|clock)|^(speed|frequency)$/i) ??
    first(T, /(?:LPDDR\d\w*|DDR\d\w*)[^\n]{0,30}?(\d{4,5})\s?(MT\/s|MHz)/i, (m) => `${m[1]} ${m[2].replace(/mhz/i, "MHz")}`) ??
    first(T, /(\d{4,5})\s?(MT\/s|MHz)[^\n]{0,20}?(?:LPDDR|DDR)/i, (m) => `${m[1]} ${m[2].replace(/mhz/i, "MHz")}`);

  // ---- storage ----
  const storage =
    kv(/^(total |ssd |internal |hard drive )?(storage|ssd|hard drive)( capacity| size)?$/i) ??
    first(T, /(\d(?:\.\d)?\s?(?:TB|GB))\s?(?:PCIe\s?(?:Gen\s?)?\d(?:\.0)?\s?)?(?:NVMe\s?)?(?:M\.2\s?)?(?:SSD|HDD|eMMC|storage)/i, (m) => m[1]);
  const storageType = first(T, /(PCIe\s?(?:Gen\s?)?\d(?:\.0)?(?:\s?x\d)?\s?NVMe|NVMe\s?PCIe\s?(?:Gen\s?)?\d|PCIe\s?(?:Gen\s?)?\d(?:\.0)?|NVMe|SATA|eMMC)/i, (m) => m[1]);

  // ---- display ----
  const size = kv(/^(display|screen) size$/i) ?? first(T, /(\d{2}(?:\.\d)?)\s?(?:"|”|-?inch|in\b)/i, (m) => `${m[1]}"`);
  const resRaw = (kv(/^(screen |display )?resolution$/i) ?? first(T, /(\d{3,4})\s?[x×]\s?(\d{3,4})/i, (m) => `${m[1]} x ${m[2]}`))?.replace(/^(\d{3,4})\s+(\d{3,4})$/, "$1 x $2");
  const resName = kv(/^screen resolution$/i);
  const res = resRaw && resName && resName !== resRaw ? `${resRaw} (${resName})` : resRaw ?? resName;
  const aspect =
    kv(/aspect ratio/i) ??
    (() => {
      const m = resRaw?.match(/(\d{3,4})\s?x\s?(\d{3,4})/);
      if (!m) return undefined;
      const r = +m[1] / +m[2];
      const known: Array<[number, string]> = [[16 / 9, "16:9"], [16 / 10, "16:10"], [3 / 2, "3:2"], [4 / 3, "4:3"], [21 / 9, "21:9"], [32 / 9, "32:9"]];
      return known.find(([v]) => Math.abs(v - r) < 0.02)?.[1];
    })();
  const panel = kv(/^(panel|display|screen) type$/i) ?? first(T, /\b(OLED|QLED|Mini[- ]?LED|IPS|Nano IPS|VA|TN|AMOLED|Retina)\b/i, (m) => m[1].toUpperCase());
  const refresh = kv(/refresh/i) ?? first(T, /(\d{2,3})\s?Hz/i, (m) => `${m[1]} Hz`);
  const brightness = kv(/brightness/i) ?? first(T, /(\d{3,4})\s?(?:nits?|cd\/m)/i, (m) => `${m[1]} nits`);
  const gamut = first(T, /(\d{2,3})%\s?(DCI-?P3|sRGB|Adobe ?RGB|NTSC)/i, (m) => `${m[1]}% ${m[2].toUpperCase()}`);
  const touch = yes(/touch ?screen/i) || (/touch(?:screen| display)?/i.test(T) && !/non-?touch/i.test(T)) ? "Yes" : undefined;

  // ---- power & battery ----
  const batteryRaw = kv(/battery.*(capacity|wh)|^battery$/i);
  const whIn = batteryRaw?.match(/(\d{2,3}(?:\.\d)?)\s?Wh/i)?.[1];
  const batteryWh = (whIn ? `${whIn} Wh` : batteryRaw) ?? first(T, /(\d{2,3}(?:\.\d)?)\s?Wh/i, (m) => `${m[1]} Wh`);
  // every battery-life / playback row, with its test condition: "17 hr (MobileMark 30@250nits)"
  const lifeRows = rows
    .filter(([k]) => /battery life|battery runtime|playback|talk time/i.test(bare(k)))
    .map(([k, v]) => {
      const i = v.lastIndexOf(": ");
      return i > 0 ? `${v.slice(i + 2)} (${v.slice(0, i).replace(/®|™/g, "")})` : /battery life/i.test(k) ? v : `${v} (${bare(k)})`;
    });
  const batteryLife =
    (lifeRows.length ? lifeRows.slice(0, 3).join("; ") : undefined) ??
    first(T, /(?:up to|approx\.?|around)?\s?(\d{1,2}(?:\.\d)?)\s?(?:\+\s?)?(?:hours?|hrs?)\b[^\n]{0,25}(?:battery|playback|video|usage|use)/i, (m) => `up to ${m[1]} hours`) ??
    first(T, /battery[^\n]{0,40}?(?:up to|approx\.?)\s?(\d{1,2}(?:\.\d)?)\s?(?:hours?|hrs?)/i, (m) => `up to ${m[1]} hours`);
  const tdp = first(T, /(?:TDP|TGP|TBP|total graphics power|total board power|power consumption|max(?:imum)? power)[^\n\d]{0,25}(\d{2,4})\s?W/i, (m) => `${m[1]} W`) ??
    first(T, /(\d{2,4})\s?W\s?(?:TDP|TGP|TBP)/i, (m) => `${m[1]} W`);
  const psuReq = first(T, /(?:recommended|minimum|required)[^\n]{0,25}?(\d{3,4})\s?W\s?(?:power supply|psu)?/i, (m) => `${m[1]} W`);
  const charger =
    kv(/adapter|charger|power supply|charging/i) ??
    first(T, /(\d{2,3})\s?W\s?(?:USB[- ]?C\s?)?(?:AC\s?)?(?:power adapter|adapter|charger|charging)/i, (m) => `${m[1]} W`);

  // ---- connectivity ----
  const wifi = kv(/^wi-?fi( version| standard)?$/i) ?? first(T, /(wi-?fi\s?(?:7|6e|6|5)|802\.11\s?(?:be|ax|ac))/i, (m) => m[1].replace(/wifi/i, "Wi-Fi"));
  const btRow = kv(/^bluetooth( version)?$/i)?.match(/(\d\.\d)/)?.[1];
  const bt = btRow ? `Bluetooth ${btRow}` : first(T, /bluetooth\s?(?:v|version)?\s?(\d\.\d)/i, (m) => `Bluetooth ${m[1]}`);
  const portSet = new Set<string>();
  for (const m of T.matchAll(/(\d)\s?x\s?(thunderbolt\s?\d?(?:\.0)?|usb[- ]?c(?:\s?\d\.\d)?|usb[- ]?a(?:\s?\d\.\d)?|usb\s?\d\.\d|hdmi\s?\d?(?:\.\d)?|displayport\s?\d?(?:\.\d)?|ethernet|rj-?45|3\.5\s?mm|sd(?: card)?(?: reader)?|microsd)/gi)) {
    portSet.add(`${m[1]} x ${clean(m[2])}`);
  }
  const rowPorts = rows
    .filter(([k, v]) => /\bports?\b/i.test(k) && /^\d+$/.test(v))
    .map(([k, v]) => `${v} x ${bare(k).replace(/\s*ports?\b/i, "").trim()}`);
  if (rows.some(([k, v]) => /headphone|3\.5\s?mm|audio/i.test(k) && /^yes/i.test(v))) rowPorts.push("3.5 mm audio");
  const ports = rowPorts.length ? rowPorts.join(", ") : portSet.size ? [...portSet].slice(0, 8).join(", ") : undefined;
  const webcam = kv(/^web ?cam( resolution)?$/i) ?? first(T, /((?:\d{3,4}p|fhd|hd|ir|1080p|720p)\s?(?:ir\s?)?web ?cam|web ?cam)/i, (m) => m[1]);

  // ---- physical + software ----
  const weight = kv(/weight/i) ?? first(T, /(\d(?:\.\d{1,2})?)\s?kg\b/i, (m) => `${m[1]} kg`);
  const dim = (re: RegExp) => num(rows.find(([k]) => re.test(k))?.[1]);
  const [dh, dw, dd] = [dim(/height/i), dim(/width/i), dim(/depth/i)];
  const dims = (dh && dw && dd ? `${dw} x ${dh} x ${dd} mm (W x H x D)` : undefined) ?? kv(/dimensions/i) ?? first(T, /(\d{2,4}(?:\.\d)?)\s?[x×]\s?(\d{2,4}(?:\.\d)?)\s?[x×]\s?(\d{1,3}(?:\.\d)?)\s?mm/i, (m) => `${m[1]} x ${m[2]} x ${m[3]} mm`);
  const os = kv(/^operating system$/i) ?? first(T, /(windows\s?1[01]\s?(?:home|pro)?|macos[\w ]*|chrome\s?os|android\s?\d+|ios\s?\d+)/i, (m) => m[1]);
  const colour = kv(/^colou?r$/i) ?? first(title, /-\s*([A-Za-z ]+)$/, (m) => m[1]);
  const warranty =
    kv(/warranty/i) ?? first(T, /(\d+)[- ]?(year|yr|month)s?\s?(?:limited |manufacturer'?s? |onsite )?warranty/i, (m) => `${m[1]} ${m[2].toLowerCase().replace("yr", "year")}${+m[1] > 1 ? "s" : ""}`);

  const g = (group: string, items: Array<[string, string | undefined]>): SpecItem[] =>
    items.map(([label, value]) => ({ group, label, value }));
  return [
    ...g("Processor", [["CPU", cpu], ["CPU cores", cores], ["Threads", threads], ["Max clock", clock], ["CPU cache", cache], ["NPU (AI)", npu]]),
    ...g("Graphics", [["GPU", gpu], ["Video memory", vram]]),
    ...g("Memory & storage", [["RAM", ramSize], ["RAM type", ramType], ["RAM speed", ramSpeed], ["Storage", storage], ["Storage type", storageType]]),
    ...g("Display", [["Size", size], ["Resolution", res], ["Aspect ratio", aspect], ["Panel", panel], ["Refresh rate", refresh], ["Brightness", brightness], ["Colour gamut", gamut], ["Touch", touch]]),
    ...g("Power & battery", [["Battery capacity", batteryWh], ["Battery life (claimed)", batteryLife], ["Power draw (TDP/TGP)", tdp], ["PSU needed", psuReq], ["Charger / PSU", charger]]),
    ...g("Connectivity", [["Wi-Fi", wifi], ["Bluetooth", bt], ["Ports", ports], ["Webcam", webcam]]),
    ...g("Physical & software", [["Weight", weight], ["Dimensions", dims], ["Operating system", os], ["Colour", colour], ["Warranty", warranty]]),
  ];
}
