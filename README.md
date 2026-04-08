# Project Petri

菌培養をテーマにした放置系ブラウザゲームです。
研究ラボの所長として、シャーレで菌を培養・採取・納品し、ラボを拡張していきましょう。

**[▶ プレイする](https://n0west.github.io/project_petri/)**

## 特徴

- 複数種の菌をシャーレに配置して自動培養
- 環境マッチングによる増殖ボーナス
- 依頼をこなして研究費を稼ぐ
- ショップでアップグレードを購入してラボを強化

## 技術構成

- Vanilla JavaScript (ES Modules)
- Canvas 2D API による菌コロニー描画
- ビルドツール不使用、静的ファイルのみ

## ローカルで動かす

```bash
cd game
python3 -m http.server 8080
# → http://localhost:8080
```
