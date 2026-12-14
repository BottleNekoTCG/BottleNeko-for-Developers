# 參與 BottleNeko 開發者平台

一般問題與功能建議可從 [開發者回饋](https://developers.bottleneko.app/feedback) 或 [GitHub Issues](https://github.com/BottleNekoTCG/BottleNeko-for-Developers/issues) 提出。回報安全問題請參考 [SECURITY.md](SECURITY.md)。

1. 使用 Node.js 24，執行 `npm ci` 與 `npm run dev`。本機會使用示範資料，可依 [README](README.md) 建立測試 token。
2. 提交變更前，執行 `npm run lint`、`npm test`、`npm run build`。修改介面或操作流程時，另外執行 `npm run test:browser`。
3. 變更對外 API 或 MCP 時，同一份 PR 請更新 [API 版本紀錄](README.md#api-發版流程)，列出既有串接需要採取的動作。
4. 在 PR 說明變更原因、驗證結果及資料移轉或相容性影響。畫面改動可附桌面與手機的截圖，請使用測試帳號與示範資料。
