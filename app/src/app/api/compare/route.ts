import { compare } from "@/lib/compare";
import { rateLimited } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: Request) {
  // a web page on another site can post plain text here, but not JSON
  if (!req.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "Send JSON" }, { status: 415 });
  try {
    const body = await req.json();
    const busy = rateLimited("compare");
    if (busy) return busy;
    const out = await compare({ q: body.q, url: body.url, prefs: body.prefs });
    return Response.json(out);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "failed" }, { status: 400 });
  }
}
