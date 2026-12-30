# 能登フィールドノート：しくみと直し方

- 読むサイト：https://horideee.github.io/noto-fieldnote/
- 記録するページ：https://horideee.github.io/noto-fieldnote/kiroku/ （本人だけが使う。合言葉がないと何もできない）

既存の numaken-homepage、Weebly、はてな、field-folk は、ここからは変えない。頼まれたところ以外は、文章も見た目も変えない。スマホの表示を壊さない。

## だれでも見られる場所に、置かないもの
このリポジトリは公開で、一度入れたものは消しても履歴に残る。下書き、レシート、原本、正確な位置、住所、鍵、合言葉、中継役のアドレスは入れない。

## 流れ
1. 記録するページで書いたもの、撮ったもの、録ったものは、まずその端末の中に入る（IndexedDB）。圏外でも残る。
2. つながったときに、中継役（`relay/Code.gs`、本人の Google Apps Script）が、本人のGoogleドライブの「能登フィールドノート」にしまう。日付ごとのフォルダに、原本と、その日の記録をまとめた文（`日付.txt`）が入る。まとめて書き出すときは、このフォルダをダウンロードする。
3. 「公開」を押した記録だけを、中継役が `web/records.json` と `web/media/` に出す。出す項目は `Code.gs` の `open_` に一つずつ書いてある。写真は描きなおして撮影情報を落とし、位置は小数2けた（約1キロ）に丸める。
4. `main` の `web/` が変わると、GitHub Actions がサイトを出す（1、2分）。

## ファイル
| 場所 | 中身 |
|---|---|
| `web/index.html` `style.css` `app.js` | 読むサイト |
| `web/player.js` `player.css` `koe/` | 声の再生。黄色い文字、口の動くホリデーくんとヌマケン（絵は本人の手描き。描き足さない） |
| `web/kiroku/kiroku.js` | 記録するページの動き |
| `web/kiroku/base.js` | 端末への保存、窓、中継役との話 |
| `web/kiroku/voice.js` | Geminiの文字起こし、文と声の時間合わせ、音の手当て（numaken-homepage の `kaku/kaku.js` から写した） |
| `web/records.json` `web/media/` | 公開した記録。中継役が書くので、手で直さない |
| `relay/Code.gs` | 中継役 |

## 直すとき
- 作業は `main` を取り直してから。記録が公開されるたびに `main` が進むので、`web/records.json` と `web/media/` には触らない。
- `Code.gs` を直したら、Apps Script に貼り直し、「デプロイを管理」から新しいバージョンにする（新しいデプロイにするとアドレスが変わる）。
- 中継役の鍵は、Apps Script の「スクリプト プロパティ」の `GITHUB_TOKEN`（noto-fieldnote だけ、Contents の読み書き）。切れたら作り直して入れかえる。
- 別の旅や「歌の千羽鶴」の記録は、記録の「どの記録か」で分ける。二つ以上になると、サイトに切りかえが出る。

## きまり
- 録音は一本30分まで。画面を消すと止まる。長い話はボイスメモで録り、「＋録った音」で入れる（整えられるのは45分まで、ドライブに原本を送れるのは34MBまで）。
- 二つの端末で同じ記録を直したときは、上書きせず、別の記録として両方残す。
- 部品：Leaflet 1.9.4（BSD-2）、lamejs 1.2.1（LGPL）。地図は OpenStreetMap、住所は国土地理院、近くの施設は Overpass API。
