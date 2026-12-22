import { BlockList, isIP } from 'node:net'

export class ClientIpResolver {
  private readonly trusted = new BlockList()

  constructor(cidrs: string[]) {
    for (const raw of cidrs.map((c) => c.trim()).filter(Boolean)) {
      const [addr, bits] = raw.split('/')
      const type = isIP(addr ?? '') === 6 ? 'ipv6' : 'ipv4'
      if (!isIP(addr ?? '')) throw new Error(`invalid trusted proxy "${raw}"`)
      if (bits === undefined) this.trusted.addAddress(addr!, type)
      else this.trusted.addSubnet(addr!, Number(bits), type)
    }
  }

  private isTrusted(addr: string) {
    const ip = unmap(addr)
    const type = isIP(ip) === 6 ? 'ipv6' : 'ipv4'
    return isIP(ip) !== 0 && this.trusted.check(ip, type)
  }

  resolve(remote: string | undefined, headers: Record<string, string | string[] | undefined>) {
    const peer = unmap(remote ?? '')
    if (!isIP(peer)) return (remote ?? '').trim()
    if (!this.isTrusted(peer)) return peer
    const xff = header(headers['x-forwarded-for'])
    if (xff) {
      const hops = xff.split(',').map((h) => h.trim())
      for (let i = hops.length - 1; i >= 0; i--) {
        const hop = hops[i]!
        if (!isIP(hop)) break
        if (!this.isTrusted(hop) || i === 0) return unmap(hop)
      }
    }
    const real = header(headers['x-real-ip'])?.trim()
    if (real && isIP(real)) return unmap(real)
    return peer
  }
}

const header = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(',') : v)
const unmap = (ip: string) =>
  ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip
