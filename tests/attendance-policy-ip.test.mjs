import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { tsImport } from "tsx/esm/api";

async function loadApiModule(distRelPath, srcRelPath) {
  const distUrl = new URL(distRelPath, import.meta.url);
  if (existsSync(distUrl)) {
    return import(distUrl.href);
  }
  return tsImport(srcRelPath, import.meta.url);
}

async function runTests() {
  console.log("================================================================================");
  console.log("  BAHAU Policy, IP/CIDR, Trusted Proxy & Geolocation Unit Verification Suite");
  console.log("================================================================================");

  const policyMod = await loadApiModule(
    "../apps/api/dist/services/attendance-policy.service.js",
    "../apps/api/src/services/attendance-policy.service.ts"
  );

  const {
    parseIp,
    normalizeIp,
    parseCidr,
    isIpInCidr,
    isIpAllowedByCidrs,
    validateAndNormalizeCidrs,
    parseTrustProxyPolicy,
    resolveExpressTrustProxySetting,
    extractTrustedClientIp,
    inspectTrustedClientIp,
    calculateHaversineDistanceMeters,
    evaluatePunchAgainstSites,
    computeCanonicalPunchPayloadHash,
  } = policyMod;

  const SITE_A = {
    siteId: "11111111-1111-4111-8111-111111111111",
    siteCode: "TEST_SITE_A",
    siteName: "Cơ sở thử nghiệm A",
    policyVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    version: 1,
    latitude: 16.0,
    longitude: 108.0,
    radiusMeters: 150,
    allowedCidrs: ["203.0.113.0/24", "2001:db8:100::/48"],
    maxAccuracyMeters: 50,
    maxLocationAgeSeconds: 30,
    maxClockSkewSeconds: 60,
  };

  const SITE_B = {
    siteId: "22222222-2222-4222-8222-222222222222",
    siteCode: "TEST_SITE_B",
    siteName: "Cơ sở thử nghiệm B",
    policyVersionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    version: 1,
    latitude: 16.05,
    longitude: 108.25,
    radiusMeters: 150,
    allowedCidrs: ["198.51.100.0/24", "2001:db8:200::/48"],
    maxAccuracyMeters: 50,
    maxLocationAgeSeconds: 30,
    maxClockSkewSeconds: 60,
  };

  const SERVER_NOW = new Date("2026-12-03T01:00:00.000Z");

  // --------------------------------------------------------------------------
  // TC-POL-01: IPv4, IPv6, IPv4-mapped IPv6 normalization & CIDR boundaries
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-01: IPv4, IPv6, IPv4-mapped IPv6 parsing & CIDR boundaries...");

  assert.strictEqual(normalizeIp("203.0.113.10"), "203.0.113.10");
  assert.strictEqual(normalizeIp("::ffff:203.0.113.10"), "203.0.113.10", "IPv4-mapped dotted IPv6 must normalize to IPv4");
  assert.strictEqual(normalizeIp("::ffff:cb00:710a"), "203.0.113.10", "IPv4-mapped hex IPv6 must normalize to IPv4");
  assert.strictEqual(normalizeIp("0:0:0:0:0:ffff:203.0.113.10"), "203.0.113.10");
  assert.strictEqual(normalizeIp("2001:0db8:0100:0000:0000:0000:0000:0001"), "2001:db8:100::1");
  assert.strictEqual(normalizeIp("0:0:0:0:0:0:0:1"), "::1");

  // Strict malformed IP rejections (no octal/leading zero, no port, no zone id, no triple colon)
  const badIps = [
    "",
    "010.0.0.1",
    "203.0.113.256",
    "203.0.113.10:443",
    "203.0.113",
    "fe80::1%eth0",
    "[::1]",
    "2001:::1",
    "2001:db8::1::2",
    "not-an-ip",
  ];
  for (const bad of badIps) {
    assert.strictEqual(parseIp(bad), null, `Malformed IP must be rejected: '${bad}'`);
  }

  // CIDR matching boundaries (no string prefix tricks)
  assert.strictEqual(isIpInCidr("203.0.113.0", "203.0.113.0/24"), true);
  assert.strictEqual(isIpInCidr("203.0.113.255", "203.0.113.0/24"), true);
  assert.strictEqual(isIpInCidr("203.0.114.0", "203.0.113.0/24"), false);
  assert.strictEqual(isIpInCidr("203.0.113.100", "203.0.113.10/32"), false, "Must NOT use string prefix matching");
  assert.strictEqual(isIpInCidr("::ffff:203.0.113.42", "203.0.113.0/24"), true, "Mapped IPv6 matches IPv4 CIDR");
  assert.strictEqual(isIpInCidr("203.0.113.42", "::ffff:203.0.113.0/120"), true, "IPv4 matches mapped IPv6 CIDR");
  assert.strictEqual(isIpInCidr("2001:db8:100::abcd", "2001:db8:100::/48"), true);
  assert.strictEqual(isIpInCidr("2001:db8:101::1", "2001:db8:100::/48"), false);
  assert.strictEqual(isIpInCidr("203.0.113.1", "2001:db8:100::/48"), false);

  const cidrVal = validateAndNormalizeCidrs(["203.0.113.99/24", "::ffff:203.0.113.1/120", "2001:0db8:0100::5/48"]);
  assert.strictEqual(cidrVal.valid, true);
  assert.deepStrictEqual(cidrVal.normalized, ["203.0.113.0/24", "2001:db8:100::/48"]);
  assert.strictEqual(validateAndNormalizeCidrs(["203.0.113.0/33"]).valid, false);
  assert.strictEqual(validateAndNormalizeCidrs(["2001:db8::/129"]).valid, false);
  assert.strictEqual(validateAndNormalizeCidrs([]).valid, false);
  console.log("   ✓ IPv4/IPv6/IPv4-mapped normalization, malformed IP rejection & CIDR boundary checks passed");

  // --------------------------------------------------------------------------
  // TC-POL-02: TRUST_PROXY fail-closed & spoofed / duplicate X-Forwarded-For
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-02: TRUST_PROXY fail-closed & X-Forwarded-For spoofing defenses...");

  // Wildcard TRUST_PROXY must be rejected fail-closed
  for (const badProxy of ["true", "TRUE", "*", "all", "0.0.0.0/99", "99"]) {
    assert.strictEqual(parseTrustProxyPolicy(badProxy).mode, "invalid", `Must reject TRUST_PROXY='${badProxy}'`);
    assert.strictEqual(resolveExpressTrustProxySetting(badProxy), false, `Must fail-closed to false for '${badProxy}'`);
  }
  assert.strictEqual(resolveExpressTrustProxySetting("false"), false);
  assert.strictEqual(resolveExpressTrustProxySetting("loopback"), "loopback");
  assert.deepStrictEqual(resolveExpressTrustProxySetting("loopback, 10.0.0.10/32"), ["loopback", "10.0.0.10/32"]);

  // Direct untrusted origin sends spoofed campus IP in XFF -> MUST ignore XFF and return socket IP
  const directSpoof = extractTrustedClientIp(
    {
      remoteAddress: "198.51.100.77",
      headers: { "x-forwarded-for": "203.0.113.10" },
    },
    "loopback,10.0.0.10/32"
  );
  assert.strictEqual(directSpoof.ok, true);
  assert.strictEqual(directSpoof.ip, "198.51.100.77", "Untrusted direct peer XFF MUST be ignored");
  assert.strictEqual(directSpoof.source, "socket");

  // Trusted ingress + Next.js loopback hop with attacker-prepended spoofed IP on the left:
  // Chain: attacker sends XFF "203.0.113.99" -> ingress (10.0.0.10) appends real 4G IP "198.51.100.77"
  // -> Next.js rewrite on 127.0.0.1 forwards "203.0.113.99, 198.51.100.77, 10.0.0.10"
  const multiHopSpoof = extractTrustedClientIp(
    {
      remoteAddress: "::ffff:127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.99, 198.51.100.77, 10.0.0.10" },
    },
    "loopback,10.0.0.10/32"
  );
  assert.strictEqual(multiHopSpoof.ok, true);
  assert.strictEqual(
    multiHopSpoof.ip,
    "198.51.100.77",
    "Right-to-left trusted-hop walk must pick real client IP and ignore attacker-prepended leftmost IP"
  );

  // Legitimate campus client behind Ingress -> Next.js loopback rewrite
  const legitNextRewrite = extractTrustedClientIp(
    {
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.55, 10.0.0.10" },
    },
    "loopback,10.0.0.10/32"
  );
  assert.strictEqual(legitNextRewrite.ok, true);
  assert.strictEqual(legitNextRewrite.ip, "203.0.113.55");
  assert.strictEqual(legitNextRewrite.source, "x-forwarded-for");

  // Duplicate X-Forwarded-For headers via rawHeaders -> MUST reject
  const dupXffRaw = extractTrustedClientIp(
    {
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.55, 198.51.100.77" },
      rawHeaders: ["X-Forwarded-For", "203.0.113.55", "x-forwarded-for", "198.51.100.77"],
    },
    "loopback"
  );
  assert.strictEqual(dupXffRaw.ok, false);
  assert.strictEqual(dupXffRaw.errorCode, "NETWORK_NOT_ALLOWED");
  assert.strictEqual(dupXffRaw.reason, "DUPLICATE_XFF_HEADER");

  // Malformed XFF (empty token / invalid IP) -> MUST reject
  const emptyTokXff = extractTrustedClientIp(
    {
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.55, " },
    },
    "loopback"
  );
  assert.strictEqual(emptyTokXff.ok, false);
  assert.strictEqual(emptyTokXff.reason, "MALFORMED_XFF_HEADER");

  const badIpXff = extractTrustedClientIp(
    {
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "spoofed.invalid.host" },
    },
    "loopback"
  );
  assert.strictEqual(badIpXff.ok, false);
  assert.strictEqual(badIpXff.reason, "INVALID_XFF_IP");

  // Invalid TRUST_PROXY env -> 503 ATTENDANCE_POLICY_UNAVAILABLE
  const invalidTrustEnv = extractTrustedClientIp(
    { remoteAddress: "127.0.0.1", headers: {} },
    "true"
  );
  assert.strictEqual(invalidTrustEnv.ok, false);
  assert.strictEqual(invalidTrustEnv.errorCode, "ATTENDANCE_POLICY_UNAVAILABLE");

  console.log("   ✓ TRUST_PROXY fail-closed, direct-origin spoof defense, multi-hop walk & duplicate XFF rejection passed");

  // --------------------------------------------------------------------------
  // TC-POL-03: Haversine boundary & independent accuracy evaluation
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-03: Haversine boundary (distance <= radius independent of accuracy)...");

  assert.strictEqual(calculateHaversineDistanceMeters(16.0, 108.0, 16.0, 108.0), 0);

  // Find exact latitude delta for ~149m and ~152m north of 16.0 (1 deg lat ~ 111,195 m)
  const delta149m = 149 / 111_195;
  const delta152m = 152 / 111_195;
  const dist149 = calculateHaversineDistanceMeters(16.0, 108.0, 16.0 + delta149m, 108.0);
  const dist152 = calculateHaversineDistanceMeters(16.0, 108.0, 16.0 + delta152m, 108.0);
  assert.ok(dist149 > 148 && dist149 <= 150, `Expected ~149m, got ${dist149}`);
  assert.ok(dist152 > 150 && dist152 < 154, `Expected ~152m, got ${dist152}`);

  // Inside boundary with exact max accuracy (50m) -> ALLOWED
  const atBoundaryOk = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: 16.0 + delta149m,
      longitude: 108.0,
      accuracyMeters: 50,
      sampledAt: new Date(SERVER_NOW.getTime() - 5000),
    },
    sites: [SITE_A, SITE_B],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(atBoundaryOk.allowed, true);
  assert.strictEqual(atBoundaryOk.siteCode, "TEST_SITE_A");

  // Outside boundary (152m > 150m) even with 40m accuracy -> MUST REJECT (accuracy NEVER expands radius!)
  const outsideDespiteAccuracy = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: 16.0 + delta152m,
      longitude: 108.0,
      accuracyMeters: 40,
      sampledAt: new Date(SERVER_NOW.getTime() - 5000),
    },
    sites: [SITE_A, SITE_B],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(outsideDespiteAccuracy.allowed, false);
  assert.strictEqual(outsideDespiteAccuracy.httpStatus, 403);
  assert.strictEqual(outsideDespiteAccuracy.errorCode, "LOCATION_OUTSIDE_SITE");

  // Inside center (0m) but weak accuracy (50.1m > 50m) -> MUST REJECT 422 LOCATION_TOO_INACCURATE
  const weakAccuracy = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: 16.0,
      longitude: 108.0,
      accuracyMeters: 50.1,
      sampledAt: new Date(SERVER_NOW.getTime() - 5000),
    },
    sites: [SITE_A, SITE_B],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(weakAccuracy.allowed, false);
  assert.strictEqual(weakAccuracy.httpStatus, 422);
  assert.strictEqual(weakAccuracy.errorCode, "LOCATION_TOO_INACCURATE");

  // NaN / Infinity / out-of-range coordinates -> MUST REJECT 422
  const nanCoord = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: { latitude: Number.NaN, longitude: 108.0, accuracyMeters: 10, sampledAt: SERVER_NOW },
    sites: [SITE_A],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(nanCoord.allowed, false);
  assert.strictEqual(nanCoord.httpStatus, 422);

  const infAccuracy = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: { latitude: 16.0, longitude: 108.0, accuracyMeters: Number.POSITIVE_INFINITY, sampledAt: SERVER_NOW },
    sites: [SITE_A],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(infAccuracy.allowed, false);
  assert.strictEqual(infAccuracy.httpStatus, 422);
  console.log("   ✓ Haversine boundary, independent accuracy check & NaN/Infinity rejections verified");

  // --------------------------------------------------------------------------
  // TC-POL-04: sampledAt staleness & future clock-skew boundaries
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-04: sampledAt staleness (>30s) & future clock-skew (>60s)...");

  const staleRes = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: 16.0,
      longitude: 108.0,
      accuracyMeters: 15,
      sampledAt: new Date(SERVER_NOW.getTime() - 31_000),
    },
    sites: [SITE_A],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(staleRes.allowed, false);
  assert.strictEqual(staleRes.httpStatus, 422);
  assert.strictEqual(staleRes.errorCode, "LOCATION_STALE");

  const exactAgeOk = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: 16.0,
      longitude: 108.0,
      accuracyMeters: 15,
      sampledAt: new Date(SERVER_NOW.getTime() - 30_000),
    },
    sites: [SITE_A],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(exactAgeOk.allowed, true);

  const futureSkewRes = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: 16.0,
      longitude: 108.0,
      accuracyMeters: 15,
      sampledAt: new Date(SERVER_NOW.getTime() + 61_000),
    },
    sites: [SITE_A],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(futureSkewRes.allowed, false);
  assert.strictEqual(futureSkewRes.httpStatus, 422);
  assert.strictEqual(futureSkewRes.errorCode, "LOCATION_TIME_INVALID");

  const exactSkewOk = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: 16.0,
      longitude: 108.0,
      accuracyMeters: 15,
      sampledAt: new Date(SERVER_NOW.getTime() + 60_000),
    },
    sites: [SITE_A],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(exactSkewOk.allowed, true);
  console.log("   ✓ Staleness and future clock-skew boundaries verified");

  // --------------------------------------------------------------------------
  // TC-POL-05: Same-site IP+GPS, Cross-site IP-A + GPS-B, 4G, Missing Policy
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-05: Same-site, cross-site IP-A+GPS-B, 4G/external IP & missing policy...");

  // Cross-site: IP belongs to Site A, GPS belongs to Site B -> MUST REJECT 403 LOCATION_OUTSIDE_SITE
  const crossSite = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10", // Site A IP
    location: {
      latitude: SITE_B.latitude, // Site B GPS
      longitude: SITE_B.longitude,
      accuracyMeters: 12,
      sampledAt: SERVER_NOW,
    },
    sites: [SITE_A, SITE_B],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(crossSite.allowed, false);
  assert.strictEqual(crossSite.httpStatus, 403);
  assert.strictEqual(crossSite.errorCode, "LOCATION_OUTSIDE_SITE");

  // 4G / external IP + valid Site A GPS -> MUST REJECT 403 NETWORK_NOT_ALLOWED
  const cellular4g = evaluatePunchAgainstSites({
    clientIp: "192.0.2.88",
    location: {
      latitude: SITE_A.latitude,
      longitude: SITE_A.longitude,
      accuracyMeters: 12,
      sampledAt: SERVER_NOW,
    },
    sites: [SITE_A, SITE_B],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(cellular4g.allowed, false);
  assert.strictEqual(cellular4g.httpStatus, 403);
  assert.strictEqual(cellular4g.errorCode, "NETWORK_NOT_ALLOWED");

  // Valid Site B via IPv6 CIDR -> ALLOWED
  const siteBIpv6 = evaluatePunchAgainstSites({
    clientIp: "2001:db8:200::42",
    location: {
      latitude: SITE_B.latitude,
      longitude: SITE_B.longitude,
      accuracyMeters: 18,
      sampledAt: SERVER_NOW,
    },
    sites: [SITE_A, SITE_B],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(siteBIpv6.allowed, true);
  assert.strictEqual(siteBIpv6.siteCode, "TEST_SITE_B");

  // No active sites configured -> 503 ATTENDANCE_POLICY_UNAVAILABLE
  const noSites = evaluatePunchAgainstSites({
    clientIp: "203.0.113.10",
    location: {
      latitude: SITE_A.latitude,
      longitude: SITE_A.longitude,
      accuracyMeters: 15,
      sampledAt: SERVER_NOW,
    },
    sites: [],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(noSites.allowed, false);
  assert.strictEqual(noSites.httpStatus, 503);
  assert.strictEqual(noSites.errorCode, "ATTENDANCE_POLICY_UNAVAILABLE");
  console.log("   ✓ Same-site, cross-site IP-A+GPS-B, 4G rejection, IPv6 Site B & missing policy verified");

  // --------------------------------------------------------------------------
  // TC-POL-06: Canonical payload hash (excludes idempotencyKey)
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-06: Canonical payload hashing (excludes idempotencyKey)...");

  const h1 = computeCanonicalPunchPayloadHash({
    action: "IN",
    location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 20, sampledAt: "2026-12-03T01:00:00.000Z" },
  });
  const h2 = computeCanonicalPunchPayloadHash({
    action: "IN",
    location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 20, sampledAt: "2026-12-03T08:00:00+07:00" },
  });
  const hDiffAction = computeCanonicalPunchPayloadHash({
    action: "OUT",
    location: { latitude: 16.0, longitude: 108.0, accuracyMeters: 20, sampledAt: "2026-12-03T01:00:00.000Z" },
  });
  const hDiffCoord = computeCanonicalPunchPayloadHash({
    action: "IN",
    location: { latitude: 16.0001, longitude: 108.0, accuracyMeters: 20, sampledAt: "2026-12-03T01:00:00.000Z" },
  });

  assert.strictEqual(h1, h2, "Equivalent ISO timezone offsets must produce identical canonical hash");
  assert.notStrictEqual(h1, hDiffAction, "Different action must produce different hash");
  assert.notStrictEqual(h1, hDiffCoord, "Different coordinates must produce different hash");
  console.log("   ✓ Canonical SHA-256 payload hashing verified");

  // --------------------------------------------------------------------------
  // TC-POL-07: Known Limitation Demo — Spoofed GPS + Valid Campus IP (AC #13)
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-07: [KNOWN LIMITATION AC #13] Spoofed GPS + valid campus IP passes check...");

  const spoofedGpsWithValidIp = evaluatePunchAgainstSites({
    clientIp: "203.0.113.25", // Valid campus IP (e.g., via VPN or proxy on campus network)
    location: {
      // Client-fabricated coordinates matching Site A center & fresh timestamp
      latitude: SITE_A.latitude,
      longitude: SITE_A.longitude,
      accuracyMeters: 10,
      sampledAt: SERVER_NOW.toISOString(),
    },
    sites: [SITE_A],
    serverNow: SERVER_NOW,
  });
  assert.strictEqual(
    spoofedGpsWithValidIp.allowed,
    true,
    "Demonstrated known limitation: server cannot cryptographically prove browser GPS authenticity when client also has valid campus IP"
  );
  console.log(
    "   ⚠ Verified AC #13 known limitation: spoofed client GPS + valid campus IP passes server validation (documented in verification report & runbook)"
  );

  // --------------------------------------------------------------------------
  // TC-POL-08: Admin Current Network IP Inspection (GET /attendance/sites/current-ip helper)
  // --------------------------------------------------------------------------
  console.log("\n-> TC-POL-08: inspectTrustedClientIp (IPv4/IPv6, subnet suggestion, private warning, fail-closed)...");

  const pubV4 = inspectTrustedClientIp(
    { remoteAddress: "127.0.0.1", headers: { "x-forwarded-for": "203.162.10.25" } },
    "loopback"
  );
  assert.strictEqual(pubV4.ip, "203.162.10.25");
  assert.strictEqual(pubV4.family, "ipv4");
  assert.strictEqual(pubV4.cidr, "203.162.10.25/32");
  assert.strictEqual(pubV4.suggestedSubnetCidr, "203.162.10.0/24");
  assert.strictEqual(pubV4.source, "x-forwarded-for");
  assert.strictEqual(pubV4.isPrivateOrLoopback, false);

  const pubV6 = inspectTrustedClientIp(
    { remoteAddress: "::1", headers: { "x-forwarded-for": "2001:db8:100:1::42" } },
    "loopback"
  );
  assert.strictEqual(pubV6.ip, "2001:db8:100:1::42");
  assert.strictEqual(pubV6.family, "ipv6");
  assert.strictEqual(pubV6.cidr, "2001:db8:100:1::42/128");
  assert.strictEqual(pubV6.suggestedSubnetCidr, "2001:db8:100:1::/64");
  assert.strictEqual(pubV6.isPrivateOrLoopback, false);

  const localLoopback = inspectTrustedClientIp(
    { remoteAddress: "::ffff:127.0.0.1", headers: {} },
    "loopback"
  );
  assert.strictEqual(localLoopback.ip, "127.0.0.1");
  assert.strictEqual(localLoopback.cidr, "127.0.0.1/32");
  assert.strictEqual(localLoopback.isPrivateOrLoopback, true);

  assert.throws(
    () => inspectTrustedClientIp({ remoteAddress: "127.0.0.1", headers: {} }, "true"),
    (err) => err?.statusCode === 503 && err?.code === "ATTENDANCE_POLICY_UNAVAILABLE"
  );
  console.log("   ✓ inspectTrustedClientIp IPv4/IPv6, subnet hint, private detection & fail-closed verified");

  console.log("\n================================================================================");
  console.log("  ALL 8 POLICY, IP/CIDR, PROXY & GEOLOCATION UNIT TESTS PASSED!");
  console.log("================================================================================");
}

runTests().catch((err) => {
  console.error("❌ Policy/IP unit test suite failed:", err);
  process.exit(1);
});
