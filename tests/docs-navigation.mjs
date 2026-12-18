import { expect } from '@playwright/test'

export async function openTopic(page, title) {
  await expect(page.getByRole('article')).toBeVisible()
  const menu = page.getByRole('button', { name: /文件目錄/ })
  if (await menu.isVisible()) await menu.click()
  const nav = page.getByRole('navigation', { name: '文件目錄' })
  await nav.getByRole('link', { name: title, exact: true }).click()
  await expect(page.getByRole('article', { name: title, exact: true })).toBeVisible()
}
