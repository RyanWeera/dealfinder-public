// Routes that start outside requests share this. In memory and global: one local user, no sign-in.
const hits = new Map<string, number[]>();

/** A 429 response when `route` was called `max` times in the last minute, else null. */
export function rateLimited(route: string, max = 30): Response | null {
  const now = Date.now();
  const recent = (hits.get(route) ?? []).filter((t) => now - t < 60_000);
  hits.set(route, recent);
  if (recent.length >= max) return Response.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  recent.push(now);
  return null;
}
