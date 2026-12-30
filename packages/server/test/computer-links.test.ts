import { expect, test, vi } from 'vitest'
import { control } from './computer-fixture.js'

test('only this Mac can opt in, without a pairing code', async () => {
  const { links, mac, mini } = await control()
  await links.disable(mac)
  await expect(links.enable(mini)).rejects.toMatchObject({ code: 'computer_wrong_host' })
  expect(await links.status(mac)).toEqual({ on: false })
  vi.spyOn(links.computer, 'info').mockResolvedValue({ platform: 'darwin', locked: false, missing: ['screenshots'] })
  expect(await links.enable(mac)).toEqual({ on: true, missing: ['screenshots'] })
  expect(await links.inspect(mac)).toMatchObject({ screenshots: false, accessibility: true })
})

test('turning control off ends outstanding requests and prevents stale approvals', async () => {
  const { links, mac, c, use, card } = await control()
  const asking = use()
  const pending = expect(asking).rejects.toThrow()
  const id = (await card()).id
  await links.disable(mac)
  await pending
  await links.enable(mac)
  expect(() => c.answer(id, true)).toThrow()
  expect(c.snapshot()).toMatchObject({ asks: [], uses: [] })
})
