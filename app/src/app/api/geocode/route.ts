import { geocode } from "@/lib/geo";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim();
  if (!q || q.length < 3) return Response.json({ error: "Enter an address or suburb" }, { status: 400 });
  try {
    return Response.json({ places: await geocode(q) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "failed" }, { status: 502 });
  }
}
