import nodemailer from 'nodemailer'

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
    sendVerification: (password, { to, code }) => send(password, to, {
      subject: 'BottleNeko 開發者申請驗證碼',
      text: [
        '你的 BottleNeko 開發者申請驗證碼是 '+code+'。',
        '請回到申請表輸入驗證碼再送出。驗證碼 10 分鐘內有效。',
        '如果你沒有申請 BottleNeko 開發者 API，可以忽略這封信。',
      ].join('\n\n'),
    }),
    sendSubmission(password, { id, to, audience, submission, submitted_at, version, reviewUrl }) {
      const owner = audience === 'owner'
      return send(password, to, {
        subject: owner ? 'BottleNeko 開發者平台有新的申請' : 'BottleNeko 已收到你的開發者申請',
        messageId: `<developer-submission-${id}-${audience}@developers.bottleneko.app>`,
        text: [
          owner ? '有一筆已完成信箱驗證的開發者申請。請到管理台查看與審核。' : '貓罐子已收到你的開發者申請。審核通過後，會另寄 token 領取通知。',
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
    async send(password, { id, to, claimUrl, docsUrl, expiresAt, commercialApproval, legalUrl }) {
      const deadline = taipeiDateTime.format(expiresAt)
      const approval = commercialApproval
      const permission = approval ? [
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
        subject: 'BottleNeko 開發者申請已核准',
        messageId: `<developer-approval-${id}@developers.bottleneko.app>`,
        text: [
          '你的 BottleNeko 開發者申請已核准。', ...permission, '',
          '請使用下方連結領取 API token。連結限用一次，有效至 '+deadline+'（台灣時間）。',
          claimUrl, '',
          '領取後請將 token 存放在後端的密鑰設定，並使用它開啟 API 文件。',
          docsUrl, '', '若有疑問，歡迎直接回覆這封信。', 'BottleNeko 開發者平台',
        ].join('\n'),
      })
    },
  }
}
