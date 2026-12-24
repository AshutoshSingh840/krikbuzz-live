import { isIP } from 'node:net';

export function normalizeIp(address: string): string | undefined {
  let value = address.trim();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  value = value.replace(/%[\w.-]+$/, '');
  const family = isIP(value);
  if (family === 4) return value;
  if (family !== 6) return undefined;
  const parse = (part: string) => part ? part.split(':').flatMap(group => {
    if (!group.includes('.')) return [parseInt(group, 16)];
    const [a, b, c, d] = group.split('.').map(Number);
    return [a! << 8 | b!, c! << 8 | d!];
  }) : [];
  const [head, tail] = value.split('::');
  const left = parse(head!), right = parse(tail ?? '');
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
  if (groups.slice(0, 5).every(g => g === 0) && groups[5] === 0xffff) {
    return [groups[6]! >> 8, groups[6]! & 255, groups[7]! >> 8, groups[7]! & 255].join('.');
  }
  return groups.map(g => g.toString(16)).join(':');
}

// One IPv6 subscriber usually controls a whole /64, so per-address limits would be trivial to rotate around.
export const rateKey = (ip: string) => ip.includes(':') ? `${ip.split(':').slice(0, 4).join(':')}::/64` : ip;

export const CLIENT_IP_HEADER = 'x-real-ip';

export function clientKeys(trustedProxies: readonly string[] = []) {
  const trusted = new Set(trustedProxies.map(ip => {
    const normalized = normalizeIp(ip);
    if (!normalized) throw new Error(`TRUSTED_PROXY_IPS entries must be exact IP addresses: ${ip}`);
    return normalized;
  }));
  return (forwardedHeader: string | undefined, peer: string | undefined) => {
    const direct = peer ? normalizeIp(peer) : undefined;
    if (!direct) return 'unknown';
    if (trusted.has(direct)) {
      // A comma-joined or repeated header means the proxy appended rather than overwrote; use the shared proxy bucket instead.
      const forwarded = normalizeIp(forwardedHeader ?? '');
      if (forwarded) return rateKey(forwarded);
    }
    return rateKey(direct);
  };
}

export const parseTrustedProxies = (value: string | undefined) => value?.split(',').map(ip => ip.trim()).filter(Boolean) ?? [];
