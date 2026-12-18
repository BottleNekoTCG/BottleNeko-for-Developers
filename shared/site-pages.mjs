import { changelogPath } from './api-changelog.mjs'
import { feedbackPath } from './feedback.mjs'
import { recoveryPath, recoveryTitle } from './token-recovery.mjs'

export const siteName = 'BottleNeko 開發者平台'
export const publicPages = {
  '/': {
    title: siteName + '｜WS 牌組 API 與貓罐子登入',
    description: '將 BottleNeko 公開 WS 牌組匯入你的網站，或透過貓罐子登入，讓使用者授權讀取自己的牌組列表。申請開發者 token，查看 API 文件、SDK 範例與用量限制。',
  },
  '/docs': {
    title: 'API 文件｜' + siteName,
    description: '使用開發者 token 開啟 WS 牌組 API 文件，查看單副與批次查詢、JSON、TXT、card 格式、貓罐子登入 SDK 和程式範例。',
  },
  '/apply': {
    title: '開發者申請｜' + siteName,
    description: '申請 BottleNeko API 存取權。驗證聯絡信箱，填寫應用名稱、用途和預估用量，審核通過後即可領取開發者 token。',
  },
  [changelogPath]: {
    title: '版本紀錄｜' + siteName,
    description: '查閱 BottleNeko API、貓罐子登入 SDK 與 MCP 的版本紀錄、發布日期及串接調整說明。',
  },
  [feedbackPath]: {
    title: '寫回饋｜' + siteName,
    description: '回報 BottleNeko 開發者平台的串接問題、文件勘誤，或提出新功能建議。',
  },
}

export const privatePages = {
  '/developer': { title: '開發者管理｜' + siteName, description: '查看應用配額、用量與貓罐子登入設定。' },
  '/claim': { title: '領取 API token｜' + siteName, description: '使用通知信中的一次性連結領取開發者 token。' },
  [recoveryPath]: { title: recoveryTitle + '｜' + siteName, description: '透過原聯絡信箱與原申請的應用名稱換發 token。' },
}

export function pageInfo(path) {
  const page = publicPages[path] ?? privatePages[path] ?? { title: '管理台｜' + siteName, description: 'BottleNeko 管理員登入。' }
  return { ...page, robots: Object.hasOwn(publicPages, path) ? 'index, follow, max-image-preview:large' : 'noindex, nofollow' }
}
