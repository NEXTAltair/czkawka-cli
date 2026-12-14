# czkawka-cli

Czkawka CLI を **OpenClaw プラグイン** および **MCP (stdio) サーバー（Hermes Agent など各種 MCP クライアント対応）** として利用するための共通パッケージです。

## 提供ツール

- `czkawka_cli_plugin_status`: ランタイム/設定状態・有効な cache/config パス・最新成果物を表示
- `czkawka_cli_validate`: `czkawka_cli` / `ffmpeg` / `ffprobe` および書き込みパスの検証
- `czkawka_cli_cache_info`: キャッシュディレクトリとファイル一覧の確認
- `czkawka_cli_dup_hash_scan`: ハッシュによる完全重複スキャン（非破壊）
- `czkawka_cli_similar_video_scan`: 類似動画スキャン（非破壊・レビュー必須）

## ビルド・検証

```bash
npm run build
npm run check
```

- `dist/index.js`: OpenClaw プラグインエントリ
- `dist/mcp.js`: MCP stdio サーバーエントリ

## OpenClaw での利用

従来通り `openclaw.plugin.json` / `dist/index.js` および `skills/czkawka-cli/SKILL.md` を読み込みます。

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
