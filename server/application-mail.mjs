import nodemailer from 'nodemailer'
import { receiptSubject, recoveryReminder } from '../shared/token-recovery.mjs'
import { hash } from './security.mjs'

export const applicationSender = 'bottleneko2021@gmail.com'

const taipeiDateTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', dateStyle: 'medium', timeStyle: 'short',
})

export function createApplicationMail({ createTransport = nodemailer.createTransport } = {}) {
  function transport(password) {
    return createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: applicationSender, pass: password },
      connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 10000,
    })
  }
  async function send(password, to, options) {
    const result = await transport(password).sendMail({
      from: { name: 'BottleNeko 開發者平台', address: applicationSender },
      to: { address: to, name: '' }, ...options,
    })
    if (!result.accepted.length) throw new Error('Gmail did not accept the recipient')
    return result.messageId
  }
  return {
    verify: (password) => transport(password).verify(),
    sendVerification: (password, { to, code, recovery }) => send(password, to, {
      subject: recovery ? 'BottleNeko token 補發驗證碼' : 'BottleNeko 開發者申請驗證碼',
      text: [
        '你的 BottleNeko ' + (recovery ? 'token 補發' : '開發者申請') + '驗證碼是 ' + code + '。',
        '請回到表單輸入驗證碼再送出。驗證碼 10 分鐘內有效。',
        ...(recovery ? [recoveryReminder + '忘記名稱時，請搜尋「' + receiptSubject + '」。'] : []),
        '如果這項請求不是由你發出，可以忽略這封信。',
      ].join('\n\n'),
    }),
    sendRecovery: (password, { id, to, service, claimUrl, expiresAt }) => send(password, to, {
      subject: 'BottleNeko API token 補發領取連結',
      messageId: `<developer-recovery-${id}@developers.bottleneko.app>`,
      text: [
        '你已完成原聯絡信箱驗證。',
        '應用名稱｜' + service,
        '請保留這封信。' + recoveryReminder, '',
        '請使用下方的一次性連結確認換發並領取新 token，有效至 ' + taipeiDateTime.format(expiresAt) + '（台灣時間）。',
        claimUrl, '',
        '成功領取時，舊 token 會立即失效。請把新 token 存到後端的密鑰設定。',
        '如果這項請求不是由你發出，可以忽略這封信。',
      ].join('\n'),
    }),
    sendSubmission(password, { id, to, audience, submission, submitted_at, version, reviewUrl }) {
      const owner = audience === 'owner'
      return send(password, to, {
        subject: owner ? 'BottleNeko 開發者平台有新的申請' : receiptSubject,
        messageId: `<developer-submission-${id}-${audience}@developers.bottleneko.app>`,
        text: [
          owner ? '有一筆已完成信箱驗證的開發者申請。請到管理台查看與審核。' : '貓罐子已收到你的開發者申請。審核通過後，會另寄 token 領取通知。',
          owner ? '應用名稱由申請人設定，核准時會直接沿用，日後換發也用此名稱。' : '請保留這封信。' + recoveryReminder,
          '', '申請資料',
          '申請編號｜' + id,
          '送出時間｜' + taipeiDateTime.format(submitted_at) + '（台灣時間）',
          '開發者或組織｜' + submission.partner,
          '聯絡人｜' + submission.contact_name,
          '聯絡信箱｜' + submission.contact_email,
          '應用名稱｜' + submission.service,
          ...(submission.website ? ['應用網址｜' + submission.website] : []),
          ...(submission.daily_estimate ? ['預估每日查詢量｜' + submission.daily_estimate + ' 副'] : []),
          '商用授權申請｜' + (submission.commercial ? '有' : '無'),
          '同意條款版本｜' + version,
          '', '預計用途', submission.purpose,
          ...(submission.commercial ? ['', '商用與資料使用說明', submission.commercial_details] : []),
          '', ...(owner ? ['前往開發者申請管理', reviewUrl] : ['若需更正申請資料，可回覆本信並附上申請編號。']),
          '', 'BottleNeko 開發者平台',
        ].join('\n'),
      })
    },
    async send(password, { id, to, service, claimUrl, docsUrl, expiresAt, commercialApproval, legalUrl, reissued }) {
      const deadline = taipeiDateTime.format(expiresAt)
      const approval = commercialApproval
      const permission = approval && !reissued ? [
        '', '貓罐子核准下列應用依書面範圍商用。',
        '核准對象為 ' + approval.partner + '，應用為「' + approval.service + '」。',
        ...(approval.website ? ['核准應用網址為 ' + approval.website] : []),
        '適用的核准用途如下。', approval.purpose,
        '本次核准可使用目前公開牌組 API 的格式 ' + (approval.formats ?? ['card']).join('、') + '。',
        '配額為每分鐘 ' + approval.minute_limit + ' 副、每日 ' + approval.day_limit + ' 副。',
        '授權自核准後起，至' + (approval.expires_at ? taipeiDateTime.format(approval.expires_at) + '（台灣時間）或串接提早結束為止。' : '串接結束為止。'),
        '資料保存依本次書面核准，未明訂保存時限當次處理。API 使用規範見下方連結。',
        legalUrl,
      ] : []
      return send(password, to, {
        subject: reissued ? 'BottleNeko API token 已換發' : 'BottleNeko 開發者申請已核准',
        messageId: `<developer-token-${id}-${hash(claimUrl).slice(0, 24)}@developers.bottleneko.app>`,
        text: [
          reissued ? 'BottleNeko 已為原申請換發 API token，舊 token 已失效。' : '你的 BottleNeko 開發者申請已核准。',
          '應用名稱｜' + service,
          '請保留這封信。' + recoveryReminder,
          ...permission, '',
          '請使用下方連結領取 API token。連結限用一次，有效至 '+deadline+'（台灣時間）。',
          claimUrl, '',
          '領取後請將開發者 token 存放在後端的密鑰設定，請勿放入公開網頁。', '',
          '開發者管理可查看應用、配額及到期時間，需要貓罐子登入時再自行啟用。',
          new URL('/developer', docsUrl).href, '',
          'API 文件提供串接說明及範例。',
          docsUrl, '', '若有疑問，歡迎直接回覆這封信。', 'BottleNeko 開發者平台',
        ].join('\n'),
      })
    },
  }
}
