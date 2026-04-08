# AIとのゲーム開発 — 事前指示書テンプレート

次回のゲーム開発プロジェクトでAIと協業する際に使える指示・設定のテンプレートです。

---

## 1. プロジェクト開始前に用意するもの

### `CLAUDE.md`（プロジェクトルート）

AIへのコンテキスト設定ファイル。以下のセクションを最低限含める：

```markdown
# CLAUDE.md

## プロジェクト概要
[ゲームのコンセプト・ジャンル・テーマを1〜3行で]

## 技術構成
[ディレクトリ構成と各層の役割]

## 設計原則（必ず守ること）
1. ロジックと表示の分離
   - engine/: DOMに依存しない純粋関数
   - renderer/: Canvas描画に閉じる
   - ui/: DOMと橋渡し

2. データ駆動
   - ゲームパラメータはJSONで外出し
   - コード変更なしでバランス調整できるようにする

## コーディング規約
[命名規則・コメント言語・ファイル命名等]

## 現在の開発フェーズ
[今どこにいるか]

## 既知の注意点・学び
[開発中に追記していく]
```

---

### `idea/ai.md`（依頼バッファ）

AIへの依頼を蓄積するファイル。思いついた時に書いておき、準備できたら `/ai` コマンドで実行。

**運用ルール:**
- 完了した依頼は削除して更新していく
- 「アイデア：」で始まる行は「検討のみ・実装しない」マークとする
- 複数の依頼がある場合は優先度順に並べる

---

### `idea/TESTPLAY_report.md`（フィードバック記録）

テストプレイで得た気づきを記録するファイル。

**運用ルール:**
- **書き込み禁止をAIに伝える**（AIが誤って上書きするのを防ぐ）
- 「アイデア：」で始まる項目は実装対象外とマークする
- バージョン番号（test0.X.Y形式等）で区切る

---

## 2. ディレクトリ構成の推奨パターン

```
project/
├── CLAUDE.md          ← AI指示書（最重要）
├── CURRENT_SPEC.md    ← 現行仕様書（判断基準）
├── game/              ← 公開する成果物
│   ├── index.html
│   ├── engine/        ← ゲームロジック（DOM非依存）
│   ├── renderer/      ← 描画（Canvas/WebGL等）
│   ├── ui/            ← DOM操作・イベント処理
│   ├── data/          ← JSONデータ（菌定義等）
│   ├── assets/        ← 画像・音声等
│   └── debug-sim.html ← バランス調整用ツール（本体と分離）
├── idea/
│   ├── ai.md          ← AI依頼バッファ（随時更新）
│   └── TESTPLAY_report.md ← フィードバック記録（書き込み禁止）
├── .github/
│   └── workflows/
│       └── deploy.yml ← GitHub Pages自動デプロイ
└── reports/           ← 振り返り・分析ドキュメント
```

---

## 3. GitHub Pages自動デプロイ設定

`game/` ディレクトリを公開する場合のワークフロー：

```yaml
# .github/workflows/deploy.yml
name: Deploy to GitHub Pages
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v4
      - uses: actions/upload-pages-artifact@v3
        with:
          path: './game'  ← 公開するディレクトリ
      - id: deployment
        uses: actions/deploy-pages@v4
```

初回はGitHub Settings → Pages → Source を「GitHub Actions」に変更する。

---

## 4. AIへの効果的な依頼の書き方

### 仕様変更・バグ修正

```
[バグ] シャーレ2枚目の採取ボタンが動作しない
- 再現手順: シャーレを2枚追加→2枚目の採取ボタンをクリック
- 期待動作: 採取が実行される
- 実際の動作: 何も起きない
```

### デザイン変更

```
[UI] 菌のカラーリングをヴェイパーウェイブ調に変更
- スタイル参考: ネオン・サイバーパンク・蛍光色ベース
- 対象: samples/bacteria_star.html の明滅パターンを参考にする
- 禁止: グラデーション多用・パステル調
```

### 新機能

```
[機能] 依頼システムの追加
- 概要: ランダムな菌を指定量納品する制限時間付き依頼
- 報酬: 通貨（研究費）
- 依頼数: 画面に最大4件同時表示
- 参考仕様: CURRENT_SPEC.md の「依頼システム」セクション
```

### ポイント
- **スクリーンショットを共有**する（特にレイアウト系）
- 「かっこよくして」より「〇〇調・〇〇スタイル」と具体的なキーワードを使う
- 実験的な変更は「〇〇ブランチで試して」と明示する

---

## 5. ゲーム開発でよく起きるバグパターン

### 低速増殖が0になる（Math.floor問題）
```js
// NG: 増分が1未満だと永久に増えない
dish.count = Math.floor(dish.count + growth);

// OK: float保持 → 表示・採取時のみfloor
dish.count += growth;  // floatのまま
display = Math.floor(dish.count);  // 表示時だけ
```

### ゲームの詰み（リソース枯渇）
- 納品・売却時に最低数（例：10個）を必ず残す設計にする
- 「取り返しのつかない操作」がないか設計時に確認する

### ブラウザ自動再生ポリシー（音声）
- `Audio.play()` はページロード直後には動かない
- 最初のユーザー操作（クリック・タップ）のイベントハンドラ内で呼ぶ
- `play().catch()` で失敗時の状態リセットを忘れない

```js
// NG: 初期状態で呼ぶ
audio.play();

// OK: ユーザー操作をトリガーにする
button.addEventListener('click', () => {
  audio.play().catch(() => { currentKey = null; });
});
```

### タッチ操作の干渉
- 横スワイプ（画面切替）と横スライダー（設定変更）は共存できない
- UIの操作体系（タップ/スワイプ/長押し）を先に決めてから実装する

---

## 6. Canvas描画のノウハウ

### コロニー表現のアプローチ比較

| 方式 | 見た目 | 実装コスト | 向いているケース |
|------|--------|-----------|----------------|
| グリッドドット固定 | 有機的・自然 | 低〜中 | 菌・細胞・粒子 |
| 等圧線（Marching Squares）| リアル | 高 | 流体・地形 |
| パーティクル | ダイナミック | 中 | 爆発・魔法 |
| Noise（Perlin等）| なめらか | 中 | 雲・炎・水面 |

**推奨**: まず `samples/` フォルダにプロトタイプHTMLを作って視覚確認してから実装する

### 決定論的ビジュアル
セーブ/ロード後も同じ見た目を保つには、IDから乱数シードを生成する：

```js
function seededRandom(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  }
  return function() {
    h = (h * 1664525 + 1013904223) | 0;
    return (h >>> 0) / 4294967296;
  };
}
// 使い方: const rng = seededRandom(bacteria.id);
```

---

## 7. ローカルサーバーの起動

```bash
cd game
python3 -m http.server 8080
# → http://localhost:8080

# ポートが使われている場合
lsof -ti:8080 | xargs kill -9
```

---

## 8. ブランチ戦略

```
main          ← 常にプレイ可能な状態を保つ
feat/xxx      ← 新機能（マージ前にmainでの動作確認必須）
fix/xxx       ← バグ修正
```

- 試験的・実験的な変更は必ずfeature branchで
- 「後でマージするか決める」変更もbranchを切る
- 捨てる場合は `-D` で強制削除

---

## 9. コミットメッセージの粒度

```
feat: 機能追加（新しく動くものが増えた）
fix:  バグ修正
refactor: 動作変更なしのコード整理
style: CSSのみの変更
docs: ドキュメントのみ
chore: CI/設定ファイル等
```

バージョンタグをコミットメッセージに含めると履歴が追いやすい：
```
fix: スマホ向けレイアウト全面改善 (v0.1.10)
```
