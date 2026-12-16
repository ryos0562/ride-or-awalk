# Ride or Awalk ― 遠まわり案内

歩く量を選べる乗換案内です（1都3県の電車）。電車と徒歩を組み合わせて、効率よく歩数を稼げるルートや、運賃が安くなるルートを出します。

- アプリ: https://ryos0562.github.io/ride-or-awalk/
- 遠いほうの駅まで歩いて1本で行く、別の会社の駅の間を歩いて乗り換える、などの案を「効率が一番」「一番安い」「一番歩く」の3つで出します
- 「あと何歩？」に稼ぎたい歩数を入れると、それに届く案を早い順・安い順で出します

今は **目安モード** です。時刻と運賃は、駅の間の距離から出した目安です。運賃は実際と数十円ずれることがあり、差が小さいときは安い・高いの判定が逆になることもあります。正確な時刻と運賃は、各区間の「Googleマップ」ボタンで確認してください。

## データ

- 駅と路線: `data/network.json` は OpenStreetMap のデータから作りました（`tools/build_network.py`）。© OpenStreetMap contributors。このファイルは [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) で提供します
- 地図: [OpenFreeMap](https://openfreemap.org/) © OpenMapTiles、Data from OpenStreetMap（表示は MapLibre GL JS）
- シェアサイクル: 公共交通オープンデータセンターの GBFS（HELLO CYCLING〔OpenStreet〕: CC BY 4.0 / ODC-BY 1.0 / ODbL 1.0、ドコモ・バイクシェア: CC BY 4.0）。`data/bikeshare_hello.json` は HELLO CYCLING の駐輪場の一覧から1都3県の分を切り出したもの（`tools/build_bikeshare.py`）
- 場所の検索: [Photon](https://photon.komoot.io/)（OpenStreetMap）、国土地理院の住所検索

## 開発

```
npm install
npm run dev        # 手元で動かす
npm run build      # docs/ に書き出す（GitHub Pages で公開）
npm run typecheck
npm test           # 手作業で見つけたルートで計算を確かめる（work/answer-key.local.json が要る。個人の情報なので Git には入れない）
npm run network    # OpenStreetMap から data/network.json を作り直す（work/raw/ に取得済みのデータが要る）
```

## ライセンス

コードにはライセンスを付けていません（著作権は作者にあります）。`data/network.json` は ODbL 1.0 です。
