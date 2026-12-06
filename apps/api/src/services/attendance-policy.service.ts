import { createHash } from "node:crypto";
import type { Request } from "express";
import { prisma, Prisma } from "@bahau/database";
import type {
  AuthUser,
  AttendanceCurrentNetworkDto,
  AttendancePolicyVersionDto,
  AttendanceSiteDto,
  AttendanceSitesResponseDto,
  CreateAttendanceSiteInput,
  UpdateAttendanceSitePolicyInput,
} from "@bahau/contracts";
import { AppError } from "../middlewares/error.middleware.js";

// =============================================================================
// CONSTANTS & DEFAULTS (Pilot starting thresholds — configurable per policy version)
// =============================================================================

export const EARTH_RADIUS_METERS = 6_371_000;

export const DEFAULT_MAX_ACCURACY_METERS = 50;
export const DEFAULT_MAX_LOCATION_AGE_SECONDS = 30;
export const DEFAULT_MAX_CLOCK_SKEW_SECONDS = 60;
export const DEFAULT_EVIDENCE_RETENTION_DAYS = 90;

export type PolicyDbClient = Prisma.TransactionClient | typeof prisma;

const EXPRESS_TRUST_PROXY_KEYWORDS: Record<string, string[]> = {
  loopback: ["127.0.0.0/8", "::1/128"],
  linklocal: ["169.254.0.0/16", "fe80::/10"],
  uniquelocal: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
};

// =============================================================================
// TYPES
// =============================================================================

export type ParsedIp =
  | { family: 4; value: number; normalized: string }
  | { family: 6; value: bigint; normalized: string };

export type ParsedCidr =
  | { family: 4; network: number; prefix: number; canonical: string }
  | { family: 6; network: bigint; prefix: number; canonical: string };

export type TrustProxyPolicy =
  | { mode: "none" }
  | { mode: "cidrs"; cidrs: ParsedCidr[]; expressValue: string | string[] }
  | { mode: "hops"; hops: number; expressValue: number }
  | { mode: "invalid"; reason: string };

export interface RequestIpInput {
  remoteAddress?: string | null;
  headers: Record<string, string | string[] | undefined>;
  rawHeaders?: string[];
}

export type TrustedClientIpResult =
  | { ok: true; ip: string; parsed: ParsedIp; source: "socket" | "x-forwarded-for" }
  | {
      ok: false;
      errorCode: "NETWORK_NOT_ALLOWED" | "ATTENDANCE_POLICY_UNAVAILABLE";
      reason:
        | "TRUST_PROXY_INVALID"
        | "MISSING_REMOTE_ADDRESS"
        | "DUPLICATE_XFF_HEADER"
        | "MALFORMED_XFF_HEADER"
        | "INVALID_XFF_IP";
      message: string;
    };

export interface PunchLocationInput {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  sampledAt: string | Date;
}

export interface PolicyEvaluationSite {
  siteId: string;
  siteCode: string;
  siteName: string;
  policyVersionId: string;
  version: number;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  allowedCidrs: string[];
  maxAccuracyMeters: number;
  maxLocationAgeSeconds: number;
  maxClockSkewSeconds: number;
}

export type PolicyEvaluationResult =
  | {
      allowed: true;
      siteId: string;
      siteCode: string;
      siteName: string;
      policyVersionId: string;
      policyVersion: number;
      normalizedClientIp: string;
      matchedCidr: string;
      distanceMeters: number;
      sampledAt: Date;
    }
  | {
      allowed: false;
      httpStatus: 403 | 422 | 503;
      errorCode:
        | "ATTENDANCE_POLICY_UNAVAILABLE"
        | "NETWORK_NOT_ALLOWED"
        | "LOCATION_OUTSIDE_SITE"
        | "LOCATION_TOO_INACCURATE"
        | "LOCATION_STALE"
        | "LOCATION_TIME_INVALID"
        | "VALIDATION_FAILED";
      message: string;
      normalizedClientIp: string | null;
      nearestSiteId?: string;
      nearestDistanceMeters?: number;
    };

// =============================================================================
// STRICT IPv4 / IPv6 / IPv4-MAPPED-IPv6 PARSING & CIDR MATCHING
// =============================================================================

const STRICT_OCTET_REGEX = /^(0|[1-9]\d{0,2})$/;
const STRICT_HEX_GROUP_REGEX = /^[0-9a-fA-F]{1,4}$/;
const STRICT_PREFIX_REGEX = /^(0|[1-9]\d{0,2})$/;

export function parseIpv4ToUint32(input: string): number | null {
  if (typeof input !== "string" || input.length === 0 || input.length > 15) {
    return null;
  }
  const parts = input.split(".");
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    if (!STRICT_OCTET_REGEX.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

export function uint32ToIpv4(num: number): string {
  const u = num >>> 0;
  return `${(u >>> 24) & 255}.${(u >>> 16) & 255}.${(u >>> 8) & 255}.${u & 255}`;
}

export function parseIpv6ToBigInt(input: string): bigint | null {
  if (typeof input !== "string" || input.length < 2 || input.length > 45) {
    return null;
  }
  // Reject whitespace, brackets, zone identifiers (%), ports, triple colons
  if (/[\s%\[\]]/.test(input) || input.includes(":::")) {
    return null;
  }

  const doubleColonParts = input.split("::");
  if (doubleColonParts.length > 2) {
    return null;
  }

  const hasCompression = doubleColonParts.length === 2;

  const expandSide = (side: string, allowEmbeddedIpv4: boolean): number[] | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const groups: number[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok === "") return null;

      if (tok.includes(".")) {
        // Embedded IPv4 is only legal in the last token of the address
        if (!allowEmbeddedIpv4 || i !== tokens.length - 1) return null;
        const v4 = parseIpv4ToUint32(tok);
        if (v4 === null) return null;
        groups.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!STRICT_HEX_GROUP_REGEX.test(tok)) return null;
        groups.push(Number.parseInt(tok, 16));
      }
    }
    return groups;
  };

  const left = expandSide(doubleColonParts[0]!, !hasCompression);
  if (left === null) return null;

  let groups: number[];
  if (hasCompression) {
    const right = expandSide(doubleColonParts[1]!, true);
    if (right === null) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  let result = 0n;
  for (const g of groups) {
    result = (result << 16n) | BigInt(g);
  }
  return result;
}

export function bigIntToCanonicalIpv6(num: bigint): string {
  const groups: number[] = new Array<number>(8);
  let remaining = num;
  for (let i = 7; i >= 0; i--) {
    groups[i] = Number(remaining & 0xffffn);
    remaining >>= 16n;
  }

  // RFC 5952: compress the longest run of >= 2 consecutive zero groups (leftmost on tie)
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  const hex = groups.map((g) => g.toString(16));
  if (bestLen < 2) {
    return hex.join(":");
  }

  const before = hex.slice(0, bestStart).join(":");
  const after = hex.slice(bestStart + bestLen).join(":");
  return `${before}::${after}`;
}

export function extractIpv4Mapped(ipv6: bigint): number | null {
  if ((ipv6 >> 32n) === 0xffffn) {
    return Number(ipv6 & 0xffffffffn);
  }
  return null;
}

/**
 * Parse and strictly normalize an IPv4, IPv6, or IPv4-mapped IPv6 address.
 * IPv4-mapped IPv6 addresses (::ffff:a.b.c.d and ::ffff:xxxx:yyyy) normalize to IPv4.
 */
export function parseIp(raw: string | null | undefined): ParsedIp | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  const v4 = parseIpv4ToUint32(trimmed);
  if (v4 !== null) {
    return { family: 4, value: v4, normalized: uint32ToIpv4(v4) };
  }

  const v6 = parseIpv6ToBigInt(trimmed);
  if (v6 !== null) {
    const mappedV4 = extractIpv4Mapped(v6);
    if (mappedV4 !== null) {
      return { family: 4, value: mappedV4, normalized: uint32ToIpv4(mappedV4) };
    }
    return { family: 6, value: v6, normalized: bigIntToCanonicalIpv6(v6) };
  }

  return null;
}

export function normalizeIp(raw: string | null | undefined): string | null {
  return parseIp(raw)?.normalized ?? null;
}

function maskIpv4(value: number, prefix: number): number {
  if (prefix === 0) return 0;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) >>> 0;
}

function maskIpv6(value: bigint, prefix: number): bigint {
  if (prefix === 0) return 0n;
  const shift = BigInt(128 - prefix);
  return (value >> shift) << shift;
}

/**
 * Parse a strict IPv4, IPv6, or IPv4-mapped IPv6 CIDR (or bare IP treated as /32 or /128).
 */
export function parseCidr(raw: string | null | undefined): ParsedCidr | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  const parts = trimmed.split("/");
  if (parts.length > 2) return null;

  const addrPart = parts[0]!;
  const prefixPart = parts.length === 2 ? parts[1]! : null;

  let prefix: number | null = null;
  if (prefixPart !== null) {
    if (!STRICT_PREFIX_REGEX.test(prefixPart)) return null;
    prefix = Number(prefixPart);
  }

  const rawV4 = parseIpv4ToUint32(addrPart);
  if (rawV4 !== null) {
    const p = prefix === null ? 32 : prefix;
    if (p < 0 || p > 32) return null;
    const network = maskIpv4(rawV4, p);
    return {
      family: 4,
      network,
      prefix: p,
      canonical: `${uint32ToIpv4(network)}/${p}`,
    };
  }

  const rawV6 = parseIpv6ToBigInt(addrPart);
  if (rawV6 !== null) {
    const p = prefix === null ? 128 : prefix;
    if (p < 0 || p > 128) return null;

    // Canonicalize IPv4-mapped IPv6 CIDRs (::ffff:a.b.c.d/96..128) to IPv4 CIDR
    const mappedV4 = extractIpv4Mapped(rawV6);
    if (mappedV4 !== null && p >= 96) {
      const v4Prefix = p - 96;
      const network = maskIpv4(mappedV4, v4Prefix);
      return {
        family: 4,
        network,
        prefix: v4Prefix,
        canonical: `${uint32ToIpv4(network)}/${v4Prefix}`,
      };
    }

    const network = maskIpv6(rawV6, p);
    return {
      family: 6,
      network,
      prefix: p,
      canonical: `${bigIntToCanonicalIpv6(network)}/${p}`,
    };
  }

  return null;
}

export function isIpInCidr(
  ipInput: string | ParsedIp,
  cidrInput: string | ParsedCidr
): boolean {
  const ip = typeof ipInput === "string" ? parseIp(ipInput) : ipInput;
  const cidr = typeof cidrInput === "string" ? parseCidr(cidrInput) : cidrInput;
  if (!ip || !cidr) return false;
  if (ip.family !== cidr.family) return false;

  if (ip.family === 4 && cidr.family === 4) {
    return maskIpv4(ip.value, cidr.prefix) === cidr.network;
  }
  if (ip.family === 6 && cidr.family === 6) {
    return maskIpv6(ip.value, cidr.prefix) === cidr.network;
  }
  return false;
}

export function isIpAllowedByCidrs(
  ipInput: string | ParsedIp,
  cidrs: string[]
): { allowed: boolean; normalizedIp: string | null; matchedCidr: string | null } {
  const parsed = typeof ipInput === "string" ? parseIp(ipInput) : ipInput;
  if (!parsed || !Array.isArray(cidrs) || cidrs.length === 0) {
    return { allowed: false, normalizedIp: parsed?.normalized ?? null, matchedCidr: null };
  }

  for (const rawCidr of cidrs) {
    const parsedCidr = parseCidr(rawCidr);
    if (!parsedCidr) continue;
    if (isIpInCidr(parsed, parsedCidr)) {
      return {
        allowed: true,
        normalizedIp: parsed.normalized,
        matchedCidr: parsedCidr.canonical,
      };
    }
  }

  return { allowed: false, normalizedIp: parsed.normalized, matchedCidr: null };
}

export function validateAndNormalizeCidrs(
  cidrs: string[]
): { valid: true; normalized: string[] } | { valid: false; invalidEntries: string[] } {
  if (!Array.isArray(cidrs) || cidrs.length === 0) {
    return { valid: false, invalidEntries: ["(empty)"] };
  }

  const invalidEntries: string[] = [];
  const deduped: string[] = [];
  const seen = new Set<string>();

  for (const entry of cidrs) {
    const parsed = parseCidr(entry);
    if (!parsed) {
      invalidEntries.push(String(entry));
      continue;
    }
    if (!seen.has(parsed.canonical)) {
      seen.add(parsed.canonical);
      deduped.push(parsed.canonical);
    }
  }

  if (invalidEntries.length > 0 || deduped.length === 0) {
    return { valid: false, invalidEntries };
  }

  return { valid: true, normalized: deduped };
}

// =============================================================================
// TRUSTED PROXY CONFIGURATION & AUTHORITATIVE CLIENT IP EXTRACTION
// =============================================================================

/**
 * Parse TRUST_PROXY configuration strictly.
 * Rejects wildcard `true` / `*` to prevent spoofed X-Forwarded-For bypass.
 */
export function parseTrustProxyPolicy(rawEnv?: string | null): TrustProxyPolicy {
  const raw = rawEnv === undefined ? process.env["TRUST_PROXY"] : rawEnv;
  const trimmed = typeof raw === "string" ? raw.trim() : "";

  // Default to loopback (supports local Next.js rewrite on 127.0.0.1 / ::1 safely)
  if (!trimmed) {
    const cidrs = EXPRESS_TRUST_PROXY_KEYWORDS.loopback
      .map((c) => parseCidr(c))
      .filter((c): c is ParsedCidr => c !== null);
    return { mode: "cidrs", cidrs, expressValue: "loopback" };
  }

  const lower = trimmed.toLowerCase();
  if (lower === "false" || lower === "0" || lower === "none" || lower === "off") {
    return { mode: "none" };
  }

  if (lower === "true" || lower === "*" || lower === "all") {
    return {
      mode: "invalid",
      reason: "TRUST_PROXY wildcard ('true'/'*') không được phép vì cho phép giả mạo X-Forwarded-For.",
    };
  }

  if (/^\d+$/.test(trimmed)) {
    const hops = Number.parseInt(trimmed, 10);
    if (!Number.isInteger(hops) || hops < 1 || hops > 10) {
      return {
        mode: "invalid",
        reason: `TRUST_PROXY hop count '${trimmed}' nằm ngoài phạm vi hợp lệ (1-10).`,
      };
    }
    return { mode: "hops", hops, expressValue: hops };
  }

  const tokens = trimmed
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    return { mode: "invalid", reason: "TRUST_PROXY rỗng sau khi chuẩn hóa." };
  }

  const cidrs: ParsedCidr[] = [];
  const expressEntries: string[] = [];

  for (const token of tokens) {
    const keywordCidrs = EXPRESS_TRUST_PROXY_KEYWORDS[token.toLowerCase()];
    if (keywordCidrs) {
      expressEntries.push(token.toLowerCase());
      for (const kwCidr of keywordCidrs) {
        const parsed = parseCidr(kwCidr);
        if (parsed) cidrs.push(parsed);
      }
      continue;
    }

    const parsed = parseCidr(token);
    if (!parsed) {
      return {
        mode: "invalid",
        reason: `TRUST_PROXY chứa địa chỉ/CIDR không hợp lệ: '${token}'.`,
      };
    }
    cidrs.push(parsed);
    expressEntries.push(parsed.canonical);
  }

  return {
    mode: "cidrs",
    cidrs,
    expressValue: expressEntries.length === 1 ? expressEntries[0]! : expressEntries,
  };
}

/**
 * Resolve safe Express `app.set("trust proxy", ...)` setting.
 * Never sets `true` (wildcard) even if TRUST_PROXY=true is misconfigured in env.
 */
export function resolveExpressTrustProxySetting(rawEnv?: string | null): boolean | number | string | string[] {
  const policy = parseTrustProxyPolicy(rawEnv);
  if (policy.mode === "none") return false;
  if (policy.mode === "hops") return policy.expressValue;
  if (policy.mode === "cidrs") return policy.expressValue;

  console.warn(
    `[Security] Invalid TRUST_PROXY configuration (${policy.reason}). Falling back to trust proxy = false (fail-closed).`
  );
  return false;
}

function countRawHeaderOccurrences(rawHeaders: string[] | undefined, headerNameLower: string): number {
  if (!Array.isArray(rawHeaders) || rawHeaders.length === 0) return 0;
  let count = 0;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (typeof rawHeaders[i] === "string" && rawHeaders[i]!.toLowerCase() === headerNameLower) {
      count++;
    }
  }
  return count;
}

/**
 * Extract the authoritative client IP from an HTTP request using the configured trusted-proxy chain.
 * - Ignores X-Forwarded-For when direct remote peer is untrusted (prevents origin bypass spoofing).
 * - Rejects duplicate X-Forwarded-For headers when traversing trusted proxies (prevents header smuggling).
 * - Walks right-to-left across trusted proxy hops to pick the first untrusted client IP.
 */
export function extractTrustedClientIp(
  reqInput: Request | RequestIpInput,
  trustProxySpec?: string | null
): TrustedClientIpResult {
  const policy = parseTrustProxyPolicy(trustProxySpec);
  if (policy.mode === "invalid") {
    return {
      ok: false,
      errorCode: "ATTENDANCE_POLICY_UNAVAILABLE",
      reason: "TRUST_PROXY_INVALID",
      message:
        "Cấu hình máy chủ proxy tin cậy cho chấm công chưa hợp lệ. Vui lòng liên hệ quản trị hệ thống hoặc gửi đơn giải trình.",
    };
  }

  const remoteAddress =
    "socket" in reqInput && reqInput.socket
      ? reqInput.socket.remoteAddress
      : (reqInput as RequestIpInput).remoteAddress;

  const remoteParsed = parseIp(remoteAddress);
  if (!remoteParsed) {
    return {
      ok: false,
      errorCode: "NETWORK_NOT_ALLOWED",
      reason: "MISSING_REMOTE_ADDRESS",
      message: "Không thể xác định địa chỉ mạng hợp lệ của thiết bị.",
    };
  }

  if (policy.mode === "none") {
    return {
      ok: true,
      ip: remoteParsed.normalized,
      parsed: remoteParsed,
      source: "socket",
    };
  }

  if (policy.mode === "cidrs") {
    const remoteTrusted = policy.cidrs.some((c) => isIpInCidr(remoteParsed, c));
    if (!remoteTrusted) {
      // Untrusted direct connection: completely ignore client-supplied X-Forwarded-For
      return {
        ok: true,
        ip: remoteParsed.normalized,
        parsed: remoteParsed,
        source: "socket",
      };
    }
  }

  // Remote peer is trusted; inspect X-Forwarded-For strictly
  const headers = reqInput.headers as Record<string, string | string[] | undefined>;
  const rawHeaders = reqInput.rawHeaders;
  const xffHeader = headers["x-forwarded-for"];

  const rawXffCount = countRawHeaderOccurrences(rawHeaders, "x-forwarded-for");
  if (rawXffCount > 1 || (Array.isArray(xffHeader) && xffHeader.length > 1)) {
    return {
      ok: false,
      errorCode: "NETWORK_NOT_ALLOWED",
      reason: "DUPLICATE_XFF_HEADER",
      message: "Phát hiện tiêu đề chuyển tiếp mạng (X-Forwarded-For) trùng lặp không hợp lệ.",
    };
  }

  const xffString = Array.isArray(xffHeader) ? xffHeader[0] : xffHeader;
  if (xffString === undefined || xffString === null) {
    return {
      ok: true,
      ip: remoteParsed.normalized,
      parsed: remoteParsed,
      source: "socket",
    };
  }

  if (typeof xffString !== "string" || xffString.trim() === "") {
    return {
      ok: false,
      errorCode: "NETWORK_NOT_ALLOWED",
      reason: "MALFORMED_XFF_HEADER",
      message: "Tiêu đề chuyển tiếp mạng (X-Forwarded-For) không hợp lệ.",
    };
  }

  const rawTokens = xffString.split(",");
  const parsedTokens: ParsedIp[] = [];
  for (const tok of rawTokens) {
    const trimmedTok = tok.trim();
    if (!trimmedTok) {
      return {
        ok: false,
        errorCode: "NETWORK_NOT_ALLOWED",
        reason: "MALFORMED_XFF_HEADER",
        message: "Tiêu đề chuyển tiếp mạng (X-Forwarded-For) chứa phần tử rỗng.",
      };
    }
    const parsed = parseIp(trimmedTok);
    if (!parsed) {
      return {
        ok: false,
        errorCode: "NETWORK_NOT_ALLOWED",
        reason: "INVALID_XFF_IP",
        message: "Tiêu đề chuyển tiếp mạng chứa địa chỉ IP không hợp lệ.",
      };
    }
    parsedTokens.push(parsed);
  }

  if (policy.mode === "cidrs") {
    // Walk right-to-left over XFF chain; return the rightmost IP that is NOT a trusted proxy
    for (let i = parsedTokens.length - 1; i >= 0; i--) {
      const candidate = parsedTokens[i]!;
      const isTrustedProxy = policy.cidrs.some((c) => isIpInCidr(candidate, c));
      if (!isTrustedProxy) {
        return {
          ok: true,
          ip: candidate.normalized,
          parsed: candidate,
          source: "x-forwarded-for",
        };
      }
    }
    // All hops were trusted proxies (e.g., loopback-only chain) -> leftmost IP
    const leftmost = parsedTokens[0]!;
    return {
      ok: true,
      ip: leftmost.normalized,
      parsed: leftmost,
      source: "x-forwarded-for",
    };
  }

  // Hop-count mode: chain = [...parsedTokens, remoteParsed]
  const chain = [...parsedTokens, remoteParsed];
  const targetIndex = Math.max(0, chain.length - 1 - policy.hops);
  const selected = chain[targetIndex]!;
  return {
    ok: true,
    ip: selected.normalized,
    parsed: selected,
    source: targetIndex === chain.length - 1 ? "socket" : "x-forwarded-for",
  };
}

const PRIVATE_OR_LOOPBACK_CIDRS: ParsedCidr[] = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "::/128",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
]
  .map((c) => parseCidr(c))
  .filter((c): c is ParsedCidr => c !== null);

/**
 * Inspect the authoritative client IP of the current admin request using the exact
 * same TRUST_PROXY policy enforced by POST /api/v1/attendance/punch.
 */
export function inspectTrustedClientIp(
  reqInput: Request | RequestIpInput,
  trustProxySpec?: string | null
): AttendanceCurrentNetworkDto {
  const result = extractTrustedClientIp(reqInput, trustProxySpec);
  if (!result.ok) {
    const httpStatus = result.errorCode === "ATTENDANCE_POLICY_UNAVAILABLE" ? 503 : 403;
    throw new AppError(httpStatus, result.errorCode, result.message);
  }

  const isPrivateOrLoopback = PRIVATE_OR_LOOPBACK_CIDRS.some((cidr) =>
    isIpInCidr(result.parsed, cidr)
  );

  if (result.parsed.family === 4) {
    const subnetNetwork = (result.parsed.value & 0xffffff00) >>> 0;
    return {
      ip: result.ip,
      family: "ipv4",
      cidr: `${result.ip}/32`,
      suggestedSubnetCidr: `${uint32ToIpv4(subnetNetwork)}/24`,
      source: result.source,
      isPrivateOrLoopback,
    };
  }

  const subnetNetwork = (result.parsed.value >> 64n) << 64n;
  return {
    ip: result.ip,
    family: "ipv6",
    cidr: `${result.ip}/128`,
    suggestedSubnetCidr: `${bigIntToCanonicalIpv6(subnetNetwork)}/64`,
    source: result.source,
    isPrivateOrLoopback,
  };
}

// =============================================================================
// HAVERSINE DISTANCE & GEOLOCATION POLICY EVALUATION
// =============================================================================

export function isValidCoordinatePair(latitude: number, longitude: number): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/**
 * Calculate great-circle distance in meters using the Haversine formula.
 */
export function calculateHaversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (!isValidCoordinatePair(lat1, lon1) || !isValidCoordinatePair(lat2, lon2)) {
    throw new Error("Invalid coordinates for Haversine calculation");
  }

  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);

  const a =
    sinDLat * sinDLat +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinDLon * sinDLon;
  const clampedA = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));

  return EARTH_RADIUS_METERS * c;
}

/**
 * Evaluate whether a punch request (clientIp + location + serverNow) satisfies
 * at least one active site policy version where BOTH IP and GPS match the SAME site.
 *
 * Rules:
 * - distanceMeters <= radiusMeters (accuracy is NEVER added to radius)
 * - accuracyMeters > 0 && accuracyMeters <= maxAccuracyMeters (checked independently)
 * - sampledAt checked for future clock skew (> maxClockSkewSeconds) and staleness (> maxLocationAgeSeconds)
 * - Cross-site IP (Site A) + GPS (Site B) is rejected.
 */
export function evaluatePunchAgainstSites(params: {
  clientIp: string;
  location: PunchLocationInput;
  sites: PolicyEvaluationSite[];
  serverNow?: Date;
}): PolicyEvaluationResult {
  const serverNow = params.serverNow ?? new Date();
  const { location, sites } = params;

  // 1. Validate coordinates & accuracy finiteness/bounds
  if (!isValidCoordinatePair(location.latitude, location.longitude)) {
    return {
      allowed: false,
      httpStatus: 422,
      errorCode: "VALIDATION_FAILED",
      message: "Tọa độ vị trí gửi lên không hợp lệ (vĩ độ phải trong [-90, 90], kinh độ trong [-180, 180]).",
      normalizedClientIp: normalizeIp(params.clientIp),
    };
  }

  if (
    typeof location.accuracyMeters !== "number" ||
    !Number.isFinite(location.accuracyMeters) ||
    location.accuracyMeters <= 0
  ) {
    return {
      allowed: false,
      httpStatus: 422,
      errorCode: "LOCATION_TOO_INACCURATE",
      message: "Độ chính xác vị trí (accuracyMeters) phải là số dương hữu hạn.",
      normalizedClientIp: normalizeIp(params.clientIp),
    };
  }

  const sampledAt =
    location.sampledAt instanceof Date ? location.sampledAt : new Date(location.sampledAt);
  if (Number.isNaN(sampledAt.getTime())) {
    return {
      allowed: false,
      httpStatus: 422,
      errorCode: "LOCATION_TIME_INVALID",
      message: "Thời gian lấy mẫu vị trí (sampledAt) không hợp lệ. Vui lòng kiểm tra đồng hồ thiết bị và thử lại.",
      normalizedClientIp: normalizeIp(params.clientIp),
    };
  }

  // 2. Validate client IP
  const parsedIp = parseIp(params.clientIp);
  if (!parsedIp) {
    return {
      allowed: false,
      httpStatus: 403,
      errorCode: "NETWORK_NOT_ALLOWED",
      message:
        "Không xác định được địa chỉ IP mạng hợp lệ. Vui lòng kết nối Wi-Fi nội bộ trường hoặc gửi đơn giải trình.",
      normalizedClientIp: null,
    };
  }

  // 3. Validate policy availability (filter sites that have usable config)
  const validSites = sites.filter(
    (s) =>
      isValidCoordinatePair(s.latitude, s.longitude) &&
      Number.isFinite(s.radiusMeters) &&
      s.radiusMeters > 0 &&
      Number.isFinite(s.maxAccuracyMeters) &&
      s.maxAccuracyMeters > 0 &&
      Number.isFinite(s.maxLocationAgeSeconds) &&
      s.maxLocationAgeSeconds > 0 &&
      Number.isFinite(s.maxClockSkewSeconds) &&
      s.maxClockSkewSeconds >= 0 &&
      Array.isArray(s.allowedCidrs) &&
      s.allowedCidrs.some((c) => parseCidr(c) !== null)
  );

  if (validSites.length === 0) {
    return {
      allowed: false,
      httpStatus: 503,
      errorCode: "ATTENDANCE_POLICY_UNAVAILABLE",
      message:
        "Chính sách chấm công theo cơ sở/IP chưa được cấu hình sẵn sàng. Vui lòng liên hệ Phòng TCHC hoặc gửi đơn giải trình.",
      normalizedClientIp: parsedIp.normalized,
    };
  }

  // 4. Filter sites whose CIDR allowlist matches the normalized client IP
  const ipMatched: Array<{ site: PolicyEvaluationSite; matchedCidr: string }> = [];
  for (const site of validSites) {
    const ipCheck = isIpAllowedByCidrs(parsedIp, site.allowedCidrs);
    if (ipCheck.allowed && ipCheck.matchedCidr) {
      ipMatched.push({ site, matchedCidr: ipCheck.matchedCidr });
    }
  }

  if (ipMatched.length === 0) {
    return {
      allowed: false,
      httpStatus: 403,
      errorCode: "NETWORK_NOT_ALLOWED",
      message:
        "Mạng hiện tại (4G/5G hoặc ngoài trường) không thuộc dải IP được phép chấm công. Vui lòng kết nối Wi-Fi trường hoặc gửi đơn giải trình.",
      normalizedClientIp: parsedIp.normalized,
    };
  }

  // 5. Evaluate GPS time, accuracy, and distance ONLY against the IP-matched sites
  const passing: Array<{
    site: PolicyEvaluationSite;
    matchedCidr: string;
    distanceMeters: number;
  }> = [];

  type SiteFailure = {
    priority: number;
    httpStatus: 403 | 422;
    errorCode:
      | "LOCATION_TIME_INVALID"
      | "LOCATION_STALE"
      | "LOCATION_TOO_INACCURATE"
      | "LOCATION_OUTSIDE_SITE";
    message: string;
    siteId: string;
    distanceMeters: number;
  };
  const failures: SiteFailure[] = [];

  const ageMs = serverNow.getTime() - sampledAt.getTime();

  for (const { site, matchedCidr } of ipMatched) {
    const distanceMeters = calculateHaversineDistanceMeters(
      location.latitude,
      location.longitude,
      site.latitude,
      site.longitude
    );

    const maxSkewMs = site.maxClockSkewSeconds * 1000;
    const maxAgeMs = site.maxLocationAgeSeconds * 1000;

    if (ageMs < -maxSkewMs) {
      failures.push({
        priority: 1,
        httpStatus: 422,
        errorCode: "LOCATION_TIME_INVALID",
        message:
          "Thời gian vị trí từ thiết bị nhanh hơn giờ máy chủ vượt ngưỡng cho phép. Vui lòng bật đồng bộ giờ tự động trên điện thoại và thử lại.",
        siteId: site.siteId,
        distanceMeters,
      });
      continue;
    }

    if (ageMs > maxAgeMs) {
      failures.push({
        priority: 2,
        httpStatus: 422,
        errorCode: "LOCATION_STALE",
        message: `Dữ liệu vị trí đã quá cũ (vượt quá ${site.maxLocationAgeSeconds} giây). Vui lòng lấy lại vị trí mới và thử lại.`,
        siteId: site.siteId,
        distanceMeters,
      });
      continue;
    }

    // Independent accuracy check (NEVER added to radius)
    if (location.accuracyMeters > site.maxAccuracyMeters) {
      failures.push({
        priority: 3,
        httpStatus: 422,
        errorCode: "LOCATION_TOO_INACCURATE",
        message: `Độ chính xác GPS chưa đạt yêu cầu (tối đa ${site.maxAccuracyMeters}m). Vui lòng di chuyển ra khu vực thoáng hơn để thử lại hoặc gửi đơn giải trình.`,
        siteId: site.siteId,
        distanceMeters,
      });
      continue;
    }

    // Independent Haversine distance check
    if (distanceMeters > site.radiusMeters) {
      failures.push({
        priority: 4,
        httpStatus: 403,
        errorCode: "LOCATION_OUTSIDE_SITE",
        message:
          "Vị trí hiện tại nằm ngoài phạm vi khuôn viên cơ sở tương ứng với mạng Wi-Fi đang kết nối. Vui lòng kiểm tra lại hoặc gửi đơn giải trình.",
        siteId: site.siteId,
        distanceMeters,
      });
      continue;
    }

    passing.push({ site, matchedCidr, distanceMeters });
  }

  if (passing.length > 0) {
    // Deterministic pick: nearest site, tie-break by siteCode then siteId
    passing.sort((a, b) => {
      if (a.distanceMeters !== b.distanceMeters) return a.distanceMeters - b.distanceMeters;
      const codeCmp = a.site.siteCode.localeCompare(b.site.siteCode);
      if (codeCmp !== 0) return codeCmp;
      return a.site.siteId.localeCompare(b.site.siteId);
    });
    const best = passing[0]!;
    return {
      allowed: true,
      siteId: best.site.siteId,
      siteCode: best.site.siteCode,
      siteName: best.site.siteName,
      policyVersionId: best.site.policyVersionId,
      policyVersion: best.site.version,
      normalizedClientIp: parsedIp.normalized,
      matchedCidr: best.matchedCidr,
      distanceMeters: Math.round(best.distanceMeters * 100) / 100,
      sampledAt,
    };
  }

  // Pick the most actionable failure (prefer closer site if same priority)
  failures.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.distanceMeters - b.distanceMeters;
  });
  const topFailure = failures[0]!;

  return {
    allowed: false,
    httpStatus: topFailure.httpStatus,
    errorCode: topFailure.errorCode,
    message: topFailure.message,
    normalizedClientIp: parsedIp.normalized,
    nearestSiteId: topFailure.siteId,
    nearestDistanceMeters: Math.round(topFailure.distanceMeters * 100) / 100,
  };
}

// =============================================================================
// CANONICAL PAYLOAD HASHING (EXCLUDES idempotencyKey)
// =============================================================================

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

/**
 * Compute deterministic SHA-256 canonical hash of a punch payload,
 * strictly EXCLUDING idempotencyKey so replays with the same key and different
 * payload are detected as 409 IDEMPOTENCY_CONFLICT.
 */
export function computeCanonicalPunchPayloadHash(payload: {
  action: "IN" | "OUT";
  location: {
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    sampledAt: string | Date;
  };
  photoDataUrl?: string;
}): string {
  const sampledDate =
    payload.location.sampledAt instanceof Date
      ? payload.location.sampledAt
      : new Date(payload.location.sampledAt);
  const canonicalSampledAt = Number.isNaN(sampledDate.getTime())
    ? String(payload.location.sampledAt)
    : sampledDate.toISOString();

  const canonicalObj: Record<string, unknown> = {
    action: payload.action,
    location: {
      accuracyMeters: normalizeZero(Number(payload.location.accuracyMeters)),
      latitude: normalizeZero(Number(payload.location.latitude)),
      longitude: normalizeZero(Number(payload.location.longitude)),
      sampledAt: canonicalSampledAt,
    },
  };

  if (payload.photoDataUrl !== undefined && payload.photoDataUrl !== null) {
    canonicalObj["photoSha256"] = createHash("sha256").update(payload.photoDataUrl).digest("hex");
  }

  return createHash("sha256").update(JSON.stringify(canonicalObj)).digest("hex");
}

/**
 * Feature flag helper: allows pausing new automated punches during incidents
 * WITHOUT ever reopening retired legacy face/kiosk endpoints.
 */
export function isAttendancePunchEnabled(): boolean {
  const raw = process.env["ATTENDANCE_PUNCH_ENABLED"];
  if (raw === undefined || raw.trim() === "") {
    return true;
  }
  const lower = raw.trim().toLowerCase();
  return lower !== "false" && lower !== "0" && lower !== "off" && lower !== "no";
}

// =============================================================================
// PRISMA-BACKED ATTENDANCE POLICY SERVICE (CRUD + OPTIMISTIC CONCURRENCY + AUDIT)
// =============================================================================

export interface PolicyAuditMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

function isDbConnectionError(err: any): boolean {
  return Boolean(
    err?.code === "P1001" ||
      err?.code === "P1002" ||
      err?.code === "P1008" ||
      err?.message?.includes("connect") ||
      err?.message?.includes("Can't reach database")
  );
}

const POLICY_CREATED_BY_SELECT = {
  email: true,
  employee: { select: { fullName: true } },
} as const;

function mapPolicyVersionDto(v: {
  id: string;
  siteId: string;
  version: number;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  allowedCidrs: string[];
  maxAccuracyMeters: number;
  maxLocationAgeSeconds: number;
  maxClockSkewSeconds: number;
  effectiveAt: Date;
  createdById: string | null;
  note: string | null;
  createdAt: Date;
  createdBy?: { email: string; employee?: { fullName: string } | null } | null;
}): AttendancePolicyVersionDto {
  return {
    id: v.id,
    siteId: v.siteId,
    version: v.version,
    latitude: v.latitude,
    longitude: v.longitude,
    radiusMeters: v.radiusMeters,
    allowedCidrs: [...v.allowedCidrs],
    maxAccuracyMeters: v.maxAccuracyMeters,
    maxLocationAgeSeconds: v.maxLocationAgeSeconds,
    maxClockSkewSeconds: v.maxClockSkewSeconds,
    effectiveAt: v.effectiveAt.toISOString(),
    createdById: v.createdById,
    createdByName: v.createdBy?.employee?.fullName ?? v.createdBy?.email ?? null,
    note: v.note,
    createdAt: v.createdAt.toISOString(),
  };
}

function mapSiteDto(site: {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  activePolicyVersionId: string | null;
  createdAt: Date;
  updatedAt: Date;
  activePolicyVersion?: Parameters<typeof mapPolicyVersionDto>[0] | null;
  policyVersions?: Array<Parameters<typeof mapPolicyVersionDto>[0]>;
}): AttendanceSiteDto {
  return {
    id: site.id,
    code: site.code,
    name: site.name,
    isActive: site.isActive,
    activePolicyVersionId: site.activePolicyVersionId,
    activePolicy: site.activePolicyVersion ? mapPolicyVersionDto(site.activePolicyVersion) : null,
    policyHistory: site.policyVersions
      ? site.policyVersions.map((pv) => mapPolicyVersionDto(pv))
      : undefined,
    createdAt: site.createdAt.toISOString(),
    updatedAt: site.updatedAt.toISOString(),
  };
}

export class AttendancePolicyService {
  /**
   * Load all active sites with an effective active policy version (read-only).
   */
  public static async getActivePolicySitesForEvaluation(
    db: PolicyDbClient = prisma,
    serverNow: Date = new Date()
  ): Promise<PolicyEvaluationSite[]> {
    const sites = await db.attendanceSite.findMany({
      where: {
        isActive: true,
        activePolicyVersionId: { not: null },
      },
      include: {
        activePolicyVersion: true,
      },
      orderBy: { code: "asc" },
    });

    const result: PolicyEvaluationSite[] = [];
    for (const site of sites) {
      const pv = site.activePolicyVersion;
      if (!pv) continue;
      if (pv.effectiveAt.getTime() > serverNow.getTime()) continue;
      result.push({
        siteId: site.id,
        siteCode: site.code,
        siteName: site.name,
        policyVersionId: pv.id,
        version: pv.version,
        latitude: pv.latitude,
        longitude: pv.longitude,
        radiusMeters: pv.radiusMeters,
        allowedCidrs: pv.allowedCidrs,
        maxAccuracyMeters: pv.maxAccuracyMeters,
        maxLocationAgeSeconds: pv.maxLocationAgeSeconds,
        maxClockSkewSeconds: pv.maxClockSkewSeconds,
      });
    }
    return result;
  }

  /**
   * Read-only availability check for GET /attendance/punch-status.
   */
  public static async hasAvailableActivePolicy(
    db: PolicyDbClient = prisma,
    serverNow: Date = new Date()
  ): Promise<boolean> {
    const trustPolicy = parseTrustProxyPolicy(process.env["TRUST_PROXY"]);
    if (trustPolicy.mode === "invalid") {
      return false;
    }
    const sites = await this.getActivePolicySitesForEvaluation(db, serverNow);
    return sites.some(
      (s) =>
        isValidCoordinatePair(s.latitude, s.longitude) &&
        s.radiusMeters > 0 &&
        s.allowedCidrs.some((c) => parseCidr(c) !== null)
    );
  }

  /**
   * GET /attendance/sites — list all campus sites, active policy version, and version history.
   */
  public static async listSites(): Promise<AttendanceSitesResponseDto> {
    try {
      const sites = await prisma.attendanceSite.findMany({
        include: {
          activePolicyVersion: {
            include: {
              createdBy: { select: POLICY_CREATED_BY_SELECT },
            },
          },
          policyVersions: {
            include: {
              createdBy: { select: POLICY_CREATED_BY_SELECT },
            },
            orderBy: { version: "desc" },
          },
        },
        orderBy: { code: "asc" },
      });

      return {
        sites: sites.map((s) => mapSiteDto(s)),
        punchEnabled: isAttendancePunchEnabled(),
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * POST /attendance/sites — create site + immutable policy v1 + AuditEvent in one transaction.
   */
  public static async createSite(
    input: CreateAttendanceSiteInput,
    currentUser: AuthUser,
    auditMeta?: PolicyAuditMeta
  ): Promise<AttendanceSiteDto> {
    const cidrCheck = validateAndNormalizeCidrs(input.allowedCidrs);
    if (!cidrCheck.valid) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        `Danh sách IP/CIDR chứa giá trị không hợp lệ: ${cidrCheck.invalidEntries.join(", ")}`,
        cidrCheck.invalidEntries.map((entry) => ({
          field: "allowedCidrs",
          message: `IP/CIDR không hợp lệ: ${entry}`,
        }))
      );
    }

    const effectiveAt = input.effectiveAt ? new Date(input.effectiveAt) : new Date();
    if (Number.isNaN(effectiveAt.getTime())) {
      throw new AppError(422, "VALIDATION_FAILED", "Thời điểm hiệu lực (effectiveAt) không hợp lệ.");
    }

    try {
      return await prisma.$transaction(async (tx) => {
        const existingCode = await tx.attendanceSite.findUnique({
          where: { code: input.code },
          select: { id: true },
        });
        if (existingCode) {
          throw new AppError(
            409,
            "SITE_CODE_CONFLICT",
            `Mã cơ sở '${input.code}' đã tồn tại trên hệ thống.`
          );
        }

        const createdSite = await tx.attendanceSite.create({
          data: {
            code: input.code,
            name: input.name,
            isActive: input.isActive,
          },
        });

        const policyV1 = await tx.attendancePolicyVersion.create({
          data: {
            siteId: createdSite.id,
            version: 1,
            latitude: input.latitude,
            longitude: input.longitude,
            radiusMeters: input.radiusMeters,
            allowedCidrs: cidrCheck.normalized,
            maxAccuracyMeters: input.maxAccuracyMeters,
            maxLocationAgeSeconds: input.maxLocationAgeSeconds,
            maxClockSkewSeconds: input.maxClockSkewSeconds,
            effectiveAt,
            createdById: currentUser.id,
            note: input.note ?? null,
          },
        });

        const updatedSite = await tx.attendanceSite.update({
          where: { id: createdSite.id },
          data: { activePolicyVersionId: policyV1.id },
          include: {
            activePolicyVersion: {
              include: { createdBy: { select: POLICY_CREATED_BY_SELECT } },
            },
            policyVersions: {
              include: { createdBy: { select: POLICY_CREATED_BY_SELECT } },
              orderBy: { version: "desc" },
            },
          },
        });

        await tx.auditEvent.create({
          data: {
            userId: currentUser.id,
            action: "ATTENDANCE_SITE_CREATED",
            entityName: "AttendanceSite",
            entityId: updatedSite.id,
            ipAddress: auditMeta?.ipAddress ?? null,
            userAgent: auditMeta?.userAgent ?? null,
            diffData: {
              code: updatedSite.code,
              name: updatedSite.name,
              isActive: updatedSite.isActive,
              version: policyV1.version,
              policyVersionId: policyV1.id,
              radiusMeters: policyV1.radiusMeters,
              allowedCidrs: policyV1.allowedCidrs,
              maxAccuracyMeters: policyV1.maxAccuracyMeters,
              maxLocationAgeSeconds: policyV1.maxLocationAgeSeconds,
              maxClockSkewSeconds: policyV1.maxClockSkewSeconds,
              effectiveAt: policyV1.effectiveAt.toISOString(),
              note: policyV1.note,
            },
          },
        });

        return mapSiteDto(updatedSite);
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (err?.code === "P2002") {
        throw new AppError(
          409,
          "SITE_CODE_CONFLICT",
          `Mã cơ sở '${input.code}' đã tồn tại trên hệ thống.`
        );
      }
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * PUT /attendance/sites/:siteId/policy — create immutable next policy version with optimistic concurrency
   * (`expectedVersion`), activate atomically, and log AuditEvent in the same transaction.
   */
  public static async updateSitePolicy(
    siteId: string,
    input: UpdateAttendanceSitePolicyInput,
    currentUser: AuthUser,
    auditMeta?: PolicyAuditMeta
  ): Promise<AttendanceSiteDto> {
    const cidrCheck = validateAndNormalizeCidrs(input.allowedCidrs);
    if (!cidrCheck.valid) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        `Danh sách IP/CIDR chứa giá trị không hợp lệ: ${cidrCheck.invalidEntries.join(", ")}`,
        cidrCheck.invalidEntries.map((entry) => ({
          field: "allowedCidrs",
          message: `IP/CIDR không hợp lệ: ${entry}`,
        }))
      );
    }

    const effectiveAt = input.effectiveAt ? new Date(input.effectiveAt) : new Date();
    if (Number.isNaN(effectiveAt.getTime())) {
      throw new AppError(422, "VALIDATION_FAILED", "Thời điểm hiệu lực (effectiveAt) không hợp lệ.");
    }

    try {
      return await prisma.$transaction(async (tx) => {
        // Lock site row FOR UPDATE to serialize concurrent policy edits cleanly
        if (typeof (tx as any).$queryRaw === "function") {
          await tx.$queryRaw`SELECT "id" FROM "attendance_sites" WHERE "id" = ${siteId}::uuid FOR UPDATE`;
        }

        const site = await tx.attendanceSite.findUnique({
          where: { id: siteId },
          include: {
            activePolicyVersion: true,
            policyVersions: {
              orderBy: { version: "desc" },
              take: 1,
            },
          },
        });

        if (!site) {
          throw new AppError(404, "SITE_NOT_FOUND", "Không tìm thấy cơ sở chấm công yêu cầu.");
        }

        const currentActiveVersion =
          site.activePolicyVersion?.version ?? site.policyVersions[0]?.version ?? 0;

        if (currentActiveVersion !== input.expectedVersion) {
          throw new AppError(
            409,
            "POLICY_VERSION_CONFLICT",
            `Chính sách cơ sở '${site.code}' đã thay đổi sang phiên bản v${currentActiveVersion} (bạn đang sửa từ v${input.expectedVersion}). Vui lòng tải lại cấu hình mới nhất trước khi lưu.`
          );
        }

        const latestVersionNumber = Math.max(
          currentActiveVersion,
          site.policyVersions[0]?.version ?? 0
        );
        const nextVersionNumber = latestVersionNumber + 1;

        const newPolicyVersion = await tx.attendancePolicyVersion.create({
          data: {
            siteId: site.id,
            version: nextVersionNumber,
            latitude: input.latitude,
            longitude: input.longitude,
            radiusMeters: input.radiusMeters,
            allowedCidrs: cidrCheck.normalized,
            maxAccuracyMeters: input.maxAccuracyMeters,
            maxLocationAgeSeconds: input.maxLocationAgeSeconds,
            maxClockSkewSeconds: input.maxClockSkewSeconds,
            effectiveAt,
            createdById: currentUser.id,
            note: input.note ?? null,
          },
        });

        const updatedSite = await tx.attendanceSite.update({
          where: { id: site.id },
          data: {
            activePolicyVersionId: newPolicyVersion.id,
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
          include: {
            activePolicyVersion: {
              include: { createdBy: { select: POLICY_CREATED_BY_SELECT } },
            },
            policyVersions: {
              include: { createdBy: { select: POLICY_CREATED_BY_SELECT } },
              orderBy: { version: "desc" },
            },
          },
        });

        await tx.auditEvent.create({
          data: {
            userId: currentUser.id,
            action: "ATTENDANCE_POLICY_UPDATED",
            entityName: "AttendanceSite",
            entityId: updatedSite.id,
            ipAddress: auditMeta?.ipAddress ?? null,
            userAgent: auditMeta?.userAgent ?? null,
            diffData: {
              siteCode: updatedSite.code,
              previousVersion: currentActiveVersion,
              newVersion: newPolicyVersion.version,
              previousPolicyVersionId: site.activePolicyVersionId,
              newPolicyVersionId: newPolicyVersion.id,
              before: {
                name: site.name,
                isActive: site.isActive,
                radiusMeters: site.activePolicyVersion?.radiusMeters ?? null,
                allowedCidrs: site.activePolicyVersion?.allowedCidrs ?? [],
                maxAccuracyMeters: site.activePolicyVersion?.maxAccuracyMeters ?? null,
                maxLocationAgeSeconds: site.activePolicyVersion?.maxLocationAgeSeconds ?? null,
                maxClockSkewSeconds: site.activePolicyVersion?.maxClockSkewSeconds ?? null,
              },
              after: {
                name: updatedSite.name,
                isActive: updatedSite.isActive,
                radiusMeters: newPolicyVersion.radiusMeters,
                allowedCidrs: newPolicyVersion.allowedCidrs,
                maxAccuracyMeters: newPolicyVersion.maxAccuracyMeters,
                maxLocationAgeSeconds: newPolicyVersion.maxLocationAgeSeconds,
                maxClockSkewSeconds: newPolicyVersion.maxClockSkewSeconds,
                effectiveAt: newPolicyVersion.effectiveAt.toISOString(),
                note: newPolicyVersion.note,
              },
            },
          },
        });

        return mapSiteDto(updatedSite);
      });
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      if (err?.code === "P2002") {
        throw new AppError(
          409,
          "POLICY_VERSION_CONFLICT",
          "Phiên bản chính sách cơ sở vừa được cập nhật đồng thời. Vui lòng tải lại và thử lại."
        );
      }
      if (isDbConnectionError(err)) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "Không thể kết nối cơ sở dữ liệu.");
      }
      throw err;
    }
  }

  /**
   * Retention cleanup helper: hard-deletes expired raw GPS/IP evidence rows
   * while preserving AttendancePunchEvent, AttendancePunchRequest receipts,
   * AttendanceRecord, and MonthlyTimesheetSummary intact.
   */
  public static async purgeExpiredEvidence(
    retentionDays: number = DEFAULT_EVIDENCE_RETENTION_DAYS,
    db: PolicyDbClient = prisma,
    now: Date = new Date()
  ): Promise<{ deletedCount: number; cutoffIso: string }> {
    const safeDays = Math.max(1, Math.floor(retentionDays));
    const cutoff = new Date(now.getTime() - safeDays * 24 * 60 * 60 * 1000);
    const result = await db.attendancePunchEvidence.deleteMany({
      where: {
        createdAt: { lt: cutoff },
      },
    });
    return {
      deletedCount: result.count,
      cutoffIso: cutoff.toISOString(),
    };
  }
}
