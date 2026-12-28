# czkawka-cli

Czkawka CLI を **OpenClaw プラグイン** および **MCP (stdio) サーバー（Hermes Agent など各種 MCP クライアント対応）** として利用するための共通パッケージです。

## 提供ツール

- `czkawka_cli_plugin_status`: ランタイム/設定状態・有効な cache/config パス・最新成果物を表示
- `czkawka_cli_validate`: `czkawka_cli` / `ffmpeg` / `ffprobe` および書き込みパスの検証
- `czkawka_cli_cache_info`: キャッシュディレクトリとファイル一覧の確認
- `czkawka_cli_dup_hash_scan`: ハッシュによる完全重複スキャン（非破壊）
- `czkawka_cli_similar_video_scan`: 類似動画スキャン（非破壊・レビュー必須）
- `czkawka_cli_empty_folders_scan`: Windows の空フォルダを検出（非破壊・OpenClaw のみ）
- `czkawka_cli_empty_folders_recycle`: 確認済みの空フォルダだけを Windows のごみ箱へ移動（OpenClaw のみ）

## ビルド・検証

```bash
npm run build
npm run check
```

- `dist/index.js`: OpenClaw プラグインエントリ
- `dist/mcp.js`: MCP stdio サーバーエントリ

## OpenClaw での利用

従来通り `openclaw.plugin.json` / `dist/index.js` および `skills/czkawka-cli/SKILL.md` を読み込みます。

## Windows の空フォルダ

Czkawka CLI 12.0.1 と、WSL から実行できる Windows PowerShell が必要。`windowsCzkawkaCliPath` に Windows 版の exe を設定する。

1. `czkawka_cli_empty_folders_scan` に `directories` と、必要なら `excludedDirectories` を渡す。ドライブ文字付きの絶対パスと `/mnt/<drive>/…` が使える。検出のみで、ごみ箱には移さない。
2. `manifestPath` の JSON で `candidates` と `recyclableCandidates` を読む。空の検索起点自体が候補になることがあり、入れ子の候補は最上位にまとまる。除外先を含む親フォルダは対象にならない。
3. 所有者が対象を確認したら、`czkawka_cli_empty_folders_recycle` に `scanId`、一覧から選んだ `paths`、`confirm: true` を渡す。対象を再走査して一括削除するのではなく、選択したフォルダだけを直前に再確認してごみ箱に送る。ドライブ直下のルート、リパースポイントを通るパス、ファイルを含むフォルダは移動しない。
4. `results` のパス別結果を確認し、再スキャンする。複数指定では一部だけ成功することがある。

移動は Windows の対話セッションとローカル固定ドライブに限る。録画先など、同時にファイルが書き込まれる場所では使わない。ファイルや重複候補の削除、完全削除は扱わない。

### 空フォルダ機能の検証

`npm run check` の後、WSL で `CZKAWKA_WINDOWS_EXE` に exe の Windows パスを設定し、`node test/windows-empty-folders.mjs` を実行する。`C:\temp` に専用の試験フォルダを作り、試験対象だけをごみ箱へ移す。

## Hermes Agent での利用

### 1. MCP サーバー登録 (`~/.hermes/config.yaml`)

Linux / WSL の場合:

```yaml
mcp_servers:
  czkawka:
    command: "node"
    args:
      - "/path/to/czkawka-cli/dist/mcp.js"
    # 任意: 設定ファイルや環境変数で上書き可能
    # args:
    #   - "/path/to/czkawka-cli/dist/mcp.js"
    #   - "--config"
    #   - "/path/to/czkawka-config.json"
    # env:
    #   CZKAWKA_OUTPUT_ROOT: "/path/to/output"
    #   CZKAWKA_CACHE_PATH: "/path/to/cache"
    #   CZKAWKA_CONFIG_PATH: "/path/to/config"
```

Windows ネイティブの場合（WSL や `pwsh.exe` を経由せず直接 `czkawka_cli.exe` / `windows_czkawka_cli.exe` を実行します）:

```yaml
mcp_servers:
  czkawka:
    command: "node"
    args:
      - "C:/path/to/czkawka-cli/dist/mcp.js"
    # 任意: PATH に無い場合は明示指定
    # env:
    #   CZKAWKA_CLI_PATH: "C:/path/to/windows_czkawka_cli.exe"
    #   CZKAWKA_OUTPUT_ROOT: "C:/path/to/output"
```

Hermes Agent 上では `mcp_czkawka_czkawka_cli_validate` のように `mcp_<server>_<tool>` の名前で登録されます。

### 2. スキル配置 (`~/.hermes/skills/`)

```bash
# Linux / WSL
ln -s /path/to/czkawka-cli/skills/czkawka-cli ~/.hermes/skills/czkawka-cli
```

```powershell
# Windows (PowerShell)
Copy-Item -Recurse C:\path\to\czkawka-cli\skills\czkawka-cli "$HOME\.hermes\skills\czkawka-cli"
```

### MCP サーバーの設定方法

以下の優先順位で設定を読み込みます（後ろほど優先）:

1. `--config <path>` または `CZKAWKA_CLI_CONFIG_PATH`（JSON ファイル）
2. `CZKAWKA_CLI_CONFIG_JSON`（JSON 文字列）
3. 個別環境変数:
   - `CZKAWKA_CLI_PATH`, `CZKAWKA_WINDOWS_CLI_PATH`
   - `CZKAWKA_FFMPEG_PATH`, `CZKAWKA_FFPROBE_PATH`
   - `CZKAWKA_CACHE_PATH`, `CZKAWKA_CONFIG_PATH`, `CZKAWKA_OUTPUT_ROOT`
   - `CZKAWKA_DEFAULT_THREADS`, `CZKAWKA_DEFAULT_HASH_TYPE`
   - `CZKAWKA_DEFAULT_SIMILAR_VIDEO_TOLERANCE`, `CZKAWKA_DEFAULT_SIMILAR_VIDEO_SCAN_DURATION`
   - `CZKAWKA_DEFAULT_SIMILAR_VIDEO_SKIP_FORWARD_AMOUNT`, `CZKAWKA_DEFAULT_SIMILAR_VIDEO_CROP_DETECT`
