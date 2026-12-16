# DecisionFlow Repository Guidance

## 今どこを進めているか

進行中の作業とその進捗は 開発メモ `docs/UX_ROADMAP.md`（非公開・リポジトリには含みません） が持つ。**作業を再開するときは冒頭の「現在地」を最初に読み、終えたら状態を書き戻す。**
`docs/PLAN.md` は Phase 0〜5 の初期構築計画（実装済み）で、現在の作業対象ではない。

「現在地」には、クラウドの下書きと公開版のずれ、次の作業、環境とリソースの ID、実機確認で残したテストデータ、テストの回し方（Python は pytest ではなく `PYTHONPATH` + `unittest discover`）が入っている。

**Copilot Studio 側の状態はリポジトリの記述で判断しない。** `pac copilot pull` して差分を見るか、Dataverse の `botcomponent` を読む。文書は書いた時点のスナップショットで、ポータル側は勝手に進む（実際にモデルが `Sonnet46` → `GPT55Chat` に変わっていたことがある）。

## AI 開発ツール

Power Platform、Dataverse、Power Automate、Code Apps、Solution に関わる作業の前に、
[`docs/AI_DEVELOPMENT_TOOLING.md`](docs/AI_DEVELOPMENT_TOOLING.md) を読む。

DecisionFlow Assistant に書き込み系のツールを追加・変更する前に、
[`docs/AGENT_WRITE_BOUNDARY.md`](docs/AGENT_WRITE_BOUNDARY.md) を読む。許可・禁止・不変条件を
固定した表であり、**表を変更せずにツールを追加してはならない**。特に、実行者の識別子は
Copilot Studio の認証済みユーザー変数からのみ渡す（会話本文やモデルの推論から組み立てない）。

- FlowStudio はこのリポジトリの開発・設定・依存関係に含めない。
- AI 開発は「探索・試作」と「採用・運用」の二レーンで行う。探索・試作では、開発環境の
  新規かつ一時的な資産を MCP / AI スキルで作成・編集・検証してよい。採用・運用に昇格する
  変更は、Git 管理された正本（Python スクリプト、Solution、YAML、または版管理された
  Canvas 成果物）へ反映し、差分レビュー後に適用する。
- Dataverse MCP はメタデータと読取りクエリを既定とする。探索・試作での開発環境の新規・
  一時的なデータまたはスキーマ変更は、対象と復元方法を示して行える。既存の管理対象の変更、
  削除、セキュリティ変更、環境変更、Solution の import / publish は、対象と影響を示した
  明示承認後だけ実行する。
- 公式 Power Automate プラグインで生成した探索用の新規フローは、開発環境で停止状態に作成する。
  `validate_flow` / `preflight_flow` と接続参照のレビュー後、明示承認を得て有効化する。
- Codex で FlowAgent または Dataverse specialist skills を使うときは、Microsoft 公式
  `power-automate@power-platform-skills` と `dataverse@dataverse-skills` が開発者プロファイルで
  有効であることを先に確認する。
- 既存の DecisionFlow フローと Python デプロイスクリプトは採用・運用の正本として扱う。AI の
  生成結果で既存フローを直接削除・置換・公開せず、採用する試作はレビュー済みの再現可能な
  ソース変更へ昇格させる。

## 画面のデザイン基準

画面（CSS・レイアウト・入力欄）を変えるときは、開発者の端末で親フォルダに
`../.ai/UIデザイン基準.md` がある場合はそれに従う（無いクローンでは読まなくてよい）。
特に入力欄・プルダウンは、実機で計算された後の文字サイズを16px以上にする。ルートの文字
サイズが16px未満なら、下限は rem ではなく px で指定する（iPhone の自動ズーム対策）。
拡大を viewport の maximum-scale で止めない。

## コミット作者メール

このリポジトリは public である。コミットの作者・コミッターメールに個人用アドレス
（Gmail / iCloud / Yahoo など）を使わない。このクローンでは `user.email` を
GitHub noreply（`<id>+<user>@users.noreply.github.com`）にする。

```powershell
git config --local user.email "<id>+<user>@users.noreply.github.com"
python scripts/check_commit_emails.py
```

履歴のメール検査は追跡ファイルの Secrets 検査とは別である。GitHub プロフィールで
メールを非公開にしても、コミットに書いたメールは公開される。
