import { BlockList, isIP } from 'node:net'

// Ranges that are not on the internet, from IANA's special address lists (IPv4, IPv6).
const special = new BlockList()
const SPECIAL4 =
  '0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4'
const SPECIAL6 = '2001::/23 2001:db8::/32 2002::/16 3fff::/20'
for (const [list, family] of [
  [SPECIAL4, 'ipv4'],
  [SPECIAL6, 'ipv6'],
] as const)
  for (const range of list.split(' ')) {
    const [net, prefix] = range.split('/')
    special.addSubnet(net!, Number(prefix), family)
  }
/** All public IPv6 addresses are inside this. */
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')

export function isPublic(address: string): boolean {
  const version = isIP(address)
  if (version === 4) return !special.check(address, 'ipv4')
  return version === 6 && global6.check(address, 'ipv6') && !special.check(address, 'ipv6')
}
