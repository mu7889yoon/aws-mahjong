# AWS麻雀 v2.0.1 ローカル対局

AWS麻雀 v2.0.1 のルールで、電脳麻将のブラウザ対局をローカルで動かす構成です。Node.js 22.12 以上が必要です。

```sh
git submodule update --init --recursive
cd game
npm run prepare:upstream
npm ci
npm test
npm run build
npm start
```

[http://localhost:4615/netplay.html](http://localhost:4615/netplay.html) を開きます。4人で異なるプレーヤー名を登録し、同じルーム番号を入力します。1台で確認する場合は、Cookieを共有しない4つのブラウザプロファイルを利用してください。ルームを作った人が **AWS麻雀 v2.0.1** を選択して開始します。ポートは `PORT` 環境変数で指定できます。

- `npm test` はAWS麻雀の役・点数・局進行に加え、電脳麻将の既存テストも実行します。
- [公開ルール v2.0.1](https://mu7889yoon.github.io/aws-mahjong/v2.0.1/) に従います。役一覧は [公開ルールと同じJSON](../site/src/content/versions/v2.0.1/yaku.json) を `npm run prepare:upstream` でコアに同梱します。公開仕様に記載のないフリテンや特殊カンの入力方法は、[現行版の実装](https://github.com/mu7889yoon/riichi_advanced/tree/aws-mahjong) を参照しています。0点和了の際は積み棒による加点を行わず、供託は次の和了へ持ち越します。
- ローカルとCIの `npm run build` は、Gitで管理する `game/assets/tiles/` の牌面34種を配布物へコピーします。裏面とライセンスは固定した電脳麻将の上流から同梱します。

### AWS牌の画像を更新する

牌の定義や生成処理を変更したときは、リポジトリのルートで次を実行します。更新には `curl` と `unzip` が必要です。必要なAWS Architecture Iconsがローカルになければ、固定版の公式アーカイブを取得してから `--denshi` で生成します。更新された `game/assets/tiles/*.gif` をコミットしてください。

```sh
npm ci
npm --prefix game run tiles:refresh
```

### 固定牌山で4席を確認する

`npm run build` の後、リポジトリのルートで下記の検証用サーバーを起動します。通常起動には固定牌山が入りません。

```sh
PORT=4616 node -r ./game/scripts/browser-wall.cjs ./game/scripts/start.cjs --nowait
```

別のターミナルで Playwright CLI を実行します。CI/CDカン・AWS役でのロン・符なし精算・東4局での終了・全席の終了通知を確認できます。

```sh
playwright-cli -s=aws-mahjong open http://127.0.0.1:4616/netplay.html
playwright-cli -s=aws-mahjong run-code --filename game/scripts/verify-seats.cjs
playwright-cli -s=aws-mahjong close
```

## 上流コードと差分

電脳麻将の原版は `game/upstream/` のGitサブモジュールで参照します。親リポジトリのコミットが参照先を固定します。AWS麻雀の追加コードとテストは `game/overlay/`、上流ファイルへの変更は `game/patches/aws-mahjong.patch` でレビューできます。

`npm run prepare:upstream` は上流の固定コミットを `game/.build/` に展開し、差分と追加ファイルを反映します。サブモジュール内は元の状態のままです。サブモジュールの固定先、パッチ、追加ファイルを更新したときはもう一度このコマンドを実行します。

## クレジット

対局基盤と画面には、Satoshi Kobayashi 氏の [電脳麻将](https://kobalab.net/majiang/about.html) を使用しています。以下の上流ソースに由来します。各原版の著作権表示とMITライセンスはそれぞれの `LICENSE` およびビルド成果物の `/licenses/` に収録しています。

| 上流 | 基準コミット・バージョン |
| --- | --- |
| [majiang-core](https://github.com/kobalab/majiang-core) | [`7e96429`](https://github.com/kobalab/majiang-core/tree/7e964296dd8eb5ff5a32f8182acdc6a0c2a81cbb) |
| [majiang-ui](https://github.com/kobalab/majiang-ui) | [`fd81f49`](https://github.com/kobalab/majiang-ui/tree/fd81f4903b29b61af0443e2440b1f22416208b5b) |
| [Majiang](https://github.com/kobalab/Majiang) | [`bc4fc6a`](https://github.com/kobalab/Majiang/tree/bc4fc6a14b340daa811a8c2079aaed4ae4cc5ce5) |
| [majiang-server](https://github.com/kobalab/majiang-server) | npm `1.9.0` |
