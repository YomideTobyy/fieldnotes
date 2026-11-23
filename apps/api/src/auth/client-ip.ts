import { isIP } from 'node:net';

/**
 * The rate-limit bucket for a client address.
 *
 * - IPv4: the address itself.
 * - IPv4 seen through an IPv6 socket (`::ffff:1.2.3.4`): the plain IPv4
 *   address, so one client never gets two buckets.
 * - IPv6: the first 64 bits (`2001:db8:1:2::/64`). One home or phone connection
 *   is usually given a whole /64 (about 18 billion billion addresses), so
 *   counting per full address would let a single client rotate around the limit.
 * - Anything that is not an IP address (possible only behind a misconfigured
 *   proxy) shares one bucket, so made-up values cannot mint endless buckets.
 */
export function ipBucket(ip: string | undefined): string {
  if (!ip) {
    return 'unknown';
  }
  const address = ip.replace(/%.*$/, ''); // drop an IPv6 zone such as "%eth0"
  const version = isIP(address);
  if (version === 4) {
    return address;
  }
  if (version !== 6) {
    return 'not-an-ip';
  }
  const groups = ipv6Groups(address);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const [high, low] = [groups[6]!, groups[7]!];
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address ("::" expanded). */
function ipv6Groups(address: string): number[] {
  let text = address.toLowerCase();
  // A dotted IPv4 tail (e.g. "::ffff:1.2.3.4") is the last two groups.
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const parse = (part: string | undefined) =>
    part ? part.split(':').map((group) => parseInt(group, 16)) : [];
  const [head, rest] = text.split('::');
  const left = parse(head);
  if (rest === undefined) {
    return left;
  }
  const right = parse(rest);
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}
