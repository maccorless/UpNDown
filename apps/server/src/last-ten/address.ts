import { BlockList, isIP, isIPv6 } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { resolveClientIp } from '../client-ip.js';

// Which internet connection a player is on, for one place on the board from each.
//
// The rate limits can live with a proxy's address, which only makes people share a limit. Here it would shut out everybody after
// the first, so an address that is, or may be, a proxy's is no answer: null, and the rule is not applied. The main site is
// behind Cloudflare and then Railway. Railway writes X-Real-IP itself, over whatever was sent: it names whoever reached Railway.
// When that is Cloudflare, the visitor is in CF-Connecting-IP, which Cloudflare writes itself. When it is anyone else, they came
// straight to the platform's address and anything in CF-Connecting-IP is their own invention, so X-Real-IP is the visitor.
const listOf = (ranges: readonly string[]): BlockList => {
  const list = new BlockList();
  for (const range of ranges) {
    const [net, bits] = range.split('/') as [string, string];
    list.addSubnet(net, Number(bits), isIPv6(net) ? 'ipv6' : 'ipv4');
  }
  return list;
};
const inside = listOf(['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16', '::/127', 'fc00::/7', 'fe80::/10']);
// https://www.cloudflare.com/ips/
const cloudflare = listOf([
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'
]);

// A home's devices share one IPv4 address, or one /64 of IPv6 in which each device changes its own part at will.
export function networkOf(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '').toLowerCase();
  if (!isIPv6(plain)) return plain;
  const [head = '', tail] = plain.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${all.slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(':')}::/64`;
}

const plainAddress = (said: unknown): string | null => {
  const address = typeof said === 'string' ? said.trim().replace(/^::ffff:(?=\d+\.)/i, '') : '';
  return isIP(address) ? address : null;
};
const within = (list: BlockList, address: string): boolean => list.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');

export function playerNetwork(req: Pick<IncomingMessage, 'headers' | 'socket'>, trustedProxyHops: number): string | null {
  const { headers, socket } = req;
  const reached = trustedProxyHops > 0 ? headers['x-real-ip'] : undefined;
  let address = plainAddress(reached ?? resolveClientIp(headers['x-forwarded-for'], socket.remoteAddress ?? '', trustedProxyHops));
  if (reached !== undefined && address && within(cloudflare, address)) address = plainAddress(headers['cf-connecting-ip']);
  return address && !within(inside, address) && !within(cloudflare, address) ? networkOf(address) : null;
}
