# Phase 4 検証環境

ポータル、対局フロント、ルールは1つのCloudFrontディストリビューションで配信します。ルールは `/rules/`、対局フロントの成果物は `/play/`、ポータルは `/` と招待URL `/r/{id}` で公開します。検証環境は `enable_custom_domains = false` で標準ドメインを使います。東京リージョンにリソースを作り、Lambda@Edgeはバージニア北部でバージョンを発行します。

## Phase 5 のサブドメイン

`play.builder-mahjong.click` は対局ポータルを表示し、`rule.builder-mahjong.click` は同じホストの `/rules/` にリダイレクトします。Phase 4 の CloudFront 標準 URL からも引き続き対局できます。ルートドメイン `builder-mahjong.click` は旧 CloudFront で稼働しており、別途移行します。

ACM 証明書は配信アカウントのバージニア北部で作成します。Route 53 アカウント `927289246506` の既存のパブリックホストゾーンに検証用 CNAME と配信用の A・AAAA エイリアスを作成します。検証用 CNAME は ACM の自動更新にも使います。

デプロイ済み環境では、通常の `AWS_PROFILE` に配信アカウントを指定します。以降のインフラ適用でも同じ設定を使うため、`terraform/phase4/phase5.auto.tfvars` に次を保存します。ここでは Route 53 側の CLI プロファイル名を `mahjong-dns` としています。

```hcl
enable_custom_domains = true
route53_profile       = "mahjong-dns"
```

既存の state に対して plan を確認してから apply します。Terraform は ACM の発行と CloudFront のデプロイを待ってから配信用レコードを作成します。2つの HTTPS URL、対局の開始と WebSocket 接続を確認します。

## 初回の作成

1. 対象のAWSプロファイルとアカウントを指定します。

   ```sh
   export AWS_PROFILE=mahjong
   export TF_VAR_aws_account_id=$(aws sts get-caller-identity --query Account --output text)
   ```

2. `identity/` でGitHubのOIDCプロバイダーと専用IAMロールを作ります。すでにプロバイダーが存在するアカウントでは、作成前に同じアドレスへimportします。

   ```sh
   terraform -chdir=terraform/phase4/identity init
   terraform -chdir=terraform/phase4/identity apply
   terraform -chdir=terraform/phase4/identity output -json github_environments
   ```

   GitHubの `phase4-game`、`phase4-rules`、`phase4-portal` 環境へ、それぞれの `AWS_ROLE_ARN` を登録します。Phase 4のデプロイ元は `codex/replace` に制限します。IAMロールのリソース権限は検証環境のTerraformが割り当てます。

3. `bootstrap/` でバージョニング付きの専用S3バケットを作り、本体はS3の `validation.tfstate` とS3ロックファイルを使います。identityとbootstrapのローカルstateはGitの外で保管します。

   ```sh
   terraform -chdir=terraform/phase4/bootstrap init
   terraform -chdir=terraform/phase4/bootstrap apply
   phase4_state_bucket=$(terraform -chdir=terraform/phase4/bootstrap output -raw state_bucket)
   terraform -chdir=terraform/phase4 init -backend-config="bucket=${phase4_state_bucket}"
   terraform -chdir=terraform/phase4 apply
   ```

4. Phase 3統合後、3つのワークフローでそれぞれを配布します。最初のゲーム配布は `controller-artifact.auto.tfvars.json` をActionsの成果物に出力します。これを `terraform/phase4/` に置いてもう一度applyすると、部屋APIと期限処理が有効になります。この変数ファイルはローカルのデプロイ入力として保管します。

## CI/CD

| GitHub Actions | GitHub環境 | 配布対象 |
| --- | --- | --- |
| Game | `phase4-game` | 対局フロント、部屋管理Lambda、MicroVMイメージ |
| Phase 4 Rules | `phase4-rules` | ルールサイト |
| Phase 4 Portal | `phase4-portal` | ポータル |

PRではビルド・テスト・Terraformの検証を行います。各デプロイジョブがOIDCを使い、配布先S3の自コンポーネント用プレフィックスにアクセスします。`workflow_dispatch` はワークフローがデフォルトブランチに登録された後に `codex/replace` を選んで実行します。それ以前は、`codex/replace` に次のメッセージのコミットを手動で送ると対応するワークフローを実行できます。いずれもコミットメッセージの全体が一致する場合に起動します。

- `Deploy Phase 4 game`
- `Deploy Phase 4 rules`
- `Deploy Phase 4 portal`
- `Rollback Phase 4 game`

`main` からのデプロイを始めるときは、各ワークフローを `main` に取り込み、3つのGitHub環境の **Deployment branches and tags** にブランチ `main` を追加します。同じ環境名とAWSロールを使います。

配布した成果物は `releases/<component>/<sha>/` に保存します。ゲームは `/mahjong/phase4/release` に、静的ビルドのSHA、MicroVMイメージバージョン、Lambda ZIPのS3 VersionIdを組にして記録します。ロールバックで直前の組を復元します。ポータルとルールは、手動実行時に復元するSHAを指定できます。

## 部屋の配信と停止

- `POST /api/rooms` と `GET /api/rooms/{id}` はキャッシュを無効にします。部屋管理LambdaはCloudFrontが付けた共有ヘッダーとPOSTのOriginを確認します。IP制限は `CloudFront-Viewer-Address` から計算し、ホスト判定には部屋パスに限定したCookieを使います。
- `/r/{id}/server/` のゲスト認証、ログアウト、Socket.IOは、Lambda@EdgeがDynamoDBのルーティング行を読み、その部屋のMicroVMへ転送します。ポート8080用の `X-aws-proxy-auth` はCloudFrontからMicroVMへの接続に付与します。
- 同時2部屋、集計日を日本時間とする1日12部屋、同一IPの直近10分で3回までをDynamoDBのトランザクションで制御します。開始待ち15分、終局後5分、最長60分を設定します。MicroVM起動は部屋IDを `clientToken` として再試行し、枠は停止確認後に解放します。
- ポータルの「すぐCPUと対局」で、部屋の作成から「あなた」対CPU 3人の配牌まで進みます。友だちを招待した部屋でも、ホストは待機画面で空席にCPUを入れられます。
- 牌譜は対局ブラウザの部屋別ローカルストレージに保存し、対局ページから閲覧・ダウンロードできます。終局時に未接続だった席は、部屋に再接続して牌譜を受け取れます。

## 実機で記録する項目

1. 標準URL経由でゲストログインし、Socket.IOがWebSocketへアップグレードすることを確認する。失敗時はCloudFrontの接続、MicroVMのオリジン認証、Socket.IOのハンドシェイクを順に切り分ける。
2. 作成前のMicroVMが0台で、部屋を作成すると1台になることを確認する。4席で対局を完走し、再接続と牌譜の保存、別の部屋との並行対局、終局5分後の停止を確認する。
3. 部屋作成の連打、起動失敗、開始待ち期限、同時・日次・IP上限を確認する。上限到達後も対局と再接続が可能であることを確かめる。
4. Gameのワークフローで再配布し、新しい部屋が新バージョンを使うことと、直前のビルドへ戻せることを確認する。

MicroVMで経路が成立しない場合は、API Gateway WebSocket APIを比較します。MicroVMでは既存のSocket.IOサーバーが接続と卓状態を持ちます。API Gatewayでは接続IDとルートを使う通信アダプター、およびLambda呼び出しをまたぐ卓状態の永続化が必要です。採否は実機確認後に記録します。
