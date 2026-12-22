import { describe, expect, it } from 'vitest'
import { ClientIpResolver } from '../../src/common/client-ip'

describe('ClientIpResolver', () => {
  const r = new ClientIpResolver(['10.0.0.0/8', '127.0.0.1'])

  it.each([
    ['203.0.113.9', '1.2.3.4', '203.0.113.9'],
    ['10.1.2.3', '198.51.100.7', '198.51.100.7'],
    ['10.1.2.3', '1.2.3.4, 198.51.100.7', '198.51.100.7'],
    ['10.1.2.3', '198.51.100.7, 10.9.9.9', '198.51.100.7'],
    ['127.0.0.1', '', '127.0.0.1'],
    ['::ffff:203.0.113.9', '', '203.0.113.9'],
  ])('remote=%s xff=%s → %s', (remote, xff, want) => {
    expect(r.resolve(remote, xff ? { 'x-forwarded-for': xff } : {})).toBe(want)
  })

  it('menolak CIDR tidak valid', () => {
    expect(() => new ClientIpResolver(['bukan-ip'])).toThrow()
  })
})
