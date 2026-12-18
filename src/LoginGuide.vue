<script setup>
import { t, Message } from './i18n.js'
import { computed } from 'vue'
import { ArrowRight, CircleCheck, Globe } from '@lucide/vue'
import GuideCode from './GuideCode.vue'
import { sdkPage } from './sdk-example.js'

const props = defineProps({ topic: { type: String, required: true }, unlocked: { type: Object, required: true } })
const sdkExample = computed(() => sdkPage(props.unlocked.origin, props.unlocked.oauthPopupClientId))
const sampleGuide = 'https://github.com/BottleNekoTCG/BottleNeko-for-Developers/tree/main/examples/bottleneko-login'
const sampleHtml = 'https://raw.githubusercontent.com/BottleNekoTCG/BottleNeko-for-Developers/main/examples/bottleneko-login/index.html'
const issuer = props.unlocked.issuer || 'https://auth.bottleneko.app'
const callback = props.unlocked.oauthRedirectUri || 'https://example.com/login/bottleneko/callback'
const authorize = computed(() => ([
  'GET ' + issuer + '/oauth/authorize',
  '  response_type=code',
  '  scope=openid',
  '  client_id=' + (props.unlocked.oauthClientId || 'YOUR_OIDC_CLIENT_ID'),
  '  redirect_uri=' + callback,
  t('  state=<一次性隨機值>'),
  t('  nonce=<一次性隨機值>'),
  '  code_challenge=<BASE64URL(SHA256(verifier))>',
  '  code_challenge_method=S256',
].join('\n')))
const exchange = computed(() => ([
  'POST ' + issuer + '/oauth/token',
  t('Authorization: Basic <BASE64(client_id:開發者 token)>'),
  'Content-Type: application/x-www-form-urlencoded',
  '',
  'grant_type=authorization_code',
  t('code=<回呼收到的授權碼>'),
  'redirect_uri=' + callback,
  t('code_verifier=<最初儲存的 verifier>'),
].join('\n')))
const originCheck = computed(() => {
  const registered = props.unlocked.oauthPopupOrigin
  return registered
    ? 'const registered = ' + JSON.stringify(registered) + '\nconsole.log(location.origin, location.origin === registered)'
    : 'console.log(location.origin)'
})
const pageExample = computed(() => ({
  decks: [{ code: 'DEMO2026', title: t('練習用牌組'), visibility: 'private', updatedAt: '2026-12-17T02:00:00.000Z' }],
  nextCursor: null,
}))
const pageRequest = computed(() => ([
  'async function getDeckPage(accessToken, cursor = null) {',
  '  const url = new URL("' + props.unlocked.origin + '/api/ws/me/decks")',
  '  url.searchParams.set("limit", "50")',
  '  if (cursor) url.searchParams.set("cursor", cursor)',
  '  const response = await fetch(url, {',
  '    headers: { Authorization: "Bearer " + accessToken },',
  '    cache: "no-store"',
  '  })',
  '  if (!response.ok) throw new Error("HTTP " + response.status)',
  '  return response.json()',
  '}',
  '',
  t('// 放在登入按鈕的非同步事件中，沿用 SDK 範例的 bn。'),
  'const { accessToken } = await bn.login()',
  'const { decks, nextCursor } = await getDeckPage(accessToken)',
  t('// 有下一頁時，按下「下一頁」再呼叫 getDeckPage(accessToken, nextCursor)。'),
].join('\n')))
</script>

<template>
  <section v-if="topic === 'local'" id="local">
    <h2>{{ t('本機開發') }}</h2>
    <h3>{{ t('先離線試看牌組列表') }}</h3>
    <p><Message text="從{0}取得單檔網頁，或將{1}另存為 {2}。直接開啟檔案，按「載入示範牌組」即可查看兩副虛構牌組，無須設定憑證，也不會扣配額。"><a :href="sampleGuide" target="_blank" rel="noopener noreferrer">{{ t('GitHub 登入範例') }}</a><a :href="sampleHtml" target="_blank" rel="noopener noreferrer">{{ t('原始 HTML') }}</a><code>index.html</code></Message></p>
    <h3>{{ t('只測公開牌組') }}</h3>
    <p><Message text="可以直接在本機執行。先{0}，再用{1}中的 cURL、Node.js 或 Python 範例連到 API。開發者 token 留在本機後端，不需要登記 localhost。"><a href="#auth">{{ t('設定環境變數') }}</a><a href="#queryWsDeck">{{ t('查詢牌組') }}</a></Message></p>
    <h3>{{ t('測試登入彈窗') }}</h3>
    <p class="guide-note"><Message text="目前正式 SDK 只接受已登記的 HTTPS 網站。從 {0}、{1} 或未登記的連接埠開啟網頁，都無法登入。目前每個應用只有一個網站來源，尚無獨立的測試 clientId。"><code>http://localhost:5173</code><code>file://</code></Message></p>
    <ol class="manual-steps">
      <li><Message text="若已綁定正式網站，建議把測試頁放在該網站的受控路徑，例如 {0}。使用相同來源即可沿用 clientId。"><code>/test/login.html</code></Message></li>
      <li><Message text="若應用只供本機開發，可登記固定的 HTTPS 來源，例如 {0}。伺服器要使用瀏覽器信任的本機憑證。請勿略過憑證警告，也不要把正式網站改綁到 localhost。"><code>https://localhost:5173</code></Message></li>
      <li><Message text="用瀏覽器打開放置按鈕的測試頁。在該頁的開發人員工具選擇 Console，執行下方指令，核對通訊協定、主機及連接埠。{0} 與 {1} 是不同來源。"><code>localhost</code><code>127.0.0.1</code></Message></li>
    </ol>
    <GuideCode :examples="{ [t('瀏覽器主控台')]: originCheck }" />
    <p v-if="unlocked.oauthPopupOrigin"><Message text="主控台顯示 {0} 才代表來源符合。目前登記來源為 {1}。改綁網站會使既有授權失效，原網站也會停止接受新登入。"><code>true</code><code>{{ unlocked.oauthPopupOrigin }}</code></Message></p>
    <p v-else>{{ t('首次登記前請先決定日後的正式網站。若先登記本機 HTTPS，改綁正式網域需要管理員協助，並須更新前端 clientId。') }}</p>
    <p><Message text="確認來源後，依{0}測試同意、取消及撤銷。測試會使用真實資料及配額，請使用自己的帳號。"><a href="#bottleneko-sdk">{{ t('瀏覽器 SDK 教學') }}</a></Message></p>
  </section>
  <section v-else-if="topic === 'bottleneko-sdk'" id="bottleneko-sdk">
    <h2>{{ t('使用貓罐子登入 · 瀏覽器 SDK') }}</h2>
    <p class="guide-note"><Message text="{0} · {1}{2}另存為 {3} 可先離線試看。要實際登入，請將 {4} 換成自己的公開 clientId，再放到已登記的 HTTPS 網站。請勿將 token 寫入網頁。"><a :href="sampleGuide" target="_blank" rel="noopener noreferrer">{{ t('GitHub 登入範例') }}</a><a :href="sampleHtml" target="_blank" rel="noopener noreferrer">{{ t('原始 HTML') }}</a><br><code>index.html</code><code>YOUR_SDK_CLIENT_ID</code></Message></p>
    <p><Message text="讓訪客在你的網頁按下按鈕、登入貓罐子，再選取自己的 WS 牌組。若只需辨識訪客身分並維持網站登入，請看{0}。"><a href="#bottleneko-sign-in">{{ t('後端身分驗證') }}</a></Message></p>
    <p v-if="!unlocked.issuer || unlocked.popupEnabled === false" class="guide-note">{{ t('此環境尚未開放瀏覽器 SDK 與個人牌組列表。') }}</p>
    <h3>{{ t('1. 確認網站來源') }}</h3>
    <div v-if="unlocked.oauthPopupClientId" class="guide-note registered">
      <b><CircleCheck :size="17" /> {{ t('已登記') }} {{ unlocked.oauthPopupOrigin }}</b>
      <p><Message text="公開 clientId {0}"><code>{{ unlocked.oauthPopupClientId }}</code></Message></p>
    </div>
    <template v-else>
      <p><Message text="在開發者管理的「貓罐子登入」填入你控制的 HTTPS 來源。假設按鈕放在 {0}，只填 {1}。首次送出即啟用，變更需聯絡管理員。"><code>https://shop.example.com/decks</code><code>https://shop.example.com</code></Message></p>
      <a class="button primary" href="/developer">{{ t('前往開發者管理') }} <ArrowRight :size="15" /></a>
    </template>
    <p><Message text="在本機開發？請先閱讀{0}，避免佔用正式網站的登記位置。"><a href="#local">{{ t('localhost 的測試條件') }}</a></Message></p>
    <h3>{{ t('2. 在網站加入登入按鈕') }}</h3>
    <p><Message text="載入 {0}，以公開的 SDK clientId 建立 {1}。在按鈕的點擊事件中直接呼叫 {2}。請勿填入開發者 token 或後端 OIDC 的 client_id。"><code>{{ unlocked.origin }}/sdk.js</code><code>BottleNeko</code><code>await bn.login()</code></Message></p>
    <template v-if="unlocked.oauthPopupClientId">
      <p><Message text="下方完整 HTML 已填入你的 clientId。複製後存成 {0}，放到已登記網站，在瀏覽器開啟該網頁。"><code>index.html</code></Message></p>
      <GuideCode label="SDK" :examples="{ 'index.html': sdkExample }" />
    </template>
    <p v-else class="guide-note">{{ t('完成登記後，從管理頁按「開啟 API 文件」，回到本篇即可複製已填入 clientId 的完整 HTML 範例。') }}</p>
    <h3>{{ t('3. 取得授權與列表') }}</h3>
    <ol class="manual-steps">
      <li>{{ t('訪客按下「使用貓罐子登入」。主站會顯示帳號、應用、網站及要求的權限。') }}</li>
      <li><Message text="訪客同意後彈窗會關閉。{0} 回傳 {1}、有效秒數 {2} 和 {3}（{4}）。"><code>login()</code><code>accessToken</code><code>expiresIn</code><code>scope</code><code>decks.read</code></Message></li>
      <li><Message text="在同一個 SDK 實例呼叫 {0}。SDK 會帶入授權、自動翻頁，最後回傳{1}。"><code>await bn.getMyDecks()</code><a href="#my-decks">{{ t('牌組摘要陣列') }}</a></Message></li>
    </ol>
    <p>{{ t('授權最長 15 分鐘。只在記憶體使用憑證，不要寫入網址、日誌或瀏覽器儲存空間。') }}</p>
    <h3>{{ t('4. 驗收三種操作') }}</h3>
    <dl class="guide-list">
      <dt>{{ t('同意') }}</dt><dd>{{ t('確認總數及每副的公開狀態，沒有牌組時顯示 0 副。') }}</dd>
      <dt>{{ t('取消或關閉') }}</dt><dd>{{ t('回到原頁，清除上一位使用者的列表，保留重試按鈕。') }}</dd>
      <dt>{{ t('撤銷') }}</dt><dd><Message text="在主站的{0}撤銷列表授權。舊憑證再次查詢應失敗。已顯示的資料須由你的網站清除。"><a href="https://bottleneko.app/developer/authorize/" target="_blank" rel="noopener">{{ t('已連結的應用') }}</a></Message></dd>
    </dl>
    <p><Message text="若彈窗未開啟或無法回到原頁，請參考{0}。"><a href="#errors">{{ t('SDK 錯誤排查') }}</a></Message></p>
  </section>
  <section v-else-if="topic === 'my-decks'" id="my-decks">
    <div class="endpoint"><span class="method">GET</span><code>/api/ws/me/decks</code></div>
    <h2>{{ t('我的牌組列表') }}</h2>
    <p>{{ t('只回傳已授權帳號仍上架的公開與私人 WS 牌組摘要。不能指定其他人的 UID、查詢私人牌組卡片內容或編輯牌組。') }}</p>
    <p class="guide-note"><Message text="先完成{0}。開發者 token 和僅有 {1} 權限的憑證都不能呼叫此 API。"><a href="#bottleneko-sdk">{{ t('瀏覽器 SDK 登入') }}</a><code>openid</code></Message></p>
    <h3>{{ t('一次取得全部') }}</h3>
    <p><Message text="使用 {0}。SDK 每頁讀取 100 筆，自動合併為陣列。任一頁失敗會回報錯誤，不會回傳部分結果。"><code>const decks = await bn.getMyDecks()</code></Message></p>
    <h3>{{ t('按需分頁') }}</h3>
    <p><Message text="若畫面只顯示一頁，用下方函式自行管理分頁。若已經完成登入，請沿用這次取得的 accessToken，避免再次彈出授權視窗。{0} 來自 {1}。第一頁把 {2} 設為 {3}，後續傳入前一頁的 {4}。只能沿用同一把 token。"><code>accessToken</code><code>login()</code><code>cursor</code><code>null</code><code>nextCursor</code></Message></p>
    <GuideCode :examples="{ JavaScript: pageRequest }" :label="t('列表請求')" />
    <p><Message text="{0} 預設 50，可填 1–100。每頁扣 1 次配額，空頁也會計入。{1} 為 {2} 時停止。"><code>limit</code><code>nextCursor</code><code>null</code></Message></p>
    <h3>{{ t('單頁回應範例') }}</h3>
    <GuideCode :examples="{ JSON: JSON.stringify(pageExample, null, 2) }" :label="t('我的牌組列表回應')" />
    <p><Message text="{0} 或 {1} 可能為 {2}。{3} 為 {4} 或 {5}，未明確公開視為私人。{6} 是 ISO 8601 時間。"><code>code</code><code>title</code><code>null</code><code>visibility</code><code>public</code><code>private</code><code>updatedAt</code></Message></p>
  </section>
  <section v-else id="bottleneko-sign-in">
    <h2>{{ t('後端身分驗證 · OpenID Connect') }}</h2>
    <p><Message text="用貓罐子帳號在你的網站建立登入工作階段。這個流程的 {0} 只辨識身分。需要讀取牌組時，請另走{1}。"><code>openid</code><a href="#bottleneko-sdk">{{ t('瀏覽器 SDK 授權') }}</a></Message></p>
    <p v-if="!unlocked.issuer" class="guide-note">{{ t('此環境尚未開放後端登入。以下為正式站的參數說明。') }}</p>
    <h3>{{ t('1. 登記回呼與發行者') }}</h3>
    <p v-if="unlocked.oauthClientId"><Message text="client_id 為 {0}，回呼網址為 {1}。"><code>{{ unlocked.oauthClientId }}</code><code>{{ callback }}</code></Message></p>
    <p v-else><Message text="向管理員登記後端的完整 HTTPS 回呼網址，例如 {0}，取得專用的 OIDC client_id。"><code>{{ callback }}</code></Message></p>
    <p><Globe :size="15" /> {{ t('發行者') }} <code>{{ issuer }}</code>{{ t('。從') }}<a :href="issuer + '/.well-known/openid-configuration'" target="_blank" rel="noopener">Discovery</a>{{ t('載入授權、交換及公鑰端點。將開發者 token 作為 client secret 留在後端。') }}</p>
    <h3>{{ t('2. 從後端發起授權') }}</h3>
    <p>{{ t('使用支援 Authorization Code 與 PKCE S256 的 OIDC 函式庫。為本次登入分別產生隨機的 state、nonce 和 verifier，可各使用 32 個隨機位元組做無填充 Base64URL 編碼。綁定原瀏覽器的後端工作階段，再引導瀏覽器前往授權頁。') }}</p>
    <p>{{ t('以下是參數對照。GET 參數須編碼到網址查詢字串中，請勿把 verifier 或 client secret 放進網址。') }}</p>
    <GuideCode :examples="{ [t('授權參數')]: authorize }" />
    <h3>{{ t('3. 驗證回呼並交換授權碼') }}</h3>
    <p><Message text="回呼時一次性核對並消耗 state。不符就停止。收到 {0} 表示訪客取消。取得 code 後，盡快（最長 3 分鐘）由後端以 HTTP Basic 交換，表單欄位須 URL 編碼。"><code>access_denied</code></Message></p>
    <GuideCode :examples="{ [t('交換參數')]: exchange }" />
    <h3>{{ t('4. 建立登入狀態') }}</h3>
    <p><Message text="使用函式庫和發行者公鑰驗證 {0} 的簽章、iss、aud、有效期及原始 nonce。通過後以 {1} 與 {2} 對應站內帳號，再建立自己的工作階段。Access token 最長有效 15 分鐘，留在後端。"><code>id_token</code><code>iss</code><code>sub</code></Message></p>
    <p><Message text="授權碼過期或交換結果不確定時，請重新開始登入。參考{0}與{1}。"><a href="https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation" target="_blank" rel="noopener">{{ t('ID token 驗證規範') }}</a><a href="https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1" target="_blank" rel="noopener">{{ t('OAuth 安全建議') }}</a></Message></p>
  </section>
</template>
