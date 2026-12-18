# DecisionFlow Migrations

> 最終更新: 2026-12-18

## 2026-12-18 旧アクセス・担当変更フロー3本の撤去

Status: Applied 2026-12-18

### 背景（旧フロー3本撤去）

承認グループ専用化に伴い、グループなしの旧申請だけが使っていた Power Automate フロー 3 本（`Participant_OnCreated_GrantAccess`、`Participant_PreDelete_RevokeAccess`、`Application_DelegationRequest_OnCreated`）が不要になった。関係者共有と解除・担当変更の検証は同期 C# プラグイン `DecisionFlow.Approval` が担うため、移送後のフロー有効化・Run only users 設定の手数を減らす目的でソリューションおよびコードベースから撤去した（計 10 本 → 7 本、アプリから直接呼ぶ Run only users 対象は 3 本 → 2 本）。

### 対象（旧フロー3本撤去）

- フロー撤去: `Participant_OnCreated_GrantAccess` / `Participant_PreDelete_RevokeAccess` / `Application_DelegationRequest_OnCreated`
- デプロイスクリプト・単体テスト削除: `scripts/deploy_access_flows.py` / `scripts/deploy_delegation_flow.py` / `tests/test_access_flows.py` / `tests/test_delegation_flow.py`
- アプリ側: `DataverseService.requestApplicationDelegation`・`deleteParticipant` から旧フロー呼び出し分岐を削除、`power.config.json` / `src/generated/` から `Participant_PreDelete_RevokeAccess` 参照を削除

## 2026-12-18 承認グループ方式だけにする（旧データの削除、カテゴリをグループごとに）

### 背景（グループ方式だけ）

承認グループを入れた後も、旧方式（グループのない申請）の分岐と、ロール・スキーマの切り替えフラグ `DECISIONFLOW_APPROVAL_GROUPS` が残っていた。フラグを付けずに配信すると判断者の読み取りが Global に戻る。カテゴリは全体共通で、グループの承認者が直せなかった。設計は `docs/plans/2026-12-18_承認グループ中心への作り直し.md`（「進め方3の固定表」）。

### 対象（グループ方式だけ）

- フラグ `DECISIONFLOW_APPROVAL_GROUPS` を廃止。各スクリプトは常に承認グループ方式で動く。
- ロール: `ds_Decider` のカテゴリを Create Basic・Read / Write / Append / AppendTo Global に（削除なし）。どのグループのカテゴリかはプラグインが判定する。ほかの深さは DevTest の現状（12/18 に読み戻して確認）と同じ。
- プラグイン: `ds_category` のステップ6件を追加。判断カードのステップ6件を削除。グループのない申請・子の行はすべて拒否。グループ作成時に標準の5カテゴリを作る。
- テーブル: 判断カード `ds_decisioncard` を削除。カテゴリのグループを必須に（新しく作る列だけ。既存の列の必須設定はプラグインで代える）。
- データ: すべての申請（DevTest では検証用の8件）と、グループのないカテゴリを削除。既存の各グループに標準の5カテゴリを足す。
- デモデータ（`seed_demo_applications.py`、`setup_dataverse.py` のデモ作成）を撤去した。グループのない申請を作るため。

### 実行手順（グループ方式だけ）

1. `py scripts/cleanup_legacy_data.py` で対象を確認する（何も書かない）。表示された申請の一覧と件数を、実行する前に人が確かめる。
2. 利用者がいない時間に `py scripts/cleanup_legacy_data.py --execute --expect-applications <件数>`。プラグインのステップを一時停止して申請とグループのないカテゴリを消し、ステップを必ず戻し、各グループに足りない標準カテゴリを作る。
3. プラグインのアセンブリを更新する（同じ署名鍵で、版を上げる）。
4. `py scripts/register_approval_steps.py` で確認し、`--execute` で `ds_category` のステップ6件を登録する。停止中のステップがあると止まる。
5. `py scripts/setup_security_roles.py`（フラグは不要）。**必ず3・4の後**。先にロールを配ると、カテゴリのステップがない間、どの判断者も他グループのカテゴリを書き換えられる。
6. `py scripts/cleanup_legacy_data.py --execute --expect-applications 0 --drop-decision-card` で判断カードのステップと表を消す（取り消せない）。
7. アプリを配信する（マスタ画面のカテゴリ追加をグループ指定に直してから。進め方4）。

### 検証（グループ方式だけ）

未実施。ステップ数（66 − 判断カード6 + カテゴリ6 = 66）、ロールの深さの読み戻し、DLL のハッシュ照合のほか、試験ユーザー本人のトークンで次を確かめる：別グループの承認者がカテゴリを直せない、自分のグループのカテゴリは直せる、新しいグループに5カテゴリが入る、他グループの申請が一覧に出ない。
加えて、疑似環境では確かめられない経路を試験ユーザーで試す（2026-12-18 の独立監査の指摘）：別グループの判断者が `SetStateRequest`（旧形式の無効化）でカテゴリを無効にできないこと、承認グループ側からの関連付け（`$ref` / Associate）でカテゴリを別グループへ移せないこと、`UpdateMultiple` などの一括 API でも同じ検査が効くこと。どれかが通るなら、そのメッセージにもステップを登録する。承認グループの行を Write で共有すると、その相手がカテゴリの管理者扱いになる（`RetrievePrincipalAccess` は共有も含む）。グループの行は共有しない運用とする。

## 2026-12-16 AI判断テーブル `ds_aidecision`（承認グループ専用）

### 背景（AI判断）

AI判断は同じ承認グループの過去案件を材料にするため、申請者も読める `ds_application` の `ds_ai*` 列には置けない。グループのチームにだけ共有する別テーブルへ移した（`docs/AI_DECISION_GROUP_ONLY.md`）。

### 対象（AI判断）

- 新テーブル `ds_aidecision`（列: `ds_applicationsummary` / `ds_conversationsummary` / `ds_comment` / `ds_basis` は Memo、`ds_decisionoptiontext` String(200)、`ds_inputfingerprint` String(100)）
- 関連 `ds_aidecision_ds_application`（削除だけ Cascade。共有・共有解除・割り当て・親の変更は NoCascade）
- ロール: `ds_Applicant` は権限なし、`ds_Decider` は Create / Read / Append（Basic）、`ds_Admin` は全権
- 承認プラグインのステップ6件（`ds_aidecision` の Create / Update / Delete × Pre / Post）。合計66件
- フロー `Application_GenerateAiDecision`（AIだけを呼ぶ形）と `post_application_message`（グループの申請を拒否）

### 実行手順（AI判断）

1. グループ付きの申請に残っている `ds_ai*` 列の値を、新しいプラグインを入れる前に消す（入れた後は書き込みが拒否される）。
2. `DECISIONFLOW_APPROVAL_GROUPS=1` で `py scripts/setup_dataverse.py --schema-only`（日本語の環境では `DATAVERSE_LANGUAGE_CODE=1041`。1033 のままだと列の作成で 0x80044195 になる）。
3. `DECISIONFLOW_APPROVAL_GROUPS=1` で `py scripts/setup_security_roles.py`。
4. プラグインのアセンブリを更新し、`ds_aidecision` のステップ6件を登録する（ソリューション `DecisionSupport` に含める）。
5. `py scripts/deploy_ai_decision.py`。（エージェントの投稿フロー `deploy_agent_message_flow.py` は 2026-12-18 に撤去した）
6. アプリのデータソースに `ds_aidecision` を追加して配信する（`npx power-apps add-data-source --api-id dataverse --resource-name ds_aidecision`）。

### 検証（AI判断）

DevTest（2026-12-16）: 関連の連鎖設定、ロールの権限、ステップ66件すべて有効、DLL の読み戻し一致を確認。試験ユーザー本人のサインインで、作成できるのが担当の判断者だけであること、チームにだけ共有され申請者が読めないこと、作った人に個別の共有が残らないこと、差し戻し・取り下げで削除されること、直接の更新・削除が拒否されることを確認。

## 2026-12-15 申請削除時の子レコード Cascade Delete（承認グループ向け・未適用）

### 背景（削除連鎖）

承認グループ案件の下書きは、会話・関係者・資料・判断・担当変更履歴ごと削除できる（2026-12-15 決定）。従来の RemoveLink（子を残して紐付けだけ外す）では、紐付け解除を承認グループのプラグインが付け替えとして拒否し、子のある下書きを削除できなかった。

### 対象（削除連鎖）

- `ds_message_ds_application`、`ds_participant_ds_application`、`ds_applicationresource_ds_application`、`ds_decision_ds_application`、`ds_decisioncard_ds_application`、`ds_delegationrequest_ds_application`、`ds_delegationhistory_ds_application`、`ds_mention_ds_message`: Delete = Cascade
- 返信 `ds_message_ds_message_parent` は自己参照のため RemoveLink のまま（プラグインが連鎖の中の紐付け解除だけ通す）
- 旧方式（グループなし）の申請にも効く。プラグイン有効中は旧方式も下書きだけ削除できる（判断済みの判断を守る）

### 実行手順（削除連鎖）

旧方式にも影響する。プラグインが無効だと、判断済み申請の削除で判断記録も消える。設定を戻しても削除済みデータは復元されない。

1. 対象環境と8件の変更前設定を確認し、復旧手段と作業時間帯を人が承認する。申請と子行への書き込みを止め、他のスキーマ変更も止める。
2. 新版プラグインを先に有効化し、申請の削除を同期で保護していることを確認する。スクリプトはプラグインの稼働を検査しない。
3. 8件が RemoveLink または Cascade のときだけ適用する。更新は1件ずつで、一括で巻き戻せない。失敗時は書き込み停止と保護を維持し、引数なしで現状を読み直す。変更前と比較し、他の連鎖設定に差異がないことを確認してから再実行する。Cascade 済みの関連は飛ばす。
4. 8件の設定と返信の RemoveLink を確認し、試験用データで削除の成功・拒否と子行の状態を確認してから利用を再開する。プラグインを無効に戻す場合は、先に関連設定を変更前に戻して確認する。

```powershell
py scripts/migrate_cascade_delete.py          # 現在の設定を表示するだけ
py scripts/migrate_cascade_delete.py --apply  # Delete=Cascade に変更
```

### 検証（削除連鎖）

```powershell
py -m unittest tests.test_cascade_delete_migration
./server/approval/verify.ps1
```

## 2026-05-22 ds_decision 閲覧権限補正

Status: Applied 2026-05-22

### 背景（判断結果）

判断結果 `ds_decision` は判断者が作成する子レコードであり、申請者が親 `ds_application` を所有していても判断レコード自体の読み取り権限は自動では付与されない。また、`ds_Decider` は申請本体を全体閲覧できる一方、`ds_decision` が Basic Read のままだと自分が作成していない判断結果を読めなかった。

### 対象（判断結果）

- `ds_Decider` ロール: `ds_decision` の Read を Global に変更
- `Decision_OnCreated`: 判断作成時に当該 `ds_decision` を申請者と関係者へ `ReadAccess` 共有
- `Participant_PreDelete_RevokeAccess`: 関係者削除時に対象申請の既存 `ds_decision` 直接共有も解除
- 既存 `ds_decision` 15 件: `scripts/backfill_decision_read_access.py` で申請者・関係者へ `ReadAccess` を補正

### 実行手順（判断結果）

```powershell
py scripts/setup_security_roles.py
py scripts/deploy_notification_flows.py
py scripts/deploy_access_flows.py
py scripts/backfill_decision_read_access.py
```

### 適用結果（判断結果）

- `setup_security_roles.py`: `ds_Applicant` / `ds_Decider` / `ds_Admin` を再適用し、ソリューション含有検証 OK
- `deploy_notification_flows.py`: `Decision_OnCreated` を含む通知フロー 4 本を再作成・有効化・Flow API start 済み
- `deploy_access_flows.py`: `Participant_OnCreated_GrantAccess` を再作成・有効化。Code Apps 参照済みの `Participant_PreDelete_RevokeAccess` は workflow ID を維持したまま PATCH 更新・有効化
- `backfill_decision_read_access.py`: 対象判断レコード 15 件、GrantAccess 15/15 成功

### 検証（判断結果）

```powershell
py -m unittest tests.test_decision_access_backfill tests.test_access_flows tests.test_notification_flows tests.test_security_roles
```

### 注意（判断結果）

- `Participant_PreDelete_RevokeAccess` は Code Apps から参照される Power Apps V2 フローのため、削除再作成ではなく既存 workflow を更新する。workflow ID `8b9b0241-2f46-f111-bec6-7c1e525c11fc` は維持済み。
- `ds_Decider` の全体閲覧はロール権限で担保する。申請者・関係者の案件単位閲覧は `GrantAccess` による直接共有で担保する。

## 2026-05-22 子レコード共有 Cascade 補正

Status: Applied 2026-05-22

### 背景（子レコード共有）

関連資料 `ds_applicationresource`、会話履歴 `ds_message`、メンション `ds_mention` も申請に紐づく子レコードだが、実環境では親 `ds_application` から子テーブルへの Share/Unshare が `NoCascade` になっていた。関係者へ申請を共有しても、既存または後続の子レコード閲覧が安定しないため、リレーションの Cascade 設定と既存参加者の親申請共有を補正した。

### 対象（子レコード共有）

- `ds_participant_ds_application`: Share/Unshare = Cascade
- `ds_message_ds_application`: Share/Unshare = Cascade
- `ds_decision_ds_application`: Share/Unshare = Cascade
- `ds_applicationresource_ds_application`: Share/Unshare = Cascade
- `ds_mention_ds_message`: Share/Unshare = Cascade
- 既存 `ds_participant` から抽出した application/user 共有 8 件: `scripts/backfill_application_share_for_participants.py` で親申請の `ReadAccess,AppendToAccess` を再付与

### 実行手順（子レコード共有）

```powershell
py scripts/migrate_cascade_share.py
py scripts/backfill_application_share_for_participants.py
```

### 適用結果（子レコード共有）

- `migrate_cascade_share.py`: 対象 5 リレーションすべて `NoCascade` から `Cascade` へ更新
- `backfill_application_share_for_participants.py`: application/user 共有 8 件、GrantAccess 8/8 成功

### 検証（子レコード共有）

```powershell
py -m unittest tests.test_application_share_backfill tests.test_decision_access_backfill tests.test_access_flows tests.test_notification_flows tests.test_security_roles
```

## 2026-05-19 Adaptive Card 判断確定 MVP

### 目的

Copilot Studio チャット上の Adaptive Card submit から判断確定できるようにし、Code Apps と Copilot Studio の判断確定結果を同じ `Decision_OnCreated` 整合フローへ集約する。

### Dataverse metadata changes

- `ds_decisioncard` テーブルを追加
- `ds_decisioncard` は `ds_application` への Lookup `ds_applicationid` を持つ
- `ds_decisioncard` の主要列:
  - `ds_cardinstanceid`
  - `ds_actoraadobjectid`
  - `ds_actorupn`
  - `ds_status`
  - `ds_issuedat`
  - `ds_consumedat`
  - `ds_supersededat`
- `ds_status` choice values:
  - `100000000`: `Issued`
  - `100000001`: `Consumed`
  - `100000002`: `Superseded`
  - `100000003`: `Expired`

### Security role changes

- `ds_Applicant`: `ds_decisioncard` Basic Read のみ
- `ds_Decider`: `ds_decisioncard` Basic Create / Read / Write / Append / AppendTo / Share
- `ds_Admin`: `ds_decisioncard` Global full privileges

### Flow changes

- `Decision_OnCreated` が `ds_decisionoption.ds_name` から次ステージを導出する
- `差し戻し` は `Draft` (`100000000`) へ戻し、`ds_submittedat` をクリアする
- `承認` と `却下` は `Decided` (`100000004`) へ更新する
- 通知は案件ステージ整合後に実行する

### Code Apps changes

- `DataverseService.createDecision()` は `ds_decision` 作成後、Code Apps の即時フィードバックのため `ds_application.ds_stage` も更新する
- `差し戻し` の場合は `ds_application.ds_submittedat` をクリアする
- 通知・最終整合・判断結果共有は `Decision_OnCreated` に委譲する

### Copilot Studio / Power Automate changes

- Adaptive Card JSON は Copilot Studio 専用 Topic 側で管理する
- Power Automate 側は、Copilot Studio からツールとして呼ぶ `issue_decision_card` と `confirm_decision` フローを提供する
- `issue_decision_card` は `ds_decisioncard` を `Issued` として作成し、`cardInstanceId` を返す
- `confirm_decision` は submit payload を検証し、`ds_decision` 作成後に `ds_decisioncard` を `Consumed` に更新する
- submit action は `ds_application` を直接更新しない

### Apply steps

1. `.env` に `DATAVERSE_URL`, `TENANT_ID`, `ENVIRONMENT_ID`, `SOLUTION_NAME=DecisionSupport`, `PUBLISHER_PREFIX=ds`, `BOT_ID` を設定する
2. `python scripts/setup_dataverse.py` を実行し、`ds_decisioncard` を含む Dataverse metadata を適用する
3. `python scripts/setup_security_roles.py` を実行し、`ds_decisioncard` privileges を適用する
4. `python scripts/deploy_notification_flows.py` を実行し、`Decision_OnCreated` の案件ステージ整合を適用する
5. `python scripts/deploy_adaptive_card_decision_confirmation.py` で `issue_decision_card` / `confirm_decision` ツールフロー 2 本を作成・有効化する
6. Copilot Studio 側に専用 Topic を作成し、作成済み Power Automate ツールフローをツールとして追加する
7. Copilot Studio UI で schema 1.5 / `Action.Submit` の Adaptive Card を専用 Topic に設定する
8. Teams チャネルで quickstart の正常系・入力検証・再利用カード拒否シナリオを確認する

### Validation result

- Python unit tests: `tests.test_adaptive_card_decision_confirmation tests.test_copilot_agent tests.test_notification_flows tests.test_security_roles` passed on 2026-05-19
- Code Apps unit tests: `npm test` passed on 2026-05-19
- Production build: `npm run build` passed on 2026-05-19
- Environment deployment: `setup_dataverse.py`, `setup_security_roles.py`, and `deploy_notification_flows.py` completed on 2026-05-19
- Adaptive Card agent flow deployment: `issue_decision_card` (`c37ed747-9153-f111-a824-3833c5de99c8`) and `confirm_decision` (`f8502159-9153-f111-a824-3833c5de99c8`) created with `Skills` trigger/response, activated, and Flow API started on 2026-05-19. `confirm_decision` accepts `decisionOption` labels (`承認` / `却下` / `差し戻し`) and resolves `ds_decisionoption` by `ds_name`; validation guards use Power Automate Condition actions with designer-friendly expression objects.
- Manual Copilot Studio Topic/tool wiring and Teams channel validation: pending

### Rollback notes

- まず Copilot Studio の判断確定 Topic / Power Automate ツールフローを無効化する
- `Decision_OnCreated` を無効化すると、Code Apps 由来の判断でも案件ステージが更新されないため、無効化中の判断確定は手動補正が必要
- `ds_decisioncard` は監査用の発行・消費履歴を含むため、rollback では原則削除せず無効化で止める
- 誤確定が発生した場合は `ds_decision` と `ds_application` の補正内容を本ファイルまたは運用記録へ残す

## 2026-05-09: 関係者ロールの簡素化と閲覧範囲の修正

Status: Applied 2026-05-09 / **既存環境のアップグレード時のみ実行**

> 新規セットアップ環境では `setup_dataverse.py` が最初から 3 ロールのみ・Cascade Share 付きで作成するため、本マイグレーションは不要。

### 背景（ロール簡素化 + Cascade Share）

関係者の役割を「申請者 / 判断者 / 関係者」の3種に簡素化した。`CoDecider`(共同判断者) と `Observer`(オブザーバー) は使われていなかったため廃止。関係者タブから追加するときは役割選択 UI を排除し、常に Contributor (関係者) として登録する。

また、関係者として共有された申請の子レコード（他の関係者・資料・コメント等）が見えない不具合を修正するため、`ds_application` から子テーブルへのリレーションシップに `Cascade Share` を設定した。

### 対象（ロール簡素化 + Cascade Share）

- `ds_participant.ds_role` の Choice 値
  - `100000002` CoDecider 削除
  - `100000004` Observer 削除
- リレーションシップの Cascade 設定変更（Share / Unshare → Cascade）
  - `ds_participant_ds_application`
  - `ds_message_ds_application`
  - `ds_decision_ds_application`
  - `ds_applicationresource_ds_application`
  - `ds_mention_ds_message`（連鎖用）

### 実行手順（ロール簡素化 + Cascade Share）

```powershell
py scripts/migrate_remove_unused_roles.py
py scripts/migrate_cascade_share.py
```

### 注意（ロール簡素化 + Cascade Share）

- `migrate_remove_unused_roles.py` は CoDecider/Observer の既存レコードを Contributor に変換してから Choice 値を削除する。
- `migrate_cascade_share.py` 適用後、既存の申請レコードと既に追加済みの関係者については、Code Apps で関係者を一度削除→再追加するか、Power Automate UI で `Participant_OnCreated_GrantAccess` を手動実行して共有を再付与する必要がある（Cascade Share は新規共有時にのみ適用されるため）。

## 2026-05-09: ds_mention に Assign 権限追加

Status: Applied 2026-05-09

### 背景（mention Assign）

関係者追加時に `addParticipantWithMention` が作成するメンションを target ユーザー所有として登録するため、`ds_Applicant` / `ds_Decider` ロールに `ds_mention` テーブルへの `Assign` (Basic) 権限を追加した。これにより、メンションされた本人がメンションを既読化できるようになる。

### 対象（mention Assign）

- ロール `ds_Applicant`: `ds_mention` の Assign=Basic 追加
- ロール `ds_Decider`: `ds_mention` の Assign=Basic 追加

### 実行手順（mention Assign）

```powershell
py scripts/setup_security_roles.py
```

スクリプトはべき等。既存ロールに不足している Privilege のみ追加する。

### 注意（mention Assign）

- 過去に作成済みのメンションは creator 所有のままなので、本人が既読化できない。新規メンションから正常動作する。
- 古いメンションを正常化する場合は、Dataverse UI または PowerShell で `ownerid` を target ユーザーへ手動移管する。

## 2026-05-03: 旧 AI 要約メタデータ cleanup

Status: Applied 2026-05-03

### 背景（旧 AI 要約 cleanup）

会話ログが一定数たまったら `ds_message.kind=AISummary` と `ds_application.ds_aisummary` に要約を蓄積する旧計画を廃止した。現在は `Application_GenerateAiDecision` が Submitted 保存時または手動更新時に、申請概要・会話概要・推奨判断をまとめて生成し、AI 判断列へ保存する。

### 対象（旧 AI 要約 cleanup）

- `ds_application`
  - `ds_aisummary`
  - `ds_summaryupdatedat`
- `ds_message.ds_kind` の旧 Choice 値
  - `100000004` AISummary

### 実行手順（旧 AI 要約 cleanup）

ドライラン:

```powershell
py scripts/migrate_cleanup_old_ai_summary.py
```

適用:

```powershell
py scripts/migrate_cleanup_old_ai_summary.py --apply
```

### 注意（旧 AI 要約 cleanup）

- `--apply` は Dataverse メタデータを削除する破壊的操作。
- 旧列に値が残っている場合は、削除前に `artifacts/migrations/old_ai_summary_backup_*.json` へ退避する。このバックアップは環境データのため Git 管理しない。
- `AISummary` 種別のメッセージが存在する場合は Choice 値を削除せず停止する。

### 適用結果（旧 AI 要約 cleanup）

- `AISummary` 種別のメッセージ: 0 件
- バックアップ対象の旧 AI 要約値を持つ申請: 2 件
- 削除済み Choice 値: `ds_message.ds_kind = 100000004`
- 削除済み列: `ds_aisummary`, `ds_summaryupdatedat`
- 適用後の `ds_message.ds_kind` Choice 値: `100000000`, `100000001`, `100000002`, `100000003`
- `ds_aiapplicationsummary` / `ds_aiconversationsummary` は継続利用中

## 2026-05-03: AI 判断列追加

Status: Applied 2026-05-03

### 背景（AI 判断列追加）

旧 AI 要約計画を廃止し、判断タブで AI 申請概要、AI 会話概要、推奨判断、判断コメント、リスク、類似案件を表示する方式に変更した。結果は `ds_application` に保存し、Submitted 保存時と手動更新の両方で同じ `Application_GenerateAiDecision` フローを使う。

### 対象（AI 判断列追加）

- `ds_application`
  - `ds_aiapplicationsummary` Memo
  - `ds_aiconversationsummary` Memo
  - `ds_aidecisionoptiontext` String
  - `ds_aidecisioncomment` Memo
  - `ds_aidecisionbasis` Memo
  - `ds_aidecisionupdatedat` DateTime

### 実行手順（AI 判断列追加）

既存環境では、べき等な Dataverse セットアップを再実行して不足列を追加する。

```powershell
py scripts/setup_dataverse.py
```

その後、AI Builder プロンプトと Power Apps V2 フローを作成する。

```powershell
py scripts/deploy_ai_decision.py
npx power-apps add-flow --flow-id {workflow_id}
npm run build
npx power-apps push
```

既存フロー ID が変わらない再デプロイでは、Code Apps 側のフロー登録は維持されるため `npx power-apps add-flow` の再実行は不要。`scripts/deploy_ai_decision.py` は既存 workflow を削除せず `clientdata` を更新する。

### 注意（AI 判断列追加）

- 追加列のみで破壊的変更はない。
- `ds_aisummary` / `ds_summaryupdatedat` は後続の旧 AI 要約 cleanup で削除済み。新 UI とフローは `ds_aiapplicationsummary` / `ds_aiconversationsummary` を使う。
- Power Apps V2 フローを Code Apps から呼ぶには `add-flow` 後の再ビルド/再デプロイが必要。

## 2026-05-01: 旧関連資料列・旧ステージ Choice の cleanup

Status: Applied

### 背景（cleanup）

関連資料はリンク専用に変更し、ファイル添付、種別、ステータス、差し替え履歴は Code Apps の操作対象外になった。申請ステージも `Draft` / `Submitted` / `Decided` の3値に整理したため、旧ステージ Choice 値は削除対象になった。

### 対象（cleanup）

- `ds_applicationresource`
  - `ds_type`
  - `ds_attachment`
  - `ds_status`
  - `ds_version`
  - `ds_replacedat`
  - `ds_replacedfromid`
- Relationship
  - `ds_applicationresource_ds_applicationresource_replacedfrom`
- `ds_application.ds_stage` の旧 Choice 値
  - `100000002` InReview
  - `100000003` NeedsInfo
  - `100000005` Cancelled

### 実行手順（cleanup）

ドライラン:

```powershell
py scripts/migrate_cleanup_obsolete_metadata.py
```

適用:

```powershell
py scripts/migrate_cleanup_obsolete_metadata.py --apply
```

### 注意（cleanup）

- `--apply` は Dataverse メタデータを削除する破壊的操作。
- 旧ステージ値を持つ既存申請は、Choice 削除前に `Submitted` へ移行する。
- migration 後に Code Apps SDK の生成物が古い場合は、Dataverse データソースを再生成する。
- 削除が依存関係で失敗した場合は、該当ビュー/フォーム/フロー依存を外して再実行する。

### 適用結果（旧関連資料・旧ステージ cleanup）

- 旧ステージ値を持つ申請: 0 件
- 削除済み Choice 値: `100000002`, `100000003`, `100000005`
- 削除済み Relationship: `ds_applicationresource_ds_applicationresource_replacedfrom`
- 削除済み列: `ds_type`, `ds_attachment`, `ds_status`, `ds_version`, `ds_replacedat`
- `ds_replacedfromid` は Relationship 削除により既に存在しない状態を確認
- 適用後の `ds_stage` Choice 値: `100000000`, `100000001`, `100000004`
