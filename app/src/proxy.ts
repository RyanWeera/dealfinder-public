// The API has no sign-in, so it answers only to the names this app is opened by: a page that points its own
// name at this machine (DNS rebinding) gets 403. Other names go in ALLOWED_HOSTS, comma separated.
export const config = { matcher: "/api/:path*" };

export function proxy(req: Request): Response | undefined {
  const host = (req.headers.get("host") ?? "").toLowerCase().replace(/:\d+$/, "");
  const allowed = ["localhost", "127.0.0.1", ...(process.env.ALLOWED_HOSTS ?? "").toLowerCase().split(",").map((h) => h.trim())];
  // browsers say when another site makes the request; an image tag could otherwise use up the rate limit
  const site = req.headers.get("sec-fetch-site");
  if (!host || !allowed.includes(host) || (site && site !== "same-origin" && site !== "none"))
    return Response.json({ error: "Forbidden" }, { status: 403 });
}
