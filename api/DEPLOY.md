# ネット公開する方法

今 `file:///C:/.../index.html` で開いている状態は、あなたのPCの中だけで見えるローカルファイルです。
他の人やスマホから見るには、Vercelなどにデプロイする必要があります。

## おすすめ: Vercel

このフォルダはVercelにそのまま置ける形にしてあります。

- `index.html`: 画面
- `audio_db.with_sources.json`: 製品DB
- `audio_db.with_sources.js`: ローカルDB読み込み用
- `api/research.js`: AI仮調査API

## 手順

1. このフォルダをGitHubリポジトリにアップロードします。
2. VercelでそのGitHubリポジトリをImportします。
3. Framework PresetはOther/StaticのままでOKです。
4. Deployします。
5. 公開URLが `https://...vercel.app` の形で発行されます。

## AI仮調査について

AI仮調査は、利用者本人が画面に入力したAPIキーで動きます。

- サーバー側には保存しません。
- 「このブラウザに保存」を選ばない限り、ブラウザにも保存しません。
- 入力したキーのAI会社に利用料金が発生します。

管理者用の予備キーをVercel環境変数に入れることもできますが、通常は未設定で問題ありません。

任意の環境変数:

```text
OPENAI_API_KEY
GEMINI_API_KEY
ANTHROPIC_API_KEY
OPENAI_MODEL
GEMINI_MODEL
ANTHROPIC_MODEL
```

## ローカル確認URLとの違い

- `file:///.../index.html`: 自分のPCだけ
- `http://127.0.0.1:8787/index.html`: 自分のPCだけ
- `https://...vercel.app`: ネットからアクセス可能
