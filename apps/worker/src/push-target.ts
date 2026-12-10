/**
 * Push endpoints come from browsers, so the worker only sends to public HTTPS hosts:
 * an endpoint that resolves to a private, loopback or link-local address is refused,
 * so a stored subscription can't make the worker call into the internal network.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const v6 = address.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    v6.startsWith("fe8") ||
    v6.startsWith("fe9") ||
    v6.startsWith("fea") ||
    v6.startsWith("feb") ||
    v6.startsWith("ff")
  );
}

export class RefusedEndpointError extends Error {
  /** Treated like a push service's 400: the subscription is dropped. */
  readonly statusCode = 400;
}

export async function assertPublicEndpoint(
  endpoint: string,
  resolve: (host: string) => Promise<{ address: string }[]> = (host) => lookup(host, { all: true }),
): Promise<void> {
  const url = new URL(endpoint);
  if (url.protocol !== "https:") throw new RefusedEndpointError("Push endpoint is not HTTPS");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [{ address: host }] : await resolve(host);
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new RefusedEndpointError("Push endpoint resolves to a private address");
  }
}
