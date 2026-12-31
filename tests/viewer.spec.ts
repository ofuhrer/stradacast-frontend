import { test, expect, type Page } from '@playwright/test'
const errors: string[] = []
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
test.beforeEach(async ({ page }) => {
  errors.length = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
  })
})
test.afterEach(() => expect(errors).toEqual([]))
async function open(page: Page) {
  await page.goto('/')
  await expect(page).toHaveTitle(/StradaCast/)
  await expect(page.locator('.run')).toContainText('ICON-CH1-EPS')
  await expect(page.locator('vite-error-overlay')).toHaveCount(0)
  await expect(page.locator('canvas')).toBeVisible()
}
test('switch scopes, inspect priority roads, filter and paginate', async ({ page }) => {
  await open(page)
  await page.locator('.priorities .road').first().click()
  await expect(page.locator('.series button')).toHaveCount(24)
  await button(page, 'Next time').click()
  await expect(page.locator('.bubble')).toHaveText('07:00')
  await button(page, 'Back to overview').click()
  await page.getByLabel('Map variable').selectOption('2')
  await expect(page.locator('.legend').first()).toContainText('Below 10%')
  await page.getByLabel('Map variable').selectOption('0')
  await button(page, 'Switzerland').click()
  await page.getByLabel('Area').selectOption('BE')
  await button(page, 'Apply selection').click()
  await expect(button(page, 'Bern')).toBeVisible()
  await button(page, 'View all roads').click()
  await expect(page.locator('tbody tr')).toHaveCount(50)
  expect(await page.locator('tbody tr td:nth-child(3)').allInnerTexts()).toEqual(Array(50).fill('BE'))
  await button(page, 'Next page').click()
  await expect(page.locator('.pager')).toContainText('Page 2')
  await button(page, 'Map').click()
  await button(page, 'Bern').click()
  await page.getByLabel('Area').selectOption('')
  await button(page, 'A1').click()
  await button(page, 'A13').click()
  await button(page, 'Apply selection').click()
  await expect(page.locator('.overview .field').first()).toContainText('A1, A13')
  await page.locator('.legend').first().click()
  await expect(page.locator('.legend').first()).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Select run').click()
  await page.locator('.runmenu button').filter({ hasText: 'KENDA' }).click()
  await expect(page.locator('.run')).toContainText('KENDA-CH1')
  await button(page, 'Select run').click()
  await page.locator('.runmenu button').filter({ hasText: 'CH2' }).click()
  await expect(page.locator('.run')).toContainText('ICON-CH2-EPS')
  await button(page, 'Play').click()
  await expect(page.locator('.bubble')).toHaveText('07:00')
  await button(page, 'Pause').click()
})
test('local files, bad inputs and masked rows', async ({ page }) => {
  await open(page)
  for (const ext of ['parquet', 'geojson']) {
    await button(page, 'Open data').click()
    await page.locator('[type=file]').setInputFiles('public/example.' + ext)
    await expect(page.locator('dialog')).toHaveCount(0)
    await expect(page.locator('.run')).toContainText('Winter example')
    await page.getByPlaceholder('Find a road…').fill('Reuss')
    await page.locator('.matches .road').first().click()
    await expect(page.locator('.condition')).toContainText('Wet')
    await button(page, 'Next time').click()
    await expect(page.locator('.condition')).toContainText('Frost')
    await expect(page.locator('.detail dl')).toContainText('25%')
    await button(page, 'Back to overview').click()
  }
  await button(page, 'Open data').click()
  await page
    .locator('[type=file]')
    .setInputFiles({ name: 'bad.geojson', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await expect(page.getByRole('alert')).toContainText('FeatureCollection')
  const sample = await (await page.request.get('/example.geojson')).json()
  sample.features[0].properties.supported = false
  await page.locator('[type=file]').setInputFiles({
    name: 'test.geojson',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sample)),
  })
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(page.locator('.priorities .road')).toHaveCount(1)
  await expect(button(page, 'No data 50.0 %')).toBeVisible()
})
test('mobile search, controls and road details', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await button(page, 'Network overview').click()
  await expect(page.locator('.overview')).toBeVisible()
  await button(page, 'Collapse overview').click()
  await page.getByPlaceholder('Find a road…').fill('Gotthard')
  await page.locator('.matches .road').first().click()
  await expect(page.locator('.detail h2')).toHaveText('Gotthard')
  await expect(page.locator('.toast')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})
test('read a real schema 2 publication, including the sample history', async ({ page }) => {
  await page.goto('/?feed=/sample-feed/catalog.json')
  await expect(page.locator('.run')).toContainText('ICON-CH1-EPS')
  await page.locator('.priorities .road').first().click()
  await expect(page.locator('.series button')).toHaveCount(8)
  await expect(page.locator('dl')).toContainText('176 / 176')
  await expect(page.locator('.bubble')).toHaveText('00:15')
  await page.locator('.series button').last().click()
  await expect(page.locator('.bubble')).toHaveText('02:00')
  await button(page, 'Help and sources').click()
  const source = page.locator('dialog')
  await expect(source).toContainText('StradaCast 2.3.0')
  await expect(source).toContainText('column-3/balanced-2/adaptive-snow-2')
  await expect(source).toContainText('Road observation mode · off')
})
test('exported GeoParquet reproduces both endpoint values', async ({ page }) => {
  await open(page)
  await button(page, 'Open data').click()
  await page.locator('[type=file]').setInputFiles('public/sample-feed/offline.parquet')
  await expect(page.locator('.bubble')).toHaveText('00:15')
  await page.locator('.priorities .road').first().click()
  await expect(page.locator('.condition')).toContainText('-0.4 °C')
  await expect(page.locator('dl')).toContainText('176 / 176')
  await page.locator('.series button').last().click()
  await expect(page.locator('.condition')).toContainText('1.4 °C')
})
test('a failed refresh keeps the pinned frame usable', async ({ page }) => {
  await page.clock.install()
  await page.goto('/?feed=/sample-feed/catalog.json')
  await expect(page.locator('.bubble')).toHaveText('00:15')
  await page.route(
    (url) => url.pathname === '/sample-feed/catalog.json',
    (route) => route.fulfill({ json: { runs: [] } }),
  )
  await page.clock.fastForward(60001)
  await expect(page.locator('.toast')).toContainText('Refresh failed')
  await button(page, 'Next time').click()
  await expect(page.locator('.bubble')).toHaveText('00:30')
})
test('the rendered point is pickable after a feed load', async ({ page }) => {
  await page.goto('/?feed=/sample-feed/catalog.json')
  await expect(page.locator('.bubble')).toHaveText('00:15')
  const bounds = await page.locator('canvas').boundingBox()
  // The one-point sample is fitted in the padded map viewport.
  await expect(async () => {
    if (!bounds) throw Error('Missing WebGL surface')
    await page.mouse.click(bounds.width / 2 + 136, bounds.y + bounds.height / 2 - 20)
    await expect(page.locator('.detail h2')).toContainText('valley', { timeout: 500 })
  }).toPass({ timeout: 7000 })
})
test('independent analysis checkpoints and both ICON ensembles', async ({ page }) => {
  await page.goto('/?feed=/continuous/catalog.json')
  await expect(page.locator('.priorities .road')).toHaveCount(1)
  for (const [label, count, valid] of [
    ['KENDA-CH1', '16', '03:00'],
    ['ICON-CH1-EPS', '176', '03:15'],
    ['ICON-CH2-EPS', '336', '03:15'],
  ]) {
    await button(page, 'Select run').click()
    await page.locator('.runmenu button').filter({ hasText: label }).first().click()
    await expect(page.locator('.run')).toContainText(label)
    await expect(page.locator('.bubble')).toHaveText(valid)
    await page.locator('.priorities .road').first().click()
    await expect(page.locator('dl')).toContainText(count + ' / ' + count)
    await button(page, 'Back to overview').click()
  }
})
test('canton and control labels survive a change of view', async ({ page }) => {
  await page.route(
    (url) => url.pathname === '/sample-feed/catalog.json',
    async (route) => {
      const response = await route.fetch()
      const catalog = await response.json()
      Object.assign(catalog.runs[0], { cantons: ['BS'], mode: 'light' })
      await route.fulfill({ json: catalog })
    },
  )
  await page.goto('/?feed=/sample-feed/catalog.json')
  await expect(button(page, 'Basel-Stadt')).toBeVisible()
  await expect(page.locator('.run')).toContainText('Control')
  await button(page, 'Table').click()
  await expect(button(page, 'Basel-Stadt')).toBeVisible()
})

if (process.env.STRADACAST_EXAMPLE) {
  test('installed forecast preserves the engine and both ensemble axes', async ({ page }) => {
    await open(page)
    await button(page, 'Open data').click()
    await page.locator('[type=file]').setInputFiles(process.env.STRADACAST_EXAMPLE!)
    await expect(page.locator('dialog')).toHaveCount(0)
    await button(page, 'Help and sources').click()
    const dialog = page.locator('dialog')
    await expect(dialog).toContainText('column-3/balanced-2/adaptive-snow-2')
    await expect(dialog).toContainText('16 physical draws × 11 weather members')
    await expect(dialog).toContainText('Native run')
  })
}
