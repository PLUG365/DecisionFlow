# DecisionFlow アーキテクチャ

> **最終更新**: 2026-08-16
>
> **2026-08-16 に見直した範囲**: MinoDev2 の実環境（`workflow` / `msdyn_aimodel` を
> 直接照会）と突き合わせて、フローと AI Builder プロンプトの一覧を実装に揃えました。
> 対象は 1.1 / 1.2 / 3.2 / 4.1 / 4.2 / 4.6 / 5 / 6.3 / 7 / 8.6 / 8.7。
>
> **一度目の見直しで表と図だけ直して、同じ一覧を参照する他の節を6箇所取りこぼしました**
> （必要な接続、ツール構成、シーケンス図、セキュリティ、移送表など）。
> 一覧を足すときは、**その一覧を参照している節も一緒に探すこと。**
>
> **未確認のまま**: データモデル（2章）、UI 設計の 3.1 / 3.3〜3.5、
> セキュリティロール定義（8.2）、Copilot Studio のトピック設計。

---

## 1. コンポーネント構成

### 1.1 採用コンポーネント

| コンポーネント                 | 役割                                         | 採用理由                                                       |
| ------------------------------ | -------------------------------------------- | -------------------------------------------------------------- |
| **Dataverse**                  | 申請・会話・判断・関係者・カテゴリの一元管理 | リレーショナル / 行レベルセキュリティ / 監査が必須             |
| **Code Apps**                  | 申請者UI / 判断者UI / 経営ダッシュボード     | 判断キュー・スレッドUI・負荷チャート等カスタムビジュアルが必要 |
| **Power Automate**             | イベント駆動の通知・リマインド・AI 判断生成  | 確定的フロー処理                                               |
| **Copilot Studio**             | DecisionFlow Assistant                       | 判断待ち一覧 / 申請概要 / 類似案件 / 判断ドラフト              |
| **AI Builder (AI プロンプト)** | `DecisionRecommendation` による AI 判断生成、`ResourceDescription` / `ResourceDescriptionText` による関連資料の説明生成 | フローから再利用 + 構造化 JSON 出力                            |

### 1.2 全体アーキテクチャ

```mermaid
flowchart TB
    subgraph UI["Code Apps - DecisionFlow UI"]
        U1["申請者画面<br/>申請作成・一覧"]
        U2["判断者画面<br/>判断キュー"]
        U3["申請詳細<br/>スレッド・関係者管理"]
        U4["通知センター<br/>メンション既読管理"]
        U5["負荷ダッシュボード<br/>判断者別比較"]
    end

    subgraph DV["Dataverse"]
        T1[("ds_application<br/>申請")]
        T2[("ds_message<br/>会話スレッド")]
        T3[("ds_mention<br/>メンション")]
        T4[("ds_participant<br/>関係者")]
        T5[("ds_decision<br/>判断結果")]
        T6[("ds_category<br/>カテゴリ<br/>レギュレーション")]
        T7[("ds_decisionoption<br/>判断選択肢")]
        T8[("ds_applicationresource<br/>関連資料")]
        T9[("ds_decisioncard<br/>Adaptive Card発行")]
    end

    subgraph PA["Power Automate"]
        F1["①申請提出通知"]
        F2["②停滞リマインド<br/>毎朝9:00"]
        F3["③判断確定通知"]
        F4["④メンション通知"]
        F5["⑤AI判断生成<br/>判断者が開いたとき/手動更新"]
        F6["⑥資料の説明生成<br/>説明を生成ボタン"]
    end

    subgraph CS["Copilot Studio - DecisionFlow Assistant"]
        A1["状況照会"]
        A2["類似案件検索"]
        A3["推奨判断提示"]
        A4["関係者追加提案"]
    end

    subgraph AI["AI Builder Prompts"]
        P2["DecisionRecommendation<br/>AI判断"]
        P3["ResourceDescription<br/>資料の抽出"]
        P4["ResourceDescriptionText<br/>資料の説明文"]
    end

    subgraph EXT["外部チャネル"]
        E1["Teams"]
        E2["Outlook<br/>メール"]
        E3["SharePoint /<br/>OneDrive"]
    end

    UI -->|SDK postMessage| DV

    T1 -.変更トリガー.-> F1
    T1 -.スケジュール.-> F2
    T5 -.作成トリガー.-> F3
    T3 -.作成トリガー.-> F4
    T9 -.カード発行/消費.-> T5
    UI -->|AI判断の材料（本人の権限で読む）| F5

    F1 -.Teamsチャネル設定時.-> E1
    F1 --> E2
    F2 -.Teamsチャネル設定時.-> E1
    F2 --> E2
    F3 -.Teamsチャネル設定時.-> E1
    F3 --> E2
    F4 -.Teamsチャネル設定時.-> E1
    F4 --> E2

    F5 --> P2
    P2 -->|AI判断結果| UI
    UI -->|ds_aidecision に保存| T1

    UI -->|説明を生成| F6
    F6 -->|呼び出した本人の資格<br/>invoker| E3
    F6 --> P3
    P3 -->|抽出テキスト| P4
    P4 -->|説明文| UI

    CS -->|ナレッジ参照| DV
    CS -->|判断確定ツール| DV
    CS -->|ツール呼び出し| P2

    UI -->|チャット| CS
    E1 -.エージェント公開.-> CS
```

---

## 2. データモデル

### 2.1 ER 図

```mermaid
erDiagram
    SystemUser ||--o{ ds_application : "createdby (申請者)"
    SystemUser ||--o{ ds_application : "判断者"
    ds_category ||--o{ ds_application : "カテゴリ"
    ds_application ||--o{ ds_message : "スレッド"
    ds_application ||--o{ ds_participant : "関係者"
    ds_application ||--o{ ds_decision : "判断"
    ds_application ||--o{ ds_decisioncard : "Adaptive Card発行"
    ds_application ||--o{ ds_applicationresource : "関連資料"
    ds_message ||--o{ ds_message : "親メッセージ（返信）"
    ds_message ||--o{ ds_mention : "メンション"
    SystemUser ||--o{ ds_mention : "対象ユーザー"
    SystemUser ||--o{ ds_participant : "ユーザー"
    SystemUser ||--o{ ds_decision : "判断者"
    ds_decisionoption ||--o{ ds_decision : "判断結果"

    ds_application {
        guid id PK
        string title
        memo body
        choice stage
        datetime due_date
        datetime submitted_at
        memo ai_application_summary
        memo ai_conversation_summary
        string ai_decision_option_text
        memo ai_decision_comment
        memo ai_decision_basis
        datetime ai_decision_updated_at
    }
    ds_message {
        guid id PK
        memo body
        choice kind "Comment/Question/Answer/System"
        guid parent_message FK
    }
    ds_mention {
        guid id PK
        bool is_read
    }
    ds_participant {
        guid id PK
        choice role "Applicant/Decider/Contributor"
        datetime added_at
    }
    ds_decision {
        guid id PK
        memo rationale
        datetime decided_at
    }
    ds_decisioncard {
        guid id PK
        string card_instance_id
        string actor_aad_object_id
        string actor_upn
        choice status "Issued/Consumed/Superseded/Expired"
        datetime issued_at
        datetime consumed_at
        datetime superseded_at
    }
    ds_applicationresource {
        guid id PK
        string title
        string url
    }
```

### 2.2 テーブル定義（概要）

<!-- markdownlint-disable MD060 -->

| スキーマ名               | 表示名           | 種別               | 主要列                                                                                                                                                    |
| ------------------------ | ---------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ds_application`         | 申請             | 主                 | タイトル, 本文(Memo), カテゴリ(Lookup), 判断者(Lookup→SystemUser), ステージ(Choice), 希望期限, 提出日, AI申請概要, AI会話概要, AI推奨判断, AIコメント     |
| `ds_message`             | メッセージ       | 従属               | 申請(Lookup), 本文(Memo), 種別(Choice), 親メッセージ(Lookup→self)                                                                                         |
| `ds_mention`             | メンション       | 従属               | メッセージ(Lookup), 対象ユーザー(Lookup→SystemUser), 既読フラグ(Yes/No)                                                                                   |
| `ds_participant`         | 関係者           | 従属               | 申請(Lookup), ユーザー(Lookup→SystemUser), 役割(Choice), 追加者(Lookup→SystemUser), 追加日時                                                              |
| `ds_decision`            | 判断             | 従属               | 申請(Lookup), 判断者(Lookup→SystemUser), 判断結果(Lookup→`ds_decisionoption`), 理由(Memo), 確定日時                                                       |
| `ds_decisioncard`        | 判断カード発行   | 従属               | 申請(Lookup), cardInstanceId, actor AAD, actor UPN, 状態, 発行/消費/失効日時                                                                              |
| `ds_applicationresource` | 関連資料         | 従属               | 申請(Lookup), タイトル, URL, 説明(Memo)                                                                                                                   |
| `ds_delegationrequest`   | 担当変更要求     | 操作要求           | 申請(Lookup), 変更先判断者(Lookup→SystemUser), 変更前判断者, 状態, 処理日時, 結果                                                                          |
| `ds_delegationhistory`   | 担当変更履歴     | 監査履歴           | 要求・申請・実行者・変更前/後判断者(Lookup), 結果, 詳細, 処理日時                                                                                           |
| `ds_category`            | カテゴリ         | マスタ             | 名称, 説明, 推奨フォーマット(Memo), レギュレーション(Memo)。カテゴリごとに1つのAI判断用確認観点を保持する                                                 |
| `ds_decisionoption`      | 判断選択肢       | 固定システムマスタ | 名称, 説明, 並び順。固定値は `承認` / `却下` / `差し戻し`。フロー・Copilot Studio・Adaptive Card が名称で参照するため、運用中に追加・名称変更・削除しない |
| `SystemUser`             | システムユーザー | 標準               | （申請者 = `createdby` で取得、判断者・関係者は Lookup）                                                                                                  |

<!-- markdownlint-enable MD060 -->

### 2.3 列定義

| テーブル                 | 列論理名                   | 表示名           | 型           | 備考                                                  |
| ------------------------ | -------------------------- | ---------------- | ------------ | ----------------------------------------------------- |
| `ds_category`            | `ds_name`                  | カテゴリ名       | String       | 主列                                                  |
| `ds_category`            | `ds_description`           | 説明             | Memo         | 任意                                                  |
| `ds_category`            | `ds_template`              | 推奨フォーマット | Memo         | 申請入力支援用                                        |
| `ds_category`            | `ds_regulationtext`        | レギュレーション | Memo         | 任意。カテゴリ別AI判断で参照する複数行テキスト        |
| `ds_category`            | `ds_sortorder`             | 並び順           | Integer      | 一覧表示順                                            |
| `ds_decisionoption`      | `ds_name`                  | 判断名           | String       | 主列                                                  |
| `ds_decisionoption`      | `ds_description`           | 説明             | Memo         | 任意                                                  |
| `ds_decisionoption`      | `ds_sortorder`             | 並び順           | Integer      | 一覧表示順                                            |
| `ds_application`         | `ds_name`                  | タイトル         | String       | 主列                                                  |
| `ds_application`         | `ds_body`                  | 申請本文         | Memo         | 申請内容                                              |
| `ds_application`         | `ds_stage`                 | ステージ         | Choice       | Draft / Submitted / Decided                           |
| `ds_application`         | `ds_duedate`               | 希望期限         | DateOnly     | 任意                                                  |
| `ds_application`         | `ds_submittedat`           | 提出日時         | DateAndTime  | 任意                                                  |
| `ds_application`         | `ds_aiapplicationsummary`  | AI申請概要       | Memo         | AI 判断生成時の申請概要                               |
| `ds_application`         | `ds_aiconversationsummary` | AI会話概要       | Memo         | AI 判断生成時の会話概要。会話がない場合もその旨を保存 |
| `ds_application`         | `ds_aidecisionoptiontext`  | AI推奨判断       | String       | AI が推奨した判断選択肢名                             |
| `ds_application`         | `ds_aidecisioncomment`     | AI判断コメント   | Memo         | 判断コメントのたたき台                                |
| `ds_application`         | `ds_aidecisionbasis`       | AI判断根拠       | Memo         | リスク・類似案件などの補足 JSON またはテキスト        |
| `ds_application`         | `ds_aidecisionupdatedat`   | AI判断更新日時   | DateAndTime  | 任意                                                  |
| `ds_message`             | `ds_name`                  | 件名             | String       | 主列（短い要約）                                      |
| `ds_message`             | `ds_body`                  | 本文             | Memo         | 会話本文                                              |
| `ds_message`             | `ds_kind`                  | 種別             | Choice       | Comment / Question / Answer / System                  |
| `ds_mention`             | `ds_name`                  | 件名             | String       | 主列                                                  |
| `ds_mention`             | `ds_isread`                | 既読             | Boolean      | 初期値 false                                          |
| `ds_participant`         | `ds_name`                  | 件名             | String       | 主列                                                  |
| `ds_participant`         | `ds_role`                  | 役割             | Choice       | Applicant / Decider / Contributor                     |
| `ds_participant`         | `ds_addedat`               | 追加日時         | DateAndTime  | 任意                                                  |
| `ds_decision`            | `ds_name`                  | 件名             | String       | 主列                                                  |
| `ds_decision`            | `ds_rationale`             | 判断理由         | Memo         | 必須運用                                              |
| `ds_decision`            | `ds_decidedat`             | 判断日時         | DateAndTime  | 任意                                                  |
| `ds_applicationresource` | `ds_name`                  | タイトル         | String       | 主列                                                  |
| `ds_applicationresource` | `ds_url`                   | URL              | String(1000) | Link 用                                               |
| `ds_applicationresource` | `ds_description`           | 説明             | Memo         | 任意                                                  |
| `ds_delegationrequest`   | `ds_status`                | 処理状態         | Choice       | Pending / Processed / Rejected                        |
| `ds_delegationrequest`   | `ds_processedat`           | 処理日時         | DateAndTime  | フローが設定                                          |
| `ds_delegationrequest`   | `ds_resultmessage`         | 処理結果         | String(1000) | 利用者向けの安全な結果                                |
| `ds_delegationhistory`   | `ds_result`                | 処理結果         | Choice       | Succeeded / Rejected                                  |
| `ds_delegationhistory`   | `ds_detail`                | 結果詳細         | String(1000) | フローが追記                                          |
| `ds_delegationhistory`   | `ds_processedat`           | 処理日時         | DateAndTime  | フローが追記                                          |
| `ds_aidecision`          | `ds_applicationsummary`    | 申請の要約       | Memo         | 承認グループの申請のAI判断（1回の実行で1行。最新を表示） |
| `ds_aidecision`          | `ds_conversationsummary`   | 会話の要約       | Memo         |                                                       |
| `ds_aidecision`          | `ds_decisionoptiontext`    | 推奨する選択肢   | String(200)  |                                                       |
| `ds_aidecision`          | `ds_comment`               | コメント         | Memo         |                                                       |
| `ds_aidecision`          | `ds_basis`                 | 根拠             | Memo         | リスク・類似案件の JSON                               |
| `ds_aidecision`          | `ds_inputfingerprint`      | 材料の指紋       | String(100)  | 保存直前に材料が変わっていないかの照合用              |

> `ds_aidecision` は承認グループのアクセスチームにだけ共有し、所有者は承認グループの所有者へ移す。申請者・関係者は読めない。申請への関連は削除だけ連鎖し、共有・割り当ては連鎖しない。申請が下書きに戻るとプラグインが削除する（`docs/AI_DECISION_GROUP_ONLY.md`）。`ds_application` の `ds_ai*` 列は旧方式（承認グループなし）の申請の保存済み結果だけに使い、グループ付きの申請への書き込みはプラグインが拒否する。

> 過去設計で作成した `ds_type` / `ds_attachment` / `ds_status` / `ds_version` / `ds_replacedat` / `ds_replacedfromid` は廃止対象。既存環境では [scripts/migrate_cleanup_obsolete_metadata.py](../scripts/migrate_cleanup_obsolete_metadata.py) で削除済み。旧 AI 要約計画で作成した `ds_aisummary` / `ds_summaryupdatedat` / `ds_message.kind=AISummary` も [scripts/migrate_cleanup_old_ai_summary.py](../scripts/migrate_cleanup_old_ai_summary.py) で削除済み。

### 2.4 Lookup リレーション

| From                     | To                  | Lookup 列論理名       | 表示名       |
| ------------------------ | ------------------- | --------------------- | ------------ |
| `ds_application`         | `ds_category`       | `ds_categoryid`       | カテゴリ     |
| `ds_application`         | `systemuser`        | `ds_deciderid`        | 判断者       |
| `ds_message`             | `ds_application`    | `ds_applicationid`    | 申請         |
| `ds_message`             | `ds_message`        | `ds_parentmessageid`  | 親メッセージ |
| `ds_mention`             | `ds_message`        | `ds_messageid`        | メッセージ   |
| `ds_mention`             | `systemuser`        | `ds_targetuserid`     | 対象ユーザー |
| `ds_participant`         | `ds_application`    | `ds_applicationid`    | 申請         |
| `ds_participant`         | `systemuser`        | `ds_userid`           | ユーザー     |
| `ds_participant`         | `systemuser`        | `ds_addedbyid`        | 追加者       |
| `ds_decision`            | `ds_application`    | `ds_applicationid`    | 申請         |
| `ds_decision`            | `systemuser`        | `ds_deciderid`        | 判断者       |
| `ds_decision`            | `ds_decisionoption` | `ds_decisionoptionid` | 判断結果     |
| `ds_decisioncard`        | `ds_application`    | `ds_applicationid`    | 申請         |
| `ds_applicationresource` | `ds_application`    | `ds_applicationid`    | 申請         |
| `ds_delegationrequest`   | `ds_application`    | `ds_applicationid`    | 申請         |
| `ds_delegationrequest`   | `systemuser`        | `ds_requesteddeciderid` | 変更先判断者 |
| `ds_delegationrequest`   | `systemuser`        | `ds_previousdeciderid` | 変更前判断者 |
| `ds_delegationhistory`   | `ds_delegationrequest` | `ds_delegationrequestid` | 担当変更要求 |
| `ds_delegationhistory`   | `ds_application`    | `ds_applicationid`    | 申請         |
| `ds_delegationhistory`   | `systemuser`        | `ds_actorid`          | 実行者       |
| `ds_delegationhistory`   | `systemuser`        | `ds_previousdeciderid` | 変更前判断者 |
| `ds_delegationhistory`   | `systemuser`        | `ds_newdeciderid`     | 変更後判断者 |

### 2.5 Choice 値定義

**ステージ** (`ds_application.stage`):

| 値        | 名称      | 説明     |
| --------- | --------- | -------- |
| 100000000 | Draft     | 下書き   |
| 100000001 | Submitted | 提出済み |
| 100000004 | Decided   | 判断済み |

**役割** (`ds_participant.role`):

| 値        | 名称        | 説明                                               |
| --------- | ----------- | -------------------------------------------------- |
| 100000000 | Applicant   | 申請者（申請作成時に自動設定）                     |
| 100000001 | Decider     | 判断者（申請作成・編集時に自動設定）               |
| 100000003 | Contributor | 関係者（関係者タブから追加。役割選択UIなしで固定） |

> 旧設計の `CoDecider` (100000002) と `Observer` (100000004) は廃止。`scripts/migrate_remove_unused_roles.py` で削除済み。既存レコードがあれば Contributor に変換される。

**メッセージ種別** (`ds_message.kind`):

| 値        | 名称     | 説明                         |
| --------- | -------- | ---------------------------- |
| 100000000 | Comment  | 通常コメント                 |
| 100000001 | Question | 質問                         |
| 100000002 | Answer   | 回答                         |
| 100000003 | System   | システム投稿（参加者追加等） |

**判断カード状態** (`ds_decisioncard.status`):

| 値        | 名称       | 説明                               |
| --------- | ---------- | ---------------------------------- |
| 100000000 | Issued     | 最新の未使用カード                 |
| 100000001 | Consumed   | submit 成功後に消費済み            |
| 100000002 | Superseded | 再発行により無効化されたカード     |
| 100000003 | Expired    | 有効期限切れとして無効化したカード |

**担当変更要求状態** (`ds_delegationrequest.status`): Pending (100000000) / Processed (100000001) / Rejected (100000002)。

**担当変更履歴結果** (`ds_delegationhistory.result`): Succeeded (100000000) / Rejected (100000001)。

### 2.6 マスタ初期値

**カテゴリ** (`ds_category`): 顧客案件 / 部内案件 / 課内案件 / 他部署案件 / 事務処理

各初期カテゴリには `ds_regulationtext` のデモ用初期値を持たせる。Code Apps 初回起動時の初期補完では、カテゴリが空の場合に初期カテゴリとレギュレーションを作成する。既存環境で標準カテゴリ名が存在し、`ds_regulationtext` が空の場合は、利用者が手入力した値を上書きせず、空の標準カテゴリだけ初期レギュレーションを補完する。

**判断選択肢** (`ds_decisionoption`): 承認 / 却下 / 差し戻し

`ds_decisionoption` は固定システムマスタとして扱う。Code Apps、Power Automate、Copilot Studio、Adaptive Card 判断確定処理はこの3名称を契約として参照するため、通常運用で追加・名称変更・削除しない。判断コメント内で条件や追加確認事項を表現し、判断選択肢そのものは増やさない。

通常のソリューションエクスポートでは `ds_category` / `ds_decisionoption` のテーブル定義は含まれるが、通常テーブルの行データは含まれない。ソリューションインポート版では、Code Apps 初回起動時に `ds_category` が空の場合は初期カテゴリと初期レギュレーションを作成し、`ds_decisionoption` は固定3件の不足分を自動補完する。

---

## 3. UI 設計（Code Apps）

### 3.1 画面構成

| #   | 画面               | ロール       | 主要機能                                                                |
| --- | ------------------ | ------------ | ----------------------------------------------------------------------- |
| 1   | 申請リスト         | 申請者       | 自分が起票した申請を作成・確認                                          |
| 2   | 申請作成・編集     | 申請者       | カテゴリ選択でフォーマット切替、AI による論点補完、関連リンク登録       |
| 3   | 判断キュー         | 判断者       | 自分が判断者の申請を確認                                                |
| 4   | 申請詳細           | 両者         | 申請本文、関連資料、スレッドビュー、関係者一覧、判断記入、AI 判断カード |
| 5   | 通知センター       | 全員         | 自分宛メンション一覧（既読/未読切替）                                   |
| 6   | 負荷ダッシュボード | 管理者・経営 | 判断者別の保有件数・平均判断日数・停滞件数                              |

### 3.2 申請詳細画面の主要要素

- **申請本文パネル**: タイトル、カテゴリ、希望期限、ステージ、判断者
- **関連資料パネル**: 関連リンクの追加、表示、確認付き削除。追加モーダルの「説明を生成」で
  URL 先の資料を読んで説明文を作り、**説明欄の末尾へ追記する**（上書きしない。`説明 *` は必須項目）
- **AI 判断カード**: 判断タブ右側に申請概要、会話概要、推奨判断、コメント、リスク、類似案件を表示。承認グループの人と管理者にだけ表示し、「AI判断更新」ボタンは担当の判断者にだけ出す
- **スレッドビュー**: 時系列・ネスト返信、メンション補完（@user）
- **メンション作成**: コメント投稿時に申請者・判断者・関係者から対象ユーザーを任意選択し、`ds_message` 作成後に `ds_mention` を作成する
- **関係者パネル**: 役割別リスト、追加ボタン（権限者のみ）
- **判断タブ**: 最新判断結果と理由の表示。未判断かつログインユーザーが判断者でステージが提出済みの場合のみ、判断選択肢、理由入力（必須）、確定ボタンを表示

### 3.3 ステージ操作ルール

- ステージ操作の主体は申請者とする。
- 申請者が申請作成・編集フォームで選べるステージは `Draft`（下書き）と `Submitted`（提出済み）のみ。
- フォームではラジオボタンでステージを選択し、初期値は `Draft` とする。
- `Submitted`（提出済み）になった申請は、通知重複を避けるため通常編集を禁止する。申請者本人が変更できるのは `Draft`（下書き）へ戻す操作だけとする。
- `Decided`（判断済み）は `ds_decision` 作成後に `Decision_OnCreated` が自動設定する。ただし判断選択肢が「差し戻し」の場合は、申請者が修正できるよう `Draft`（下書き）へ戻し、`ds_submittedat` をクリアする。
- 差し戻し後に再提出された申請は、過去の `ds_decision` を残したまま新しい判断を追加できる。判断入力フォームの表示可否は最新判断の有無ではなく、現在ステージが `Submitted` かつログインユーザーが判断者かで判定する。
- 判断タブの入力フォームは、設定された判断者本人かつ `Submitted`（提出済み）の申請にのみ表示する。
- 取り下げ専用ステージは持たず、不要な申請は確認モーダル付きの申請削除で扱う。

### 3.4 関連資料リンクルール

- 申請者は下書き中および提出後も、権限がある申請に対して関連リンクを追加できる
- 関連資料はリンクのみを扱い、ファイル添付・種別・ステータスは Code Apps の操作対象外とする
- 不要な関連リンクは確認モーダルを経由して削除する

### 3.5 技術スタック

- TypeScript + React + Vite
- Tailwind CSS + shadcn/ui
- TanStack React Query
- Power Apps Code SDK（Dataverse 接続）

---

## 4. Power Automate フロー

### 4.1 フロー一覧

<!-- markdownlint-disable MD060 -->

| フロー名                             | 目的                                               | トリガー                                                                  |
| ------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------- |
| `Participant_OnCreated_GrantAccess`  | 関係者追加時に対象申請を共有する                   | Dataverse: `ds_participant` 行追加                                        |
| `Participant_PreDelete_RevokeAccess` | 関係者削除前に対象申請と判断結果の共有を外す       | Power Apps V2: Code Apps から申請 ID・ユーザー ID・関係者 ID を渡して起動 |
| `Application_OnSubmitted`            | 申請提出時に判断者・関係者へ通知する               | Dataverse: `ds_application` 行変更                                        |
| `Decision_OnCreated`                 | 判断確定時にステージ整合・判断結果共有・通知を行う | Dataverse: `ds_decision` 行追加                                           |
| `Mention_OnCreated`                  | メンション対象ユーザーへ通知する                   | Dataverse: `ds_mention` 行追加                                            |
| `Application_StalledReminder`        | 期限超過または停滞申請を判断者へリマインドする     | Recurrence: 毎朝 9:00 JST                                                 |
| `Application_GenerateAiDecision`     | アプリが集めた材料で AI 判断を生成して返す（保存はアプリ） | Power Apps V2: 担当の判断者が申請を開いたとき / 「AI判断更新」ボタン |
| `Application_DelegationRequest_OnCreated` | Submitted申請の判断担当を安全に変更する       | Dataverse: `ds_delegationrequest` 行追加                                  |
| `ApplicationResource_DescribeLink`   | 関連資料の URL を読んで説明文を生成する（G13）     | Power Apps V2: Code Apps の「説明を生成」ボタン                           |
| `post_application_message`           | エージェントが申請の会話へ投稿する                 | Copilot Studio エージェントのツール呼び出し                               |
| `issue_decision_card`                | 判断確定用の Adaptive Card を発行する              | Copilot Studio エージェントのツール呼び出し                               |
| `confirm_decision`                   | カードの submit を受けて `ds_decision` を作成する  | Copilot Studio エージェントのツール呼び出し                               |
| `Get_ApplicationDetailUrl`           | 申請詳細の URL を環境変数から組み立てて返す        | Copilot Studio エージェントのツール呼び出し（`Skills` トリガー）          |

<!-- markdownlint-enable MD060 -->

**この表が正本。** 下3本は Copilot Studio 用の agent flow で、設計の詳細は 6.3 にある。

> **本数を書かない。** 環境には他に、プラットフォームが環境作成時に入れる
> マネージドの下書きフロー（`SLAInstanceMonitoringWarningAndExpiryFlow` など）も存在する。
> 数を書くと、**プラットフォームが1本足した瞬間に嘘になる。**
> 実環境と突き合わせるときは `workflow` を `category = 5 and statecode = 1` で引き、
> **上の名前と照合する**（2026-08-16 に MinoDev2 で照合し、全13本が一致）。

### 4.2 フロー設計詳細

<!-- markdownlint-disable MD060 -->

| フロー名                             | 主な条件                                                                                                | 主なアクション                                                                                                                                                                                                                                                                                                          | 必要な接続                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `Participant_OnCreated_GrantAccess`  | `_ds_applicationid_value` と `_ds_userid_value` がある                                                  | Dataverse `PerformUnboundAction` で `Target` に対象 `ds_application` を渡し、`GrantAccess` を実行する。権限は `ReadAccess` + `AppendToAccess`                                                                                                                                                                           | Dataverse                                      |
| `Participant_PreDelete_RevokeAccess` | 申請 ID とユーザー ID がある。`RevokeAccess` 成功後に Code Apps が `ds_participant` を削除する          | Dataverse `PerformUnboundAction` で対象 `ds_application` の共有を解除し、対象申請の既存 `ds_decision` 直接共有も解除する。成功/失敗を Code Apps に返す                                                                                                                                                                  | Dataverse                                      |
| `Application_OnSubmitted`            | `ds_stage` が Submitted                                                                                 | 判断者と関係者を取得し、Outlook メール通知。関係者通知では判断者を除外し、判断者が `ds_participant` に登録済みでも同一メールを重複送信しない。Teams チャネル設定がある場合はチャネルにも投稿                                                                                                                            | Dataverse, Microsoft Teams, Office 365 Outlook |
| `Decision_OnCreated`                 | 申請 Lookup がある                                                                                      | 申請、判断者、判断選択肢、関係者を取得する。判断選択肢から次ステージを導出し、`ds_application.ds_stage` を更新する。`差し戻し` の場合だけ `ds_submittedat` をクリアする。通知前に当該 `ds_decision` を申請者・関係者へ `ReadAccess` 共有し、共有後に Outlook メール通知。Teams チャネル設定がある場合はチャネルにも投稿 | Dataverse, Microsoft Teams, Office 365 Outlook |
| `Mention_OnCreated`                  | 対象ユーザー Lookup がある、`ds_isread` が false                                                        | メッセージと申請を取得し、対象ユーザーへ Outlook メール通知。Teams チャネル設定がある場合はチャネルにも投稿                                                                                                                                                                                                             | Dataverse, Microsoft Teams, Office 365 Outlook |
| `Application_StalledReminder`        | `ds_stage` が Submitted、希望期限超過または `ds_submittedat` から 3 日以上経過。`modifiedon` は使わない | 対象申請ごとに判断者を取得し、Outlook メールで通知。Teams チャネル設定がある場合はチャネルにも投稿                                                                                                                                                                                                                      | Dataverse, Office 365 Outlook, Microsoft Teams |
| `Application_GenerateAiDecision`     | 入力は材料の JSON 文字列1つ。Dataverse の読み書きはしない | `DecisionRecommendation` を実行し、結果の JSON を `message` に入れて返す。失敗時は `ok=false` を返す |
| `Application_DelegationRequest_OnCreated` | 要求がPending、申請がSubmitted、実行者が現在担当または`ds_Admin`、変更先が有効な`DecisionFlow-Deciders` | `createdby`を実行者として再評価し、判断者を1名へ更新。要求と専用履歴へ結果を残し、成功後に新旧担当者と申請者へメール通知する。トリガー同時実行数は1。 | Dataverse, Office 365 Outlook |
| `ApplicationResource_DescribeLink` | サイト URL とファイルの指し方（パス、または共有リンクを符号化した `u!…`）が渡される | **呼び出した本人の資格で** SharePoint を読む。共有リンクは `_api/v2.0/shares` で解決し、25 MB 以下なら中身を取得。AI Builder `ResourceDescription` でテキストを抽出し、`ResourceDescriptionText` で説明文を書く。生成した説明は Code Apps 側で**説明欄の末尾に追記**する（上書きしない） | SharePoint（**invoker**）, Dataverse, AI Builder |
| `post_application_message` | 実行者がサインイン中の本人（invoker・`EqualUserId`）と一致し、本文が空でなく、申請が存在し、**承認グループの申請ではない**（グループの申請はアプリの会話欄から投稿する。2026-12-16） | エージェントの発話ではなく**認証済みユーザー変数**から渡された実行者で `ds_message` を作成する。境界は [AGENT_WRITE_BOUNDARY.md](AGENT_WRITE_BOUNDARY.md) | Dataverse |

<!-- markdownlint-enable MD060 -->

補足: `Application_OnSubmitted` は Dataverse トリガーの `subscriptionRequest/message: 4`（Create or Update）を使う。これにより、新規作成時点で Submitted の申請と、既存申請が Submitted に更新されたケースを 1 本のフローで扱う。申請作成時に判断者も `ds_participant` の Decider ロールで登録されるため、参加者ループ側では判断者 Lookup と一致するユーザーを除外する。

### 4.3 アクセス制御フローの詳細

`Participant_OnCreated_GrantAccess` は、`ds_participant` が作成されたタイミングで対象ユーザーに申請レコードを共有する。

付与するアクセス権:

- `ReadAccess`: 参加した申請を閲覧するため
- `AppendToAccess`: 共有された申請を Lookup 先としてメッセージや関連リンクなどの従属レコードを作成できるようにするため

`Participant_PreDelete_RevokeAccess` は、関係者削除前に Code Apps から明示的に呼び出す。
Code Apps から呼ばれるフローの実行には、**Dataverse のセキュリティロール**（App Opener 相当。
`ds_Applicant` / `ds_Decider` / `ds_Admin` が満たす）**と Power Automate の Run only users の両方**が要る
（`docs/DEPLOY_SETUP.md` 9-4）。編集権限（Owner）は開発・運用担当者に限定する。

> 2026-08-16: 一度「run-only は不要」と訂正したが、**実測で覆った**。
> Learn の制約表に記載が無いことを「不要」の根拠にしたのが誤りで、
> 実行専用ユーザー未設定のフローは `install` が 403 になり呼び出せなかった。

`Decision_OnCreated` は、判断結果 `ds_decision` が作成されたタイミングで当該判断レコードへの `ReadAccess` を申請者と関係者へ付与する。`ds_decision` は判断者が作成する子レコードのため、申請者が親申請を所有していても判断レコード自体は自動では読めない。通知メールを送る前に `GrantAccess` を実行し、申請者・関係者がリンク先の申請詳細で最新判断結果を読めるようにする。

削除前 revoke の処理順:

1. Code Apps が削除対象の `ds_participantid`、`ds_applicationid`、`systemuserid` を保持する
2. Code Apps が Power Apps V2 トリガーの `Participant_PreDelete_RevokeAccess` を呼び出す
3. フローが対象 `ds_application` に `RevokeAccess` を実行する
4. フローが対象申請に紐づく既存 `ds_decision` を列挙し、削除対象ユーザーへの直接 `ReadAccess` を `RevokeAccess` する
5. フローが成功/失敗を Code Apps に返す
6. 成功時のみ Code Apps が `ds_participant` を削除する
7. 失敗時は関係者レコードを残し、ユーザーにエラーを表示する

### 4.4 通知フローの本文方針

通知は Outlook メールを標準とし、Teams は `.env` にチャネル ID が設定されている場合だけチャネル投稿を追加する。

通知に含める情報:

- 申請タイトル
- ステージまたはイベント種別
- 判断者またはメンション対象者
- 希望期限
- 申請詳細へのリンク
- 次に取るべき行動

通知メール内の環境依存リンクは、フロー定義に固定値として埋め込まない。通知フローは以下のソリューション環境変数を実行時に読み取る。

| 環境変数スキーマ名          | 用途                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ds_DecisionFlowAppBaseUrl` | Outlook メールの「申請を開く」リンクの Code Apps URL ベース／Copilot Studio エージェントの `Get_ApplicationDetailUrl` 解決元 |
| `ds_CopilotTeamsAppId`      | Outlook メールの「申請について相談する」Teams チャットリンクの botChannelRegistrationAppId                                   |

ソリューションインポート先では、この 2 つを対象環境の値に設定する。チャット起動プロンプトには Code Apps URL を含めず、申請タイトルだけを渡す。

### 4.5 AI 判断生成の起動条件

承認グループ専用（2026-12-16、`docs/AI_DECISION_GROUP_ONLY.md`）。

- 担当の判断者が提出済みの申請を開いたとき、AI判断がまだ無ければ1回だけ自動で実行する。判断タブの「AI判断更新」から再実行できる（担当の判断者だけ）。
- 材料（申請・関連資料・会話・判断選択肢・提出時の規程・同じ承認グループの決裁済み案件を最大30件）は、アプリが操作している本人の権限で読む。フローは AI を呼んで結果を返すだけで、保存はアプリが本人として `ds_aidecision` に行う。作れるかどうかはプラグインが判定する（担当の判断者・承認グループに登録済み・提出済み）。
- 保存の直前に申請を読み直し、材料の指紋が変わっていれば保存しない。類似案件は、アプリが渡した過去案件と件名が一致するものだけを保存する。
- 申請者向けの提出前AI確認・提出時AI判断は廃止した。旧方式（承認グループなし）の申請は、保存済みの結果を表示するだけで新しく実行しない。
- `Application_GenerateAiDecision` は Power Apps V2 のインスタントフロー。Code Apps 利用者には Dataverse のセキュリティロールと Power Automate の run-only 実行権限の**両方**が要る（`docs/DEPLOY_SETUP.md` 9-4）。
- AI Builder の出力は `structuredOutput` 直下と `structuredOutput.recommendation` 配下の両方を許容し、推奨判断は `recommendedOption` / `recommendedDecision` / `suggestedDecision`、コメントは `comment` / `recommendationReason` の両方を読み取る。
- 会話ログが一定数たまったら要約する自動要約バッチは実装しない。

### 4.6 必要な接続（事前作成）

Phase 2.5 実装前に、対象環境で以下の接続を Power Automate UI から作成しておく。API で接続の自動作成は行わない。

- Dataverse
- Microsoft Teams
- Office 365 Outlook
- AI Builder（`Application_GenerateAiDecision` 実装時）
- SharePoint（`ApplicationResource_DescribeLink` 実装時）

> **SharePoint 接続だけは意味が違う。** 他の接続は所有者の資格で動くが、
> このフローは `runtimeSource: "invoker"` で**呼び出した本人の接続**を使う。
> ここで作る接続は**設計時の束ね先**でしかなく、実行時は利用者ごとの接続に差し替わる。
> つまり**利用者それぞれが自分の SharePoint 接続を持つ**ことになる（詳細は 8.7）。

---

## 5. AI Builder プロンプト

<!-- markdownlint-disable MD060 -->

| プロンプト                           | 入力                                                       | 出力 (JSON)                                                                                                        |
| ------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **DecisionRecommendation**（AI判断） | 申請 + 関連資料一覧 + 会話履歴 + 過去類似案件 + 判断選択肢 | `{applicationSummary, conversationSummary, recommendedOption, comment, risks: [{category, detail}], similarCases}` |
| **ResourceDescription**（資料の抽出） | `File`（ドキュメント） + `FileName` | テキスト（抽出した全文、または `EXTRACT_FAILED`） |
| **ResourceDescriptionText**（説明文） | `fileName` + `documentText` | テキスト（2〜4文の説明文） |

<!-- markdownlint-enable MD060 -->

`IssueExtraction`（論点抽出）は将来候補。2026-05-03 時点では作成・デプロイしていない。

### 5.1 資料の説明生成を2本に分けている理由

**code interpreter を有効にすると、生成された Python の戻り値がそのまま出力になり、
モデルが文章を書く段が消える。** 2026-08-16 に実測した。

| プロンプト | code interpreter | 消費クレジット | 何をしているか |
| --- | --- | --- | --- |
| `ResourceDescription` | ON | **0** | 署名済みの Python を走らせるだけ。**モデルを呼んでいない** |
| `ResourceDescriptionText` | OFF | 7.5 | 言語モデルが説明文を書く |

Office ファイル（`.pptx` / `.docx` / `.xlsx`）をドキュメント入力として扱うには
code interpreter が要る。だが入れるとモデルが黙る。**この2つを1本で両立できない。**

**この2本は UI でしか作成・編集できない。** code interpreter 付きのプロンプトは
プラットフォームが発行する署名を持ち、`AIModelPublish` で再現できない。
`scripts/deploy_resource_description_flow.py` は検査だけを行い、
形が違えば**貼るべき指示文を出力して落ちる**（潰した経路は同スクリプトの docstring）。

`DecisionRecommendation` の出力例:

```json
{
  "applicationSummary": "申請の目的、背景、依頼内容を判断者向けに3〜5文で要約する。",
  "conversationSummary": "会話履歴がある場合は論点、追加確認、合意事項を要約する。会話履歴がない場合は『提出時点では会話履歴はありません。』と返す。",
  "recommendedOption": "承認",
  "comment": "推奨判断の理由を、判断者がそのまま判断コメントのたたき台にできる粒度で記述する。",
  "risks": [
    {
      "category": "確認事項",
      "detail": "追加確認が必要なリスクや前提条件"
    }
  ],
  "similarCases": [
    {
      "title": "過去類似案件名",
      "decision": "承認",
      "reason": "今回の申請と類似している点"
    }
  ]
}
```

---

## 6. Copilot Studio エージェント

### 6.1 エージェント仕様

| 項目       | 値                              |
| ---------- | ------------------------------- |
| 名前       | DecisionFlow Assistant          |
| スキーマ名 | `ds_DecisionFlowAssistant`      |
| モード     | 生成オーケストレーション        |
| 公開先     | Teams / Microsoft 365 Copilot   |
| 認証       | Microsoft Entra ID ユーザー認証 |

### 6.2 主要なユースケース

| ユーザー発話例                     | エージェントの動作                                         |
| ---------------------------------- | ---------------------------------------------------------- |
| 「判断待ちの申請を教えて」         | 提出済み申請を利用者の参照可能範囲で一覧表示               |
| 「この申請の概要を教えて」         | 申請本文・AI申請概要・会話履歴から背景、目的、論点を要約   |
| 「関連資料リンクを教えて」         | `ds_applicationresource` のリンクを一覧表示                |
| 「過去の類似案件は？」             | 過去の判断済み申請と判断理由を検索し、共通点・相違点を提示 |
| 「判断コメントのドラフトを作って」 | 推奨判断、根拠、リスク、判断コメント案を生成               |
| 申請情報が不足している             | Code Apps の申請リンクまたは申請タイトルの貼り付けを促す   |

### 6.3 ツール構成

- **ナレッジ**: Dataverse `ds_application` / `ds_message` / `ds_applicationresource` / `ds_decision` / `ds_decisionoption`
- **判断確定ツール**: Generative Orchestration は維持し、判断確定カードの表示・submit 受信だけ専用 Adaptive Card Topic で扱う。Power Automate agent flow は `issue_decision_card` と `confirm_decision` を提供する。
- **申請詳細リンクツール**: Power Automate agent flow `Get_ApplicationDetailUrl` を `Skills` トリガーで提供する。エージェントは申請を案内するときにこのツールを呼び出し、戻り値の `applicationUrl` をユーザーに提示する。ツールは `ds_DecisionFlowAppBaseUrl` を Dataverse の `environmentvariabledefinitions` / `environmentvariablevalues` から実行時解決し、`?deepLink=%2Fapplications%2F{applicationId}` を付加する。環境変数未設定時は空文字列を返し、エージェントは Code Apps の申請詳細画面で確認するよう案内する。Instructions に固定 URL は埋め込まない。
- **会話投稿ツール**: Power Automate agent flow `post_application_message` を提供する。**実行者はエージェントの推論ではなく認証済みユーザー変数（`System.User.Id` / `System.User.PrincipalName`）から渡す。** 会話本文から組み立ててはならない。許可する操作の範囲は [AGENT_WRITE_BOUNDARY.md](AGENT_WRITE_BOUNDARY.md)
- **カード責務**: Adaptive Card JSON は Copilot Studio 側に保持し、schema 1.5 と `Action.Submit` のみを使う。Power Automate はカード表示 JSON を所有しない。
- **正本イベント**: Copilot Studio のカード処理は `ds_decision` を作成し、`ds_application` を直接更新しない。案件ステージ・通知は `Decision_OnCreated` に委譲する。
- **通知連携**: `Application_OnSubmitted` / `Application_StalledReminder` の Outlook メールに、Teams エージェント会話へのディープリンクを追加可能。リンク設定はソリューション環境変数 `ds_DecisionFlowAppBaseUrl` / `ds_CopilotTeamsAppId` から実行時に読み取る。

---

## 7. シーケンス図

```mermaid
sequenceDiagram
    participant 申 as 申請者
    participant 判 as 判断者
    participant 関 as 関係者
    participant App as Code Apps
    participant DV as Dataverse
    participant Flow as Power Automate
    participant AI as AI Builder
    participant SP as SharePoint
    participant CS as Copilot Studio

    申->>App: 申請作成
    App->>DV: ds_application 作成
    App->>DV: ds_applicationresource 作成<br/>関連リンク
    DV-->>Flow: ①申請提出通知トリガー
    Flow->>判: Outlook メール通知<br/>Teams チャネル設定時はチャネル投稿

    判->>App: スレッドに質問投稿（@申請者）
    App->>DV: ds_message + ds_mention 作成
    DV-->>Flow: ④メンション通知トリガー
    Flow->>申: Outlook メール通知<br/>Teams チャネル設定時はチャネル投稿

    申->>App: 回答投稿（@関係者を追加）
    App->>DV: ds_participant 追加 + ds_message

    判->>App: 提出済みの申請を開く（AI判断が無ければ自動）/ AI判断更新
    App->>DV: 申請+会話+資料+同じグループの決裁済み案件を本人の権限で取得
    App->>Flow: Application_GenerateAiDecision 実行（材料のJSON）
    Flow->>AI: DecisionRecommendation 実行
    AI-->>Flow: 申請概要+会話概要+推奨判断JSON
    Flow-->>App: 結果JSON
    App->>DV: ds_aidecision を本人として作成（プラグインが判定・チーム共有）

    申->>App: 資料URLを貼り「説明を生成」
    App->>Flow: ApplicationResource_DescribeLink 実行
    Flow->>SP: 申請者本人の資格で読む（invoker）
    SP-->>Flow: ファイルの中身
    Flow->>AI: ResourceDescription で抽出
    AI-->>Flow: 抽出テキスト
    Flow->>AI: ResourceDescriptionText で説明文
    AI-->>Flow: 説明文
    Flow-->>App: 説明文
    App->>App: 説明欄の末尾へ追記（上書きしない）

    判->>App: 判断確定
    App->>DV: ds_decision 作成
    DV-->>Flow: ③判断確定通知トリガー
    Flow->>申: Outlook メール通知<br/>Teams チャネル設定時はチャネル投稿
    Flow->>関: Outlook メール通知<br/>Teams チャネル設定時はチャネル投稿
```

---

## 8. セキュリティ

### 8.1 設計方針: ロール × Share API のハイブリッド

- **セキュリティロール** = 「職位」を表す権限（判断者・管理者の全体閲覧権など）
- **`ds_participant` テーブル** = 「個別案件の参加者」を表すデータ（通知対象・案件単位の役割）
- **Share API** = 申請者・関係者の案件単位閲覧を補完する行レベル共有

### 8.2 セキュリティロール定義

- `ds_Applicant`（申請者）: 全社員に付与。`ds_application` は User: Read/Create/Write/Delete（自分の申請のみ）、`ds_message` は User: Read/Create、`ds_decision` は通常ロールでは User: Read。判断者が作成した判断結果は `Decision_OnCreated` の `GrantAccess` により当該レコードだけ閲覧可能、`ds_participant` は User: Read。
- `ds_Decider`（判断者）: DecisionFlow-Deciders グループのメンバーに付与。`ds_application` は Organization: Read（全申請閲覧可）、`ds_message` は Organization: Read、`ds_decision` は Organization: Read + User: Create/Write、`ds_participant` は Organization: Read。
- `ds_Admin`（管理者）: 経営・管理者に付与。`ds_application`、`ds_message`、`ds_decision`、`ds_participant` は Organization: 全権限。

`ds_applicationresource` は申請に紐づく根拠資料のため、`ds_application` と同等の閲覧範囲を適用する。

### 8.3 判断者の管理: M365 グループ + Dataverse グループチーム

```mermaid
flowchart LR
    A[Teams チーム作成] --> B[M365 グループ<br/>DecisionFlow-Deciders]
    B --> C[Dataverse グループチーム<br/>自動同期]
    C --> D[ds_Decider ロール付与]
    E[ユーザーをグループに追加] --> B
    D -.Org Read.-> F[全申請を閲覧可能]
```

**運用手順**:

1. Teams で「DecisionFlow-Deciders」チームを作成（M365 グループが自動生成）
2. Power Apps 管理センターで Dataverse グループチームを作成し、当該 M365 グループと紐付け（メンバーシップ種別: Members and guests）
3. グループチームに `ds_Decider` ロールを付与
4. 以降、Teams にメンバー追加するだけで判断者権限が付与される

### 8.4 申請者の閲覧範囲

- 申請者は **自分の申請のみ閲覧可能**（他者の過去申請は見えない）
- 関係者に追加された場合のみ、当該申請を案件単位で閲覧可能
  - Power Automate で対象ユーザーに **`Share` API**（GrantAccess）で当該申請レコードへの Read 権を付与
  - `ds_application` から子テーブル（`ds_participant`, `ds_message`, `ds_decision`, `ds_applicationresource`）への リレーションは Cascade Share が設定されており、申請の共有時に既存子レコードも自動的に共有される（`scripts/migrate_cascade_share.py` で適用）
    - 判断結果 `ds_decision` は判断作成時にも申請者・関係者へ直接 `ReadAccess` を付与する。これにより、申請共有後に作成された判断結果もリンク先で読める
  - 関係者削除時は、Code Apps が削除前に Power Automate を呼び出して `Share` を Revoke し、成功後に `ds_participant` を削除

### 8.5 関係者参加と通知

- 申請者・判断者は申請作成時に自動で `ds_participant` に登録（それぞれ Applicant / Decider ロール）
- メンションだけでは `ds_participant` への自動追加や `Share` 付与は行わず、通知と既読管理だけを行う
- 関係者として閲覧権を付与する場合は、申請詳細の関係者追加操作で `ds_participant` を Contributor ロールで作成し、`Participant_OnCreated_GrantAccess` で対象申請を共有する
- 関係者追加時は `addParticipantWithMention` メソッドが System メッセージと Mention を作成し、追加対象者に通知する。Mention の `ownerid` は target ユーザーに設定され、本人が既読化できるようにしている
- マスタ管理画面は全ユーザーに表示する。`ds_category` は `ds_Admin` / `ds_Decider` のみ追加・編集・削除でき、申請者はカテゴリ別レギュレーションを読取り専用で参照する。`ds_decisionoption` は固定システムマスタとして全ロール参照のみとし、追加・編集・削除しない

### 8.6 SharePoint 上の資料は Dataverse のロールで守れない

**`ds_*` ロールが効くのは Dataverse の中だけ。** 関連資料の実体は SharePoint / OneDrive にあり、
そこは Dataverse の外にある。利用者が URL を貼って「説明を生成」を押す機能は、
**作り方を間違えると「URL を貼るだけで、本来読めないファイルが読める」穴になる。**

| | 許可する | 拒否し続ける |
| --- | --- | --- |
| 読める範囲 | **呼び出した本人が既に読めるファイルだけ** | 本人が読めないファイル（所有者の資格で読まない） |
| 誰が使えるか | `ds_Applicant` / `ds_Admin`（`canManageApplicationResources`） | 判断者（そもそも `ds_description` を書けない） |
| 書き込む先 | `ds_applicationresource.ds_description` のみ | 申請本文・判断・その他のテーブル |
| 共有リンクの引き換え | **行わない** | `Prefer: redeemSharingLink` を送らない |

#### 守る仕組み: SharePoint 接続だけ `invoker` にする

フローの接続参照は**コネクタごとに資格を変えられる**。

| コネクタ | `runtimeSource` | 誰の資格で動くか |
| --- | --- | --- |
| SharePoint | **`invoker`** | **呼び出した本人** |
| Dataverse | `embedded` | 接続所有者（従来どおり） |

1つでも SharePoint 側が `embedded` に落ちると、**呼び出しは成功したまま管理者の資格で読む**。
画面上は何も異常が見えないので、`deploy_resource_description_flow.py` が配備のたびに
**接続参照のキー集合・`runtimeSource`・束ね方・`redeem` の不在**を検査する。

**ただし検査は「設定されていること」しか示さない。** 実行時に本人の資格で動く証明にはならないので、
フローの応答に `actingAs`（`_api/web/currentUser` の戻り）を持たせ、**実機で本人の UPN が返ることを確認する**。

#### 未受諾の共有リンクは解決に失敗してよい

Graph の `shares` は `Prefer: redeemSharingLink` でリンクを引き換え、恒久的なアクセス権を与えられる。
**送らない。** 送れば「貼っただけで権限が付く」装置になり、上の表の前提が崩れる。
本人が未受諾のリンクが読めないのは**正しい挙動**で、直す対象ではない。
UI は「失敗しました」ではなく「まだ開けません」と伝える。

### 8.7 別テナントへのソリューション移送

| 項目                              | ソリューション移送 | 備考                                             |
| --------------------------------- | ------------------ | ------------------------------------------------ |
| セキュリティロール定義            | ✅                 | 権限マトリクスごと移送される                     |
| テーブル・列・リレーション        | ✅                 | 標準                                             |
| Code Apps / フロー / エージェント | ✅                 | 標準                                             |
| 接続参照（Connection Reference）  | ✅ 定義のみ        | 接続実体は移送先で再作成                         |
| 環境変数（Environment Variables） | ✅                 | 値は移送先で上書き（環境固有値はここに切り出す） |
| ロールとユーザーの紐付け          | ❌                 | テナント固有のユーザー ID。再割当が必要          |
| Dataverse グループチーム          | ❌                 | M365 グループ Object ID がテナント固有           |
| M365 グループ自体                 | ❌                 | Dataverse 管理外。Graph API or Teams で別途作成  |
| Share API による行レベル付与      | ❌                 | データ層のため対象外                             |
| **AI Builder プロンプト**         | ✅ 実測では再作成不要 | `ResourceDescription`（code interpreter 付き）はプラットフォーム発行の署名（geography / cluster が焼き込まれる）を持つため理論上は移送先での再作成が必要とされていたが、2026-08-20 に MinoDev2（作成元）→ MinoDev（別テナント）へ管理対象ソリューションでエクスポート・インポートし、**プロンプトを作り直さずに** 資料の説明生成（G13）が動作することを実機確認した。プロンプト作成自体は引き続き UI 限定（`docs/DEPLOY_SETUP.md` 8-1）。別 geography／別クラスタへの移送では未検証 |
| 利用者ごとの SharePoint 接続      | ❌                 | `invoker` で動くため、**利用者それぞれが自分の接続を作る**必要がある |

**移送手順（推奨）**:

1. 開発テナントから **Managed Solution** でエクスポート
2. 本番テナントにインポート
3. M365 グループ `DecisionFlow-Deciders` を新テナントで作成（Teams UI 推奨）
4. Power Platform 管理センターで Dataverse グループチームを手動作成し、`DecisionFlow-Deciders` に紐付ける
5. 作成した Dataverse グループチームに `ds_Decider` ロールを手動付与する
6. Power Automate 接続を再作成（Dataverse / Outlook / Teams）
7. Code Apps の `power.config.json` を `npx power-apps init` で再生成
8. Copilot Studio の公開先（Teams チャネル等）を再設定
