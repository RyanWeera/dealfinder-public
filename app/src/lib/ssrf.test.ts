import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPublicUrl, isPrivateAddress } from "./adapters";
import { capBody } from "./adapters";

// Every assertion here is a rejection, so the suite needs no network and no public DNS.

test("private, loopback, link-local and reserved IPv4 are refused", () => {
  for (const ip of [
    "127.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "10.1.2.3",
    "172.16.0.1",
    "172.17.0.1", // docker bridge: the gap the old prefix list left open
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254", // cloud metadata
    "100.64.0.1", // CGNAT
    "224.0.0.1",
    "198.18.0.1",
    "198.19.255.255",
    "192.0.0.1",
    "255.255.255.255",
  ])
    assert.equal(isPrivateAddress(ip), true, ip);
});

test("public IPv4 is allowed, including addresses next to private ranges", () => {
  for (const ip of ["1.1.1.1", "8.8.8.8", "172.15.0.1", "172.32.0.1", "192.167.1.1", "100.63.0.1", "169.253.0.1", "198.17.0.1", "198.20.0.1", "192.0.1.1"])
    assert.equal(isPrivateAddress(ip), false, ip);
});

test("IPv6 loopback and unique-local are refused, in every spelling", () => {
  for (const ip of ["::1", "[::1]", "::", "fc00::1", "fd12:3456::1", "fe80::1", "fec0::1", "feff::1", "::ffff:127.0.0.1", "[::ffff:169.254.169.254]",
    "::ffff:c0a8:101", "[::ffff:7f00:1]", "0:0:0:0:0:ffff:c0a8:0101", "::ffff:0:c0a8:101", "::7f00:1", "64:ff9b::c0a8:101", "2002:c0a8:101::1"])
    assert.equal(isPrivateAddress(ip), true, ip);
  assert.equal(isPrivateAddress("2606:4700:4700::1111"), false);
  assert.equal(isPrivateAddress("::ffff:8.8.8.8"), false);
  assert.equal(isPrivateAddress("::ffff:808:808"), false);
});

test("a zone index does not hide a link-local address", () => {
  assert.equal(isPrivateAddress("fe80::1%eth0"), true);
});

test("only http and https are fetched", async () => {
  for (const url of ["file:///etc/passwd", "ftp://example.com/x", "gopher://example.com/", "data:text/html,x"])
    await assert.rejects(assertPublicUrl(url), /Only http\(s\) URLs/, url);
});

test("a private destination is refused however the host is written", async () => {
  for (const url of [
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://[::ffff:192.168.1.1]/", // URL rewrites it to ::ffff:c0a8:101
    "http://169.254.169.254/latest/meta-data/",
    "http://172.17.0.1/",
    "http://0.0.0.0:8080/",
    "http://localhost/",
    "http://2130706433/", // 127.0.0.1 in decimal; resolved, not pattern-matched
  ])
    await assert.rejects(assertPublicUrl(url), url);
});

test("a body over the byte limit is refused and its source is cancelled", async () => {
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull: (c) => c.enqueue(new Uint8Array(400)),
    cancel: () => void (cancelled = true),
  });
  await assert.rejects(capBody(new Response(endless), 1000).text(), /Page too large/);
  assert.equal(cancelled, true);
  assert.equal(await capBody(new Response("ok"), 1000).text(), "ok");
});
