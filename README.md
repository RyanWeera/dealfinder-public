# DealScout AU

A web app that compares what a product costs at Australian shops. It ranks each shop by true cost:
price, shipping, cashback, loyalty points and price-match rules.

This is a cleaned public copy of a private project.

## What it does

- Paste a product link or type a name.
- It searches shops that it can read and matches the same model (RAM, storage, screen and so on).
- It shows a claim script for shops that beat or match a price.
- It shows nearby stores for pickup, with OpenStreetMap data and OSRM drive times.
- It fills a spec sheet from product pages and compares up to four products.

## What was taken out

This copy has only the plain HTTP reader. Other shops show a search link. Deployment files, helper scripts and
internal notes are not part of this copy.

## Stack

Next.js, React, TypeScript, Tailwind CSS, cheerio, undici.

## Build and run

Node 22 or newer.

```
cd app
npm ci
npm test
npm run build
npm start          # http://127.0.0.1:3000
```

eBay API keys are optional. See `.env.example`. Example: `EBAY_CLIENT_ID=your-client-id` in `app/.env.local`.

## Limits

- The app has no sign-in. Keep it on your own computer.
- `domutils`, a dependency of `cheerio`, has open denial-of-service advisories. Each page read is capped at 5 MB.
- The shop list in `app/src/data/retailers.json` was made by a script, from entries typed by hand and from
  checks of shop sites. That script is not part of this copy. No price-match rule in the list is verified.
- An address or location that you enter goes from the server to public map services: Nominatim (address
  search), Overpass (shops near that point) and OSRM (drive times). Follow their usage rules.
- Without eBay API keys, the app reads eBay result pages. It also reads Amazon and other shop pages. Their
  terms may forbid this.
- The page loads fonts from Google Fonts.
