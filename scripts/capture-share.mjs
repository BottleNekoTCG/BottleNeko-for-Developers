// Capture only the public homepage from a local build, without browser or user state.
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const output = new URL('../public/social/', import.meta.url)
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL ?? 'chrome' })
  await mkdir(output, { recursive: true })
  // Keep the next section's heading below the fold in both aspect ratios.
  for (const [file, width, height] of [['home.png', 1120, 588], ['home-x.png', 1200, 600]]) {
    const page = await browser.newPage({
      viewport: { width, height }, deviceScaleFactor: 1200 / width, locale: 'zh-TW',
      colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block',
    })
    await page.goto(server.resolvedUrls.local[0])
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.evaluate(async () => {
      /* global document */
      await document.fonts.ready
      await Promise.all(Array.from(document.images, img => img.decode()))
    })
    const image = await page.screenshot({ animations: 'disabled' })
    await writeFile(new URL(file, output), image)
    console.log(file, image.readUInt32BE(16), '×', image.readUInt32BE(20), image.length, 'bytes')
  }
} finally {
  await browser?.close()
  await server.close()
}
