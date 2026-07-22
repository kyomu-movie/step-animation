param(
  [switch]$SkipPluginInstall
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot

function Require-Command([string]$name, [string]$hint) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    throw "$name が見つかりません。$hint"
  }
}

function Invoke-Native([string]$program, [string[]]$arguments, [string]$label) {
  & $program @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$label に失敗しました（終了コード: $LASTEXITCODE）。"
  }
}

Require-Command "node" "Node.js 22 以上をインストールしてください。"
Require-Command "npm.cmd" "Node.js 22 以上をインストールしてください。"
Require-Command "git" "Git for Windows をインストールしてください。"
Require-Command "git-lfs" "Git LFS をインストールしてください。"
Require-Command "gh" "GitHub CLI をインストールしてください。オーナー承認PRの送信に必要です。"

$nodeMajor = [int]((& node --version).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 22) {
  throw "Node.js 22 以上が必要です。現在: $(& node --version)"
}

Push-Location $repoRoot
try {
  Invoke-Native "gh" @("auth", "status", "--hostname", "github.com") "GitHub認証の確認。先に gh auth login -h github.com を実行してください"

  $profileJson = & gh api user
  if ($LASTEXITCODE -ne 0) {
    throw "GitHubプロフィールを取得できません。gh auth login -h github.com を実行してください。"
  }
  $profile = $profileJson | ConvertFrom-Json
  if (-not (& git config --get user.name)) {
    Invoke-Native "git" @("config", "user.name", [string]$profile.login) "リポジトリ用Gitユーザー名の設定"
  }
  if (-not (& git config --get user.email)) {
    $noreply = "$($profile.id)+$($profile.login)@users.noreply.github.com"
    Invoke-Native "git" @("config", "user.email", $noreply) "リポジトリ用Gitメールの設定"
  }

  Invoke-Native "git" @("lfs", "install") "Git LFSの初期化"
  Invoke-Native "git" @("lfs", "pull") "共有見本の取得"
  Invoke-Native "npm.cmd" @("ci") "依存関係のインストール"

  if (-not $SkipPluginInstall) {
    Require-Command "codex" "Codexをインストールするか、-SkipPluginInstall を指定してください。"
    Invoke-Native "codex" @("plugin", "marketplace", "add", "kyomu-movie/step-animation", "--ref", "main") "Codex Marketplaceの追加"
    Invoke-Native "codex" @("plugin", "add", "step-animation@kyomu-movie") "Step Animationプラグインの追加"
  }
} finally {
  Pop-Location
}

Write-Host "セットアップが完了しました。Codexで新しいタスクを開始してください。"
