import { test, expect } from '@playwright/test'
import { windowAt, reduceFrames } from '../src/products'
import { blank } from '../src/data'
import type { Run } from '../src/model'

test('elapsed windows include native intervals, gaps and boundaries', () => {
  const run = {
    times: [0, 15, 30, 45, 60, 90].map((m) => new Date(Date.UTC(2026, 1, 1, 0, m)).toISOString()),
  } as Run
  expect(windowAt(run, 0, 1)).toEqual({ first: 0, last: 3, partial: false })
  expect(windowAt(run, 2, 1).partial).toBeTruthy()
  expect(windowAt({ ...run, analysis: true }, 4, 1)).toEqual({ first: 1, last: 4, partial: false })
  expect(windowAt(run, 4, 0)).toEqual({ first: 4, last: 4, partial: false })
})
test('peak hazard and minimum temperature keep missing coverage', async () => {
  const a = blank(3),
    b = blank(3)
  a.state.set([1, 7, 0])
  b.state.set([8, 3, 7])
  a.temp.set([-3, 0, NaN])
  b.temp.set([0, -4, 0])
  a.prob.set([0, 0.5, NaN])
  b.prob.set([1, 0, 0])
  a.count.set([16, 16, 0])
  b.count.set([14, 16, 16])
  const out = await reduceFrames(0, 1, async (k) => (k ? b : a))
  expect([...out.state]).toEqual([8, 7, 0])
  expect([...out.temp]).toEqual([-3, -4, NaN])
  expect([...out.count]).toEqual([14, 16, 0])
  expect([...out.prob]).toEqual([1, 0.5, NaN])
  expect(a.state[0]).toBe(1)
})
test('region merges and road drilldown share the time window', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Time aggregation').selectOption('6')
  await expect(page.locator('.bubble')).toHaveText('06:00–11:00')
  await page.getByRole('button', { name: 'Regions', exact: true }).click()
  const areas = page.locator('.district')
  await expect(areas.first()).toBeVisible()
  const merged = await areas.count()
  const toggle = page.getByLabel('Merge', { exact: true })
  await expect(toggle).toBeChecked()
  await toggle.click()
  // The controlled checkbox updates when the worker returns the new areas.
  await expect(toggle).not.toBeChecked()
  await expect.poll(() => areas.count()).toBeGreaterThan(merged)
  await areas.first().click()
  await page.getByText('Inspect a road').click()
  await expect(page.locator('.bubble')).toHaveText('06:00–11:00')
  await page.getByText('Road meteogram', { exact: true }).click()
  await expect(page.locator('.plots')).toContainText('Temperature')
  await page.getByLabel('Inspect meteogram time').press('End')
  await page.getByText('Show on map').click()
  await expect(page.locator('.bubble')).toHaveText('23:00')
  await expect(page.locator('.date')).toContainText('partial')
})
test('subhourly runs retain original times and allow hourly aggregation', async ({ page }) => {
  await page.goto('/?feed=/sample-feed/catalog.json')
  await expect(page.locator('.bubble')).toHaveText('00:15')
  await page.getByLabel('Time aggregation').selectOption('1')
  await expect(page.locator('.bubble')).toHaveText('00:15–01:00')
})

test('regional extent peaks at one endpoint and excludes masked roads', async () => {
  const { summarize, signals } = await import('../src/districts')
  const x = new Float32Array(3).fill(8.644)
  const y = new Float32Array(3).fill(46.88)
  const net = {
    size: 3,
    x,
    y,
    endX: x,
    endY: y,
    length: new Float32Array([1000, 3000, 5000]),
    alt: new Float32Array([500, 600, 900]),
    flags: new Uint8Array([0, 0, 1]),
  } as import('../src/data').Network
  const ids = new Uint32Array([0, 1, 2])
  const { groups } = summarize(net, ids, new Uint8Array([2, 6, 1]), false, 0, true, 'UR')
  expect(groups).toHaveLength(1)
  expect(groups[0]).toMatchObject({ total: 9, bin: 5, sample: 1 })
  const rows = await signals(
    net,
    ids,
    false,
    groups[0].codes,
    [0, 1, 2],
    async (k) => {
      const frame = blank(3)
      frame.prob.set([k === 1 ? 1 : 0, k === 2 ? 0.5 : 0, 1])
      return frame
    },
    () => false,
  )
  expect(rows).toEqual([
    { name: 'prob', first: 1, peak: 1.5, at: 2, steps: 2, min: 600, max: 600, coverage: 4 },
  ])
})
