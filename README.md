# Bluesky Image Downloader

Bluesky（`bsky.app`）の投稿に添付された複数の画像を、画像下のボタンからワンクリックでまとめてダウンロードする Chrome 拡張機能（Manifest V3）です。

## 主な機能

- **ワンクリック一括保存**: 複数画像（2〜4枚グリッドや複数枚ギャラリー `app.bsky.embed.gallery`）が添付された投稿のアクションバーに、ダウンロードアイコンと画像枚数のボタンを表示します。
- **対象画像の自動判別**: 投稿自身の添付画像のみを対象とし、アバター画像・外部リンクカードのサムネイル・引用ポスト内の画像は除外します。
- **原寸画像優先取得**: 投稿者の DID から PDS エンドポイントを解決し、`com.atproto.sync.getBlob` によるオリジナル画像の取得を優先します（取得できない場合は `cdn.bsky.app` の `feed_fullsize` へ自動フォールバックします）。
- **ポップアップ設定**: ツールバーの拡張機能アイコンから、以下を設定できます。
  - **ボタンを表示する投稿**: 複数画像の投稿のみ（2枚以上・初期設定）／すべての画像投稿（1枚以上）
  - **保存する画質**: オリジナル原寸（PDS優先・初期設定）／CDN 高画質（JPEG）／CDN 標準（WebP等）
  - **保存先とファイル名**:
    - `bsky/{handle}_{rkey}_{index}`（初期設定）
    - `bsky/{handle}/{rkey}_{index}`
    - `{handle}_{rkey}_{index}`
  - 保存画像数・保存投稿数の累計表示

## インストール方法（開発者モード）

1. Google Chrome で `chrome://extensions/` を開きます。
2. 右上の **デベロッパー モード** を有効にします。
3. **パッケージ化されていない拡張機能を読み込む** をクリックし、このディレクトリ（`bskdown`）を選択します。

## 使い方

1. `https://bsky.app/` でタイムラインや投稿詳細ページを開きます。
2. 複数画像が添付された投稿の画像下（ブックマークボタンや共有ボタンの横）に表示されるダウンロードボタンをクリックします。
3. Chrome のダウンロードフォルダ配下に連番付きで一括保存され、右下に完了通知が表示されます。

## ファイル構成

```text
.
├── manifest.json                 # Manifest V3 設定
├── background/
│   └── service-worker.js         # PDS解決・画質選択・一括ダウンロード処理
├── content/
│   ├── content.js                # 投稿画像検出・ボタン注入・クリック制御
│   └── content.css               # ボタンスタイル・トースト通知
├── popup/
│   ├── popup.html                # 設定ポップアップ UI
│   ├── popup.css                 # ポップアップスタイル（ライト/ダーク対応）
│   └── popup.js                  # 設定の読み書き・統計表示
└── icons/
    ├── icon-16.png
    ├── icon-48.png
    └── icon-128.png
```

## 権限について

- `downloads`: 取得した画像をローカルへ保存するために使用します。
- `storage`: ポップアップでの設定値・保存統計・PDS キャッシュの保持に使用します。
- ホスト権限（`https://bsky.app/*` のコンテンツスクリプトおよび `cdn.bsky.app` / `bsky.social` / `*.host.bsky.network` / `public.api.bsky.app` / `plc.directory`）: 投稿画像 URL の解決と原寸 MIME タイプの確認に使用します。
