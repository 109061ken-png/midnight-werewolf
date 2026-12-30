# 狼人殺：午夜審判

多人即時狼人殺遊戲專案，預計部署於 Cloudflare Workers + Durable Objects。

## 功能
- 6–12 人房間代碼加入
- 房主開始遊戲、角色私訊
- 狼人、預言家、女巫、村民
- 夜晚行動、白天投票、死亡談判桌
- WebRTC 點對點語音原型（玩家自行開啟麥克風）
- 手機與桌面瀏覽器介面

## 部署
1. 在 Cloudflare 建立帳號。
2. 安裝 Node.js 與 Wrangler CLI。
3. 在專案目錄執行 `npm install -D wrangler`。
4. 執行 `npx wrangler login`。
5. 執行 `npx wrangler deploy`。

## 注意
語音目前採 WebRTC mesh + 公開 STUN 作為原型；部分網路環境需要 TURN relay 才能連線。部署成功後仍須用不同網路、不同裝置實測語音與遊戲流程。Workers/Durable Objects 使用量依 Cloudflare 當期方案限制。
