Czkawka を Openclawで使うプラグイン
## Windows の空フォルダ

Czkawka CLI 12.0.1 と、WSL から実行できる Windows PowerShell が必要。`windowsCzkawkaCliPath` に Windows 版の exe を設定する。

1. `czkawka_cli_empty_folders_scan` に `directories` と、必要なら `excludedDirectories` を渡す。ドライブ文字付きの絶対パスと `/mnt/<drive>/…` が使える。検出のみで、ごみ箱には移さない。
2. `manifestPath` の JSON で `candidates` と `recyclableCandidates` を読む。空の検索起点自体が候補になることがあり、入れ子の候補は最上位にまとまる。除外先を含む親フォルダは対象にならない。
3. 所有者が対象を確認したら、`czkawka_cli_empty_folders_recycle` に `scanId`、一覧から選んだ `paths`、`confirm: true` を渡す。対象を再走査して一括削除するのではなく、選択したフォルダだけを直前に再確認してごみ箱に送る。ドライブ直下のルート、リパースポイントを通るパス、ファイルを含むフォルダは移動しない。
4. `results` のパス別結果を確認し、再スキャンする。複数指定では一部だけ成功することがある。

移動は Windows の対話セッションとローカル固定ドライブに限る。録画先など、同時にファイルが書き込まれる場所では使わない。ファイルや重複候補の削除、完全削除は扱わない。

### 検証

`npm run check` の後、WSL で `CZKAWKA_WINDOWS_EXE` に exe の Windows パスを設定し、`node test/windows-empty-folders.mjs` を実行する。`C:\temp` に専用の試験フォルダを作り、試験対象だけをごみ箱へ移す。
