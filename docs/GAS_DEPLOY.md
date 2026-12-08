# GAS のデプロイ手順

Google Apps Script のコードを、**コピー＆ペーストなしで**更新するための手順。

いままでは GAS エディタを開いてファイルを貼り替え、さらに「デプロイを管理 →
編集 → バージョン: 新バージョン」を手でやる必要があった。
**このバージョン切り替えを忘れると、コードを保存しても公開URLは古いまま**という
分かりにくい失敗が起きる。それを1コマンドにまとめてある。

```bash
npm run gas:deploy
```

---

## GAS の持ち主と送信元（2026-12-08 移行）

| | |
|---|---|
| 現行プロジェクト（`hideo@3akira.com` 所有） | `1WBSyD1-ZOsrBGbosBQwy5I8yw3I2abzmzmzi5FfY14S74t1SzLlu5wvp` |
| 現行デプロイ（`GAS_URL`） | `AKfycbx1zSX6PsyX_s1qTj76bOReCQMVcZvZdj5mbX85PkgtFZIdsh-ZAx3nvGFmCdsq3pi8` |
| 旧プロジェクト（`hdxrope@gmail.com` 所有・切り戻し用） | `1SzGWOn9QqrTvLclsRylV5xIR-6v2BTXRr2iGu5WyHFSCnKkfiag8zwNo` |
| 旧デプロイ | `AKfycbxsCWJtHZ7SqTCfaKXP8qCrqvHocIfLiCb70sJM_r2BkVlLBaZkgsGuC6pXvbV2rUL8TA` |
| スプレッドシート（`hdxrope@gmail.com` 所有、`hideo@` に編集共有） | `1g4YHWYDamiUDf1ko4vyQ_l2-VOWfGgj3Wm1COes52l4` |

- clasp は名前付きログイン **`akira`**（= `hideo@3akira.com`）を使う。`.clasp.json` の
  `claspUser` と `package.json` の `gas:*` に組み込み済み。既定ログインは個人 Gmail なので使わない。
- 自動メールの差出人は `1huji2taka3yutei@3akira.com`。`hideo@` の Gmail「他のアドレスとして送信」に
  登録し、**確認（accepted）が済んでいる**ことが前提。未確認の間は `hideo@` から
  「三晶プロダクション」名義で送る（返信先は事務所アドレス）。状態は GAS エディタで
  `checkSenderAliases` を実行すると分かる。
- 送信は Gmail API（拡張サービス Gmail）経由。`GmailApp` の `from` は確認済みでも拒否されるため。
- 切り戻しは、`index.html` / `admin.html` の `GAS_URL` を旧デプロイに戻して push するだけ。

---

## 最初の1回だけ

### 1. 依存パッケージを入れる

```bash
npm install
```

### 2. Google にログインする

```bash
npm run gas:login
```

ブラウザが開くので、**GASプロジェクトの持ち主のアカウント**で承認する。
認証情報はホームディレクトリの `.clasprc.json` に保存される。
このファイルは絶対にコミットしないこと（`.gitignore` 済み）。

### 3. スクリプトIDを設定する

GAS エディタを開き、URLからIDを取る。

```
https://script.google.com/home/projects/【この部分がスクリプトID】/edit
```

`.clasp.json` の `PUT_YOUR_SCRIPT_ID_HERE` を、そのIDに書き換える。

```json
{
  "scriptId": "1AbC...実際のID...XyZ",
  "rootDir": "gas"
}
```

### 4. GAS側の設定を取り込む

```bash
npm run gas:pull
```

`gas/appsscript.json` が作られる。これは GAS プロジェクトの設定
（タイムゾーン、公開範囲、必要な権限）で、**push のときに一緒に送られる**。

> **先に pull すること。** これをせずに push すると、こちらが持っていない
> 設定ファイルで GAS 側の公開範囲を上書きしてしまい、
> 一般公開だったWebアプリが「自分だけ」に変わる恐れがある。

> **ただし `gas:pull` は `gas/` の中身を GAS 側で上書きする。**
> 手元に GAS へ未反映の変更があるときに実行すると、その変更は消える。
> その場合は pull せず、別ディレクトリへ `clasp clone-script <scriptId>` して
> `appsscript.json` だけコピーし、`.gs` の差分は目視で確認すること。
> （2026-09-06 の初回導入時は実際にこの手順を取った。手元が GAS より進んでいたため）

pull で取れた `gas/appsscript.json` と、既存の `.gs` ファイルの差分を確認して、
問題なければコミットしておく。

### GAS エディタ上のファイル名について

`clasp push` は**プロジェクトのファイル一式を丸ごと置き換える**。
2026-09-06 の初回 push で、GAS 側にあった `コード.gs` は
`supporter-registration.gs` に置き換わった（中身は同一）。
以後エディタに並ぶのは `gas/` にあるファイルと同じ名前になる。
ローカルに無いファイルは push で消えるので、
**GAS エディタだけに新しいファイルを作らないこと。**

---

## ふだんの更新

```bash
npm run gas:deploy
```

このコマンドが順に行うこと。

| | 内容 | 失敗したら |
|---|---|---|
| 1 | `gas/*.gs` の構文チェック | **デプロイせずに停止**。壊れたコードは本番に上がらない |
| 2 | `admin.html` と `index.html` の `GAS_URL` が一致するか確認 | 食い違っていたら停止 |
| 3 | `.clasp.json` と `appsscript.json` の確認 | 未設定なら、何をすべきかを表示して停止 |
| 4 | `clasp push` でコード送信 | ログイン切れなら再ログインを促す |
| 5 | 既存デプロイを新バージョンに差し替え | 直前の push は済んでいるので、5だけ再実行できる |

**公開URLは変わらない。** `GAS_URL` からデプロイIDを取り出し、同じデプロイを
更新しているため。`admin.html` や `index.html` の書き換えは不要。

デプロイの説明文には、日時と git のコミットハッシュが入る。
「いつのコードが動いているか」を GAS の画面から追える。

---

## そのほかのコマンド

```bash
npm run gas:push          # 送るだけ。デプロイは差し替えない（動作は変わらない）
npm run gas:pull          # GAS側の変更を手元に取り込む
npm run gas:deployments   # デプロイの一覧とIDを見る
npm run gas:open          # GASエディタをブラウザで開く
```

---

## 気をつけること

**GAS 側で直接編集したら、必ず `npm run gas:pull` してから作業する。**
先に push すると、GAS 側の編集を上書きして消してしまう。

**`npm run gas:push` だけでは公開URLに反映されない。** push はコードを置くだけ。
公開されているのは「デプロイされたバージョン」で、これは
`npm run gas:deploy` が差し替える。迷ったら `gas:deploy` を使えばよい。

**`.clasprc.json` はコミットしない。** これは Google の認証トークンそのもので、
漏れると GAS プロジェクトを他人が書き換えられる。`.gitignore` に入れてあるが、
`git add -f` などで無理に追加しないこと。

**デプロイIDとスクリプトIDは別物。**
- スクリプトID … プロジェクトの識別子。`.clasp.json` に書く
- デプロイID … 公開URL `…/macros/s/【ここ】/exec` の部分。差し替えの対象

---

## うまくいかないとき

| 症状 | 対処 |
|---|---|
| `scriptId が未設定です` | 上の「最初の1回だけ」の3 |
| `gas/appsscript.json がありません` | `npm run gas:pull` を1回実行 |
| `push に失敗しました` | `npm run gas:login` で入り直す |
| `GAS_URL が食い違っています` | `admin.html` と `index.html` のどちらが正しいか決めて揃える |
| デプロイしたのに反映されない | ブラウザのキャッシュ。管理画面を強制再読み込み（Ctrl+Shift+R） |
| 構文エラーで止まる | 表示されたファイルと行を直す。**この時点では何も送信していない** |
