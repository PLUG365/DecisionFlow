# セットアップ手順（デプロイ版）

ソースコードから DecisionFlow を構築・改修する場合の手順です。初めて環境を作る場合は、CLI 実行だけでは完結せず、Power Apps / Power Automate / Power Platform 管理センターでの手動操作が必要です。

> **エントリーポイント:** このドキュメントは [README.md](../README.md) から参照されます。Power Platform 環境の前提・セットアップ方法の選び方は README を参照してください。ソリューションインポート版だけで十分な場合はこのドキュメントは不要です。

## 1. 事前に必要なもの

- Windows + PowerShell
- Node.js 20 系以上
- Python 3.11 系以上
- PAC CLI
- このリポジトリは public なので、clone 後に `git config --local user.email` を GitHub noreply にする。確認は `python scripts/check_commit_emails.py`
- 対象環境の Power Apps / Power Automate にアクセスできるアカウント
- README に記載の前提を満たす Power Platform 環境

初回セットアップ前に依存関係をインストールします。

```powershell
npm install
pip install -r requirements.txt
```

## 2. 環境変数を作成する

`.env` はコミットしません。.env.example を複製して `.env` を作成し、まず以下を埋めます。

```powershell
Copy-Item .env.example .env
```

- `DATAVERSE_URL`, `TENANT_ID`, `ENVIRONMENT_ID`:
  Power Apps ポータル > 右上の ⚙ > セッション詳細
- `SOLUTION_NAME`, `PUBLISHER_PREFIX`:
  既定値のまま利用可
- `PAC_AUTH_PROFILE`:
  後続の `pac auth create` で作成するプロファイル名

値の取得方法の詳細は [.env.example](../.env.example) を参照してください。

## 3. 認証を準備する

### 3-1. PAC CLI 認証プロファイルを作成する

```powershell
pac auth create --name DecisionSupportProfile --environment {ENVIRONMENT_ID}
pac auth list
```

`.env` の `PAC_AUTH_PROFILE` と同じ名前で作成してください。

### 3-2. Python スクリプト用の認証を行う

以降の Python スクリプトは `auth_helper.py` 経由で認証します。初回実行時はブラウザまたはデバイスコード認証が走り、プロジェクト直下に `.auth_record.json` が生成されます。

> **Windows ユーザーへ:** Python スクリプト実行前に以下を設定してください。設定しないと絵文字を含む出力で `UnicodeEncodeError` が発生します。
>
> ```powershell
> $env:PYTHONUTF8="1"
> ```

## 4. Dataverse の事前チェックを行う

予定しているソリューション名・テーブル名が既存環境と衝突しないかを確認します。

```powershell
py scripts/check_dataverse_prereqs.py
```

`Collision detected` が出た場合は、そのまま進めずに `.env` の `SOLUTION_NAME` または `PUBLISHER_PREFIX` を見直してください。

## 5. Dataverse テーブルと初期データを構築する

以下で Publisher / Solution / テーブル / リレーション / Choice / 初期マスタを作成します。

```powershell
py scripts/setup_dataverse.py
```

このスクリプトは `.env` の `PUBLISHER_UNIQUE_NAME`, `PUBLISHER_DISPLAY_NAME`, `SOLUTION_DISPLAY_NAME` を必要に応じて `.env` に書き戻します。既定値のままで問題ありません。

## 6. セキュリティロールを作成する

```powershell
py scripts/setup_security_roles.py
```

この時点で `ds_Applicant`, `ds_Decider`, `ds_Admin` を Dataverse に作成します。

> **これらのロールは DecisionFlow の11テーブル分の権限しか持ちません。**
> ビュー・個人設定・メモといった基盤権限は含まないので、**`ds_Xxx` だけを割り当てても
> アプリは動きません。** 利用者には `Basic User`（または `Common Data Service User`）を
> 必ず併せて割り当ててください。Dataverse のロールは加算式です。
>
> **`ds_Xxx` ロールに環境の `Basic User` を取り込まないでください。**
> 移送元のベースラインを他テナントへ持ち込むことになり、権限の深度の可否が
> 環境で違う場合にソリューション import が失敗します。

ロール権限の概要:

- `ds_Applicant`: カテゴリと判断選択肢は Read。カテゴリ別レギュレーションは申請画面で閲覧できるが編集できない
- `ds_Decider`: 判断コンテキストは Global Read。`ds_category` はレギュレーション管理のため Global Write を持つ
- `ds_Admin`: 全テーブル Global。マスタ管理 UI でカテゴリを編集できる

## 7. 管理センターで必須の手動設定を行う

このステップはスクリプトでは完結しません。

1. Microsoft Entra 管理センターで判断者用 M365 グループ `DecisionFlow-Deciders` を作成する
2. Power Platform 管理センターでそのグループを Dataverse のグループチームとして関連付ける
3. そのグループチームへ `ds_Decider` ロールを割り当てる
4. 必要に応じて申請者・管理者ユーザーへ `ds_Applicant`, `ds_Admin` を割り当てる
5. **DecisionFlow を使う全ユーザーが `Basic User`（または `Common Data Service User`）を
   保有していることを確認する。** `ds_Xxx` だけではアプリが動かない（上記5節の注記）

この手動設定を行わないと、判断者向けの閲覧・判断導線が期待通りに動作しません。

## 8. AI Builder プロンプトを作り、Power Automate フローをデプロイする

### 8-1. AI Builder プロンプトを3本 UI で作り、ソリューションへ登録する

DecisionFlow は3本の AI Builder プロンプトを使います。**3本とも API 経由の新規作成・更新は
できません。先に AI Hub の UI で作成してください。**
（この環境の権限で API 作成を試した検証記録は [docs/DEPLOY_SETUP_VERIFICATION.md](DEPLOY_SETUP_VERIFICATION.md#step-8-1-ai-builder-プロンプトは-api-経由で新規作成更新できない2026-08-2021)）

[make.powerapps.com](https://make.powerapps.com) → **AI hub** → **プロンプト** → 独自のプロンプトを作成。

| プロンプト名 | code interpreter | 入力 | 出力 |
| --- | --- | --- | --- |
| `ResourceDescription` | **ON** | `File`（画像またはドキュメント） / `FileName`（テキスト） | Text |
| `ResourceDescriptionText` | **OFF** | `fileName` / `documentText`（どちらもテキスト） | Text |
| `DecisionRecommendation` | **OFF** | `application` / `resources` / `conversation` / `similarCases` / `decisionOptions` / `categoryRegulation`（すべてテキスト） | JSON |

**指示文の貼り付けは手作業です。スクリプトからは書き込めません。** 正本は
`docs/ai-builder-prompts/` にファイルとして置いてあるので、先に開いて中身を確認・コピーできます。
`〔…〕` の位置に入力変数を差し込んでください。

- [`ResourceDescription.instructions.txt`](ai-builder-prompts/ResourceDescription.instructions.txt)（`ResourceDescription` 用）
- [`ResourceDescriptionText.instructions.txt`](ai-builder-prompts/ResourceDescriptionText.instructions.txt)（`ResourceDescriptionText` 用）
- [`DecisionRecommendation.instructions.txt`](ai-builder-prompts/DecisionRecommendation.instructions.txt)（`DecisionRecommendation` 用。出力の JSON スキーマは `scripts/deploy_ai_decision.py` の `AI_OUTPUT_DEFINITION`）

> **入力名は大文字小文字まで一致させてください。** `ResourceDescription` 側は
> `File` / `FileName`（先頭が大文字）です。UI の既定名のままにすると自動採番の id に
> 縛られ、フローが空を渡します。**実行時に静かに失敗する**ので、後続の検査で落とします。

> **Test は押さなくてかまいません。** 未保存プロンプトの Test が
> `Missing privilege definition: prvWritemsdyn_AIModel` で失敗することがありますが、
> **保存は通り、フローからの実行にも影響しません。**

3本とも UI で保存できたら、ソリューションへ登録します。

```powershell
py scripts/register_ai_prompts.py
```

このスクリプトは `deploy_resource_description_flow.py` / `deploy_ai_decision.py` の検査関数を
そのまま呼びます。存在・Active 状態だけでなく、**入力名・code interpreter の ON/OFF・
指示文の長さ（G13の2本）や設定内容の一致（`DecisionRecommendation`）まで**その場で検査します。
1本でも検査に落ちれば、貼るべき指示文つきのエラーをまとめて出して止まります（他の2本が
通っていれば、その2本は検査・ソリューション登録まで済ませたうえで報告します）。通った分だけ
`AddSolutionComponent` でソリューション `SOLUTION_NAME`（既定 `DecisionSupport`）のコンポーネント
に追加します。**追加は冪等**なので、複数回実行しても壊れません。`setup_dataverse.py` は
新しい環境を作るたびにソリューションを作り直すため、この登録は一度きりの作業ではなく
**環境を作るたびに繰り返し必要**です（検証記録は
[docs/DEPLOY_SETUP_VERIFICATION.md](DEPLOY_SETUP_VERIFICATION.md#step-8-1-register_ai_promptspy-の検証2026-08-2021minodev2)）。

### 8-2. Power Automate 接続を確認してフローをデプロイする

通知フローとアクセス制御フローは、対象環境に接続が存在することを前提に動きます。事前に Power Automate UI（または `npx power-apps create-connection`）で少なくとも以下の接続を作成してください。**サインインが要るため、この4つだけは自動化できません。**

- Microsoft Dataverse
- Office 365 Outlook
- Microsoft Teams
- SharePoint（`ApplicationResource_DescribeLink` が使用）

> **SharePoint を忘れずに。** `deploy_resource_description_flow.py` は接続参照を自動で
> 束ねますが、**生の SharePoint 接続自体は人が事前に作る必要があります**（サインインが要る
> ため）。無いまま進めた場合に何が起きるかは
> [docs/DEPLOY_SETUP_VERIFICATION.md](DEPLOY_SETUP_VERIFICATION.md#step-8-2-sharepoint-接続参照の循環依存2026-08-21)。

承認グループを使う新規環境では、[移行手順](MIGRATIONS.md) に沿ってテーブル、ロール、プラグイン、通知の重複防止キーを準備し、以下の順でデプロイします。

> **既存環境の更新には下記の一括手順を使わないでください。** 通知スクリプトは同名フローを削除して作り直すため、既存のフロー ID や実行履歴を維持できません。既存環境では対象の定義・接続参照を読み戻し、差分をレビューしてから対象だけを更新します。更新後に有効状態・接続主体・送信先を確認します。

```powershell
py scripts/deploy_notification_flows.py
py scripts/deploy_ai_decision.py
py scripts/deploy_resource_description_flow.py
```

`deploy_ai_decision.py` / `deploy_resource_description_flow.py` は、フローの `clientdata` に
埋め込む AI Builder プロンプトの model_id を取得するために 8-1 と同じ検査を内部でもう一度
行います。8-1 を飛ばした場合や、8-1 の後でプロンプトを壊した場合はここで止まります。

この順序で問題ありません。ソリューション `DecisionSupport` は [scripts/setup_dataverse.py](../scripts/setup_dataverse.py) が作成するため、Power Automate のデプロイは Code Apps より先に実行できます。

補足:

- 承認グループ専用化（2026-12-18）により、旧アクセス制御・担当変更フロー（`Participant_OnCreated_GrantAccess` / `Participant_PreDelete_RevokeAccess` / `Application_DelegationRequest_OnCreated`）は同期 C# プラグイン `DecisionFlow.Approval` に統合し撤去した
- `deploy_notification_flows.py` は申請提出、判断確定、コメント、メンション、停滞リマインドの通知を作成します。グループ設定を省略すると従来のメンション通知が生成され、コメント本文の非掲載や受信者の再判定が働きません。
- `deploy_ai_decision.py` は AI Builder プロンプト連携フローを作成します
- 提出前の規程確認は保存しません。承認グループ向けの参考判断は [AI 判断の設計](AI_DECISION_GROUP_ONLY.md) に従い、申請本体とは別の `ds_aidecision` に保存します。
- `deploy_notification_flows.py` の各通知フローはバックグラウンド実行のため、Code Apps 側の `add-flow` は不要です
- `deploy_ai_decision.py` と `deploy_resource_description_flow.py` のフローは、後続の Code Apps 手順で `npx power-apps add-flow` が必要です

## 9. Code Apps を対象環境へ初回デプロイする

Code Apps 側は Dataverse テーブルができたあとで環境固有初期化を行います。

### 9-1. 初期化する

対象環境で Code Apps 機能が有効であることを確認したうえで、`power.config.json` が未生成なら PAC CLI で初期化します。

```powershell
pac code init -env {ENVIRONMENT_ID} -s {SOLUTION_NAME}
```

> `npx power-apps init` は PAC CLI をセッション親として必要とするため、単独では動作しません。必ず `pac code init` を使用してください。

### 9-2. Dataverse データソースを追加する

必要なテーブルは以下です。

- `ds_application`
- `ds_category`
- `ds_decisionoption`
- `ds_message`
- `ds_mention`
- `ds_participant`
- `ds_decision`
- `ds_applicationresource`
- `ds_approvalgroup`
- `ds_approvalmember`
- `ds_aidecision`（AI判断。承認グループ専用。2026-12-16 追加）
- `systemuser`
- `environmentvariabledefinition` / `environmentvariablevalue`（`ds_DecisionFlowAppBaseUrl` の状態確認・自動設定用。2026-12-18 追加）

追加コマンドの例:

```powershell
pac code add-data-source --api-id /providers/xrm/api --resource-name ds_application --org-url {DATAVERSE_URL}
```

日本語表示名のサニタイズで失敗した場合は、先に以下を実行してから `add-data-source` を再度実行してください。

```powershell
node scripts/patch-pac-cli.cjs
```

### 9-3. Power Automate フローを追加する

Code Apps から呼び出すフローを追加します。**`add-data-source` ではなく `add-flow` を使います。**
`add-flow` は OpenAPI 定義の取得・型付きサービスの生成・接続参照の登録までを一括で行います。

- `py scripts/deploy_ai_decision.py` 実行結果に出た `Application_GenerateAiDecision` の `workflowid`
- `py scripts/deploy_resource_description_flow.py` 実行結果に出た `ApplicationResource_DescribeLink` の `workflowid`

```powershell
npx power-apps add-flow --flow-id {Application_GenerateAiDecision の workflowid} --non-interactive
npx power-apps add-flow --flow-id {ApplicationResource_DescribeLink の workflowid} --non-interactive
```

> **`ApplicationResource_DescribeLink` は SharePoint 接続を使います。** 8-2 の前提で
> 作成済みのはずです（未作成ならここで `npx power-apps create-connection
> --api-id shared_sharepointonline` を実行してください。ブラウザでのサインインが開きます）。
> Dataverse 側の接続参照は `deploy_resource_description_flow.py` が自動で束ねているので、
> ここで意識するのは生の接続だけです。
> **この接続は設計時の束ね先で、実行時は利用者ごとの接続が使われます**（次の 9-4 の注記）。

> **`npx power-apps` を直接使ってください。** `scripts/run_power_apps_cli.py`
> （トークンを流し込むラッパー）は使いません。別テナントを相手にすると無言でハングします。
> CLI 自身のログイン（`npx power-apps` の MSAL キャッシュ）が対象環境を向いていれば
> そのまま実行できます。

**注意: `power.config.json` を手で編集しないこと。** 接続参照のキーは CLI が採番する
不透明な GUID で、規則から導出できません。手書きしたキーがあると `add-flow` はそれを
**温存する**ため、壊れた状態が残り続けます。作り直すときは `remove-flow` → `add-flow`。

**注意: `delete-data-source` は巻き添えを出します。** `--api-id shared_logicflows` に対して
実行すると、**無関係なフローの生成サービスまで消える**ことを確認しています。
`src/generated` は git 管理外で復元が効かないため、フローを外すときは
`remove-flow --flow-id ...` を使ってください。

### 9-4. フロー2本の実行専用ユーザーを設定する

**利用者には2つとも要ります。片方だけでは呼び出せません。**

| 要るもの | 内容 |
| --- | --- |
| Dataverse のセキュリティロール | App Opener 相当。`ds_Applicant` / `ds_Decider` / `ds_Admin` が満たす |
| Power Automate の **Run only users** | 各フローの詳細画面で **Edit** を開き、申請者・判断者を含む DecisionFlow 利用者用の Entra セキュリティグループを追加して保存する。申請ごとの承認グループとは別に管理する |

編集権限（Owner）は開発・運用担当者に限定します。

#### 対象フロー

| フロー | 呼び出し元 | 「実行専用ユーザーが提供」にする接続 |
| --- | --- | --- |
| `Application_GenerateAiDecision` | Code Apps | なし |
| `ApplicationResource_DescribeLink` | Code Apps | SharePoint |

**実行できる人**と**接続に使う本人の指定**は同じパネルで別々に設定します。

#### 導入・更新後の確認

1. 導入先で各フローの **Run only users** を開き直し、対象者と接続を確認します。
2. フロー所有者ではない利用者でアプリを開き、AI判断と資料の説明生成が動くことを確認します。

実行権限がないと、アプリでは `install` の 403 や接続の 404 になることがあります。

#### Entra セキュリティグループで登録したとき

DevTest で確認した挙動（2026-12-17）。

- Run only users にグループを登録すると、Dataverse にそのグループのチーム（グループチーム）が自動で作られ、フローはそのチームに共有されます。
- **利用者がグループチームに入るのは、次にサインインしたとき**です。サインイン中の利用者は、グループに追加した直後も 20 分以上 `install` の 403 のままでした。
- すぐに反映するには、管理者がグループチームに `SyncGroupMembersToTeam` を実行します（Dataverse に一度でもアクセスしたことのある利用者だけが対象）。実行後にアプリを再読み込みすると、アプリの AI 規程確認がグループ経由で成功しました。



### 9-5. ビルドして push する

`add-flow` が `power.config.json` に追加するフロー接続情報（`workflowDetails`）を保持するため、`pac code push` は使いません。PAC CLI はこのフィールドを拒否し、フロー呼び出しが機能しなくなります。

まず SDK CLI の push を使用します。環境によって SDK CLI がテナント解決に失敗する場合だけ、ラッパースクリプトをフォールバックとして試します。

```powershell
npm run build
npx power-apps push --non-interactive

# SDK CLI がテナント解決で失敗する場合のみ
py scripts/run_power_apps_cli.py push
```

### 9-6. アプリ URL を控える

`npx power-apps push` 完了時に表示されるアプリ URL を控えておきます。通知メールの「申請を開く」リンクでは、後続 Step 11 でソリューション環境変数 `ds_DecisionFlowAppBaseUrl` に設定します。末尾スラッシュは付けません。

```dotenv
ds_DecisionFlowAppBaseUrl=https://apps.powerapps.com/play/e/{ENVIRONMENT_ID}/app/{APP_ID}
```

出力 URL から末尾の `?tenantId=...&hint=...&sourcetime=...` などのクエリ文字列は外します。

この値は `.env` やフロー定義には焼き込みません。ソリューション環境変数としてインポート先環境ごとに設定できるようにします。

未設定でも各スクリプトはエラーにならず、通知メール内の該当リンクだけ空になります。

## 10. DecisionFlow アシスタントを読み取り専用で公開する（任意）

Teams / Microsoft 365 Copilot でアシスタントを使う場合は、移送先で公開する前に次の設定を確認します。利用者がアプリで編集権限を持っていても、エージェントには照会に必要なツールだけを許可します。

1. インポート先の Copilot Studio で「DecisionFlow アシスタント」(`ds_decisionflow_v2`) を開き、「ツール」から「Microsoft Dataverse MCP サーバー」を選びます。認証が「エンド ユーザー アカウント」になっていることを確認します。
2. 「ツールのアクセス許可」で「すべて許可」をオフにし、オンの項目が **Read query**（`read_query`）、**Search**（`search`）、**Describe**（`describe`）の3つだけであることを確認します。`search_data` と `invoke_api` を含む他の項目はオフにします。
3. 設定を保存し、ツールを開き直して認証と3つの許可を再確認してから公開します。公開後、一般利用者で閲覧可能な申請を照会し、書き込みの依頼には移送先のアプリリンクが案内されることを確認します。

移送用 ZIP を作成する際も、`botcomponents/ds_decisionflow_v2.tool.*/data` 内の `authMode: Invoker` と上記3件の `allowedTools` を確認します。2026-12-19 の DevTest 公開版と同日のマネージド ZIP でこの組み合わせを確認済みです。移送先ではインポートまたはアップグレードのたびに手順1〜3を実施します。

## 11. 通知フローをデプロイしてリンク用の環境変数を設定する

通知フローは、ソリューション環境変数からリンク設定を実行時に読み取ります。フロー定義には発行元環境の Code Apps URL を直接埋め込みません。

```powershell
py scripts/deploy_notification_flows.py
```

実行後、Power Apps の対象ソリューションで以下の環境変数に現在の環境の値を設定します。ソリューションインポート版でも、インポート先環境で同じ値を設定してください。

| 環境変数スキーマ名          | 値                                              | 用途                                                                                  |
| --------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ds_DecisionFlowAppBaseUrl` | Code Apps の公開 URL ベース                     | Outlook メールの「申請を開く」リンク |

## 12. （欠番）Copilot Studio チャットでの判断確定

2026-12-18 に撤去した（`docs/plans/2026-12-18_承認グループ中心への作り直し.md` 5章）。

## 13. 動作確認を行う

最低限、以下は確認してください。

1. 申請を 1 件作成して提出できる
2. 判断者ユーザーで判断キューに表示される（判断者の選択肢には、`ds_Decider` を本人に直接、またはロール付きのチーム経由で持つ人が出る。チームの名前や種類は問わない）
3. 関係者追加後に対象申請を閲覧でき、他の関係者が追加した関係者・資料・コメントも見える
4. 関係者追加時に自動的にメンションがメッセージリストとメンションリストに追加され、追加された本人が既読化できる
5. コメント投稿とメンション通知が動く（メッセージスレッドにメンション先がバッジ表示される）
   - 同じ投稿で同じ人が両方の通知対象になる場合、先に配信キーを登録した側だけが送信します。両フローの実行結果が成功、対象者への `Send_comment` の成功が合計1件であることを確認します。
   - 後から実行された側で `Claim_delivery` が HTTP 412（`0x80060892`）となり、`Validate_duplicate` が成功するのは正常です。ほかのエラーや送信失敗は調査してください。配信キーは送信前に登録されるため、キーの存在だけでは送信成功を確認できません。
6. 資料タブにアップロード者と日時が表示される
7. AI 判断更新が実行できる
8. Applicant には「マスタ管理」が表示されるがカテゴリ/判断選択肢は読取り専用で、ds_Admin / ds_Decider ではカテゴリを編集できる
9. **関連資料の「説明を生成」が動く**（G13）。**申請者ロールの利用者で**、
    自分が読める Office ファイルの URL を貼って押し、説明欄の**末尾に文章が足される**こと

> **9 は管理者で測っても意味がありません。** このフローは
> **呼び出した本人の資格**で SharePoint を読みます（`runtimeSource: invoker`）。
> 管理者は大抵のファイルを読めるので、**配線が壊れていても成功して見えます。**
> 逆に「本人が読めないファイルで失敗すること」まで見て、初めて確かめたことになります。

> **8-1 を飛ばした場合、ここに来る前に落ちます。** プロンプトが無ければ
> `deploy_resource_description_flow.py` が配備を拒否するので、
> **フロー自体が存在せず** Code Apps の `add-flow` もできません。

コード変更を伴う場合の確認コマンド:

```powershell
npm run build
npm test
py -m unittest tests.test_ai_decision tests.test_notification_flows tests.test_access_flows tests.test_security_roles
```

Code Apps の詳細な再生成手順は [docs/CODE_APPS_UI_DESIGN.md](CODE_APPS_UI_DESIGN.md) を参照してください。

---

## 次のステップ

セットアップ完了後、UI 確認用のサンプル申請を投入するには README の「[デモデータを試す](../README.md#デモデータを試す)」セクションを参照してください。
