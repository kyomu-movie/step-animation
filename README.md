# Step Animation

日本語の台本をチャットで受け取り、1枚の図解から段階表示アニメーションを作るCodexプラグインです。画像・構成・動画・再利用ルールの4段階で確認し、承認済みの成果だけをGitHubのオーナーレビューへ送ります。

## 使用するツール

基本構成は「Codexのネイティブ画像生成／画像編集 + このリポジトリのRemotion専用レンダラー」です。最終動画の生成にはRemotionだけを使用します。

| ツール | 方針 |
| --- | --- |
| Codexネイティブ画像生成 | 図解の新規作成に使用 |
| チャットでの画像編集 | 通常の修正に使用 |
| Adobe連携 | 利用可能で、利用者が希望する修正時のみ使用 |
| Remotion | 構造化したレイヤーのアニメーションと最終レンダーに使用 |
| HyperFrames | 使用しない。専用レンダラーと役割が重複するため |
| InVideo | 使用しない。承認済み図解を直接動かすため |
| Whimsical | 使用しない。画像生成と構造抽出を別サービスへ往復させないため |

## 制作フロー

1. チャットの台本から図解を1回の初期生成で作り、**画像OK**を受け取ります。
2. 要素と動きを構成し、完成図・分解一覧・矢印プレビューを表示してから**構成OK**を受け取ります。
3. 1920×1080のMP4をレンダリング・検証し、**動画OK**を受け取ります。
4. 固有情報を除いた再利用ルールを提示し、**ルールOK**を受け取ります。
5. 公開可能な成果だけをready-for-reviewのPull Requestとして提出します。

修正が入った場合は影響する最初の段階へ戻り、OKを取り直します。

## セットアップ

Node.js 22以上、Git、Git LFS、GitHub CLIが必要です。推奨セットアップは依存関係、LFS上の共有見本、Codexプラグインをまとめて準備します。

```powershell
git clone https://github.com/kyomu-movie/step-animation.git
Set-Location step-animation
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup.ps1
```

新しいCodexタスクで `$create-step-animation` を指定し、台本を貼り付けて開始します。

## 公開とプライバシー

`export/` と `private/` はGit管理外です。`items/黒板.png` は必須背景、`reference/` はレイアウト選択用の共有見本として追跡しますが、生成時に読む見本は近いものを最大2点に限定します。

動画は無音・1920×1080・30fps・16秒固定です。10秒までに完成し、16秒まで完成図を保持します。PNGフレームからProRes 4444（10bit以上）の中間映像を作り、H.264 High／Level 4.2、YUV 4:2:0、約12Mbps、BT.709 limited、fast-startへ一度だけ圧縮します。

PRに含める制作成果は次だけです。

- `review-packages/<id>-<GitHubユーザー名>/<id>.mp4`
- 同フォルダーの `animation-summary.json` と `review-request.md`
- `learning_rule/approved/<id>-<GitHubユーザー名>.md`
- `learning_rule/successes/<id>-<GitHubユーザー名>.json`

MP4はGit LFSで保存します。台本、生成画像、抽出した文言、非公開の参照資料は公開しません。ルール提案は、`@kyomu-movie` が `main` へマージした時点で初めて有効になります。

## 主なコマンド

```powershell
npm run codex:new
npm run codex:prepare-image -- --project <id> --source <image-path>
npm run codex:validate -- --project <id> --approve image
# structure.json と animation.json を作成・更新
npm run codex:extract-layers -- --project <id>
npm run codex:validate -- --project <id>
npm run codex:validate -- --project <id> --approve structure
npm run codex:render -- --project <id>
npm run codex:validate -- --project <id> --approve video
npm run codex:validate -- --project <id> --rule-ready
npm run codex:validate -- --project <id> --approve rule
npm run codex:prepare-review -- <id>
npm run codex:open-pr -- <id>
npm run codex:sync-approval -- <id>
```

`codex:render` はレンダーと動画仕様検証をまとめて実行します。既存ファイルを単独で再検査したい場合だけ `npm run codex:verify -- --project <id>` を使います。`codex:prepare-review` は保存済みの4承認と現在版のハッシュを確認してから公開用ファイルを作ります。`codex:open-pr` は許可されたファイルだけをコミットし、`kyomu-movie/step-animation` の `main` に対するready PRを開きます。
