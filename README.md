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

1. チャットの台本から画像生成前の `image-plan.json` を作り、タイトル・文字・アイコン・余白・動きを自動検査します。
2. 画像生成ではアイコン／ピクトグラムだけを作り、指定フォントの文字と矢印をJSONから正確に合成してから**画像OK**を受け取ります。
3. JSONから要素を分解し、完成図・分解一覧・矢印がある場合はそのプレビューを表示してから**構成OK**を受け取ります。
4. 1920×1080のMP4をレンダリング・検証し、**動画OK**を受け取ります。
5. 固有情報を除いた再利用ルールを提示し、**ルールOK**を受け取ります。
6. 公開可能な成果だけをready-for-reviewのPull Requestとして提出します。

修正が入った場合は影響する最初の段階へ戻り、OKを取り直します。

## 図解の基本ルール

- 基本色は白 `#f9f9f9` とチョークレッド `#CF6767`。レッドをメインのアクセントにします。
- チョークブルー `#68a9cf` は補助色、チョークイエロー `#FFCE1F` は必要な場合だけ使います。
- 人物は写真や似顔絵ではなく、必ずシンプルなピクトグラムで表現します。
- 比較・並列図では矢印を使いません。フロー図では方向を示す矢印、循環図では円環状の矢印を使います。
- メイン文字はNoto Sans JP Black（900）、補助文字はNoto Sans JP Bold（700）で描画します。
- タイトルの標準字間は文字サイズの約8%、補助文字は約4%、標準行間は1.35です。文字がボックスへ収まらない場合や他要素と重なる場合は画像生成前に停止します。
- 対応するアイコンと文字は同じ `syncGroup` で管理し、同じ開始時刻・終了時刻でフェードインします。

## セットアップ

Node.js 22以上、Git、Git LFS、GitHub CLIが必要です。推奨セットアップは依存関係、LFS上の共有見本、Codexプラグインをまとめて準備します。

```powershell
git clone https://github.com/kyomu-movie/step-animation.git
Set-Location step-animation
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup.ps1
```

新しいCodexタスクで `$step-video` と台本を送るだけで開始します。
## チームの承認済みルール同期

`npm run codex:new` は開始前にGitHub `main` のコミットIDだけを確認します。前回と同じ場合はユーザーごとのCodexキャッシュを使い、ルール本文を再取得しません。更新がある場合だけ `learning_rule/approved/` と `learning_rule/successes/` の新しいスナップショットを取得し、使用したコミットID・取得日時をプロジェクトの `project.json` に記録します。

GitHub `main` の確認自体が通信不能な場合は、過去に取得済みの承認済みキャッシュで続行し、そのことを出力します。初回取得前でキャッシュがない場合、または更新済みの `main` を検知したのに新しいスナップショットを取得できない場合は、新規プロジェクトを作らずに停止します。候補ルールやローカル未承認の編集は生成に使用しません。ルールだけの更新ではプラグイン再導入は不要です。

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
npm run codex:new -- --plugin-version <installed-plugin-version>
# 承認済みルールだけを手動で確認・同期したい場合
npm run codex:sync-rules
# image-plan.jsonを作成・更新
npm run codex:validate-plan -- --project <id>
npm run codex:prepare-image -- --project <id> --source <image-path>
npm run codex:validate -- --project <id> --approve image
# structure.json と animation.json はimage-plan.jsonから自動生成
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
