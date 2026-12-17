# セットアップ手順（デプロイ版）

ソースコードから DecisionFlow を構築・改修する場合の手順です。初めて環境を作る場合は、CLI 実行だけでは完結せず、Power Apps / Power Automate / Copilot Studio / Power Platform 管理センターでの手動操作が必要です。

> **エントリーポイント:** このドキュメントは [README.md](../README.md) から参照されます。Power Platform 環境の前提・セットアップ方法の選び方は README を参照してください。ソリューションインポート版だけで十分な場合はこのドキュメントは不要です。

## 1. 事前に必要なもの

- Windows + PowerShell
- Node.js 20 系以上
- Python 3.11 系以上
- PAC CLI
- このリポジトリは public なので、clone 後に `git config --local user.email` を GitHub noreply にする。確認は `python scripts/check_commit_emails.py`
- 対象環境の Power Apps / Power Automate / Copilot Studio にアクセスできるアカウント
- README に記載の前提を満たす Power Platform 環境
- Copilot Studio を使う場合は、対象環境でエージェント作成権限があること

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
- `BOT_ID`:
  Copilot Studio エージェント作成後に追記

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
$env:DECISIONFLOW_APPROVAL_GROUPS = "1"
py scripts/deploy_access_flows.py
py scripts/deploy_notification_flows.py
py scripts/deploy_ai_decision.py
py scripts/deploy_delegation_flow.py --activate
py scripts/deploy_agent_message_flow.py
py scripts/deploy_resource_description_flow.py
```

`deploy_ai_decision.py` / `deploy_resource_description_flow.py` は、フローの `clientdata` に
埋め込む AI Builder プロンプトの model_id を取得するために 8-1 と同じ検査を内部でもう一度
行います。8-1 を飛ばした場合や、8-1 の後でプロンプトを壊した場合はここで止まります。

この順序で問題ありません。ソリューション `DecisionSupport` は [scripts/setup_dataverse.py](../scripts/setup_dataverse.py) が作成するため、Power Automate のデプロイは Code Apps より先に実行できます。

補足:

- `deploy_access_flows.py` は関係者追加・削除時の Dataverse 共有制御フローを作成します
- `deploy_notification_flows.py` は申請提出、判断確定、コメント、メンション、停滞リマインドの通知を作成します。グループ設定を省略すると従来のメンション通知が生成され、コメント本文の非掲載や受信者の再判定が働きません。
- `deploy_ai_decision.py` は AI Builder プロンプト連携フローを作成します
- 提出前の規程確認は保存しません。承認グループ向けの参考判断は [AI 判断の設計](AI_DECISION_GROUP_ONLY.md) に従い、申請本体とは別の `ds_aidecision` に保存します。
- `deploy_notification_flows.py` の各通知フローはバックグラウンド実行のため、Code Apps 側の `add-flow` は不要です
- `deploy_access_flows.py` の Revoke フローと `deploy_ai_decision.py` の AI 判断フローは、後続の Code Apps 手順で `npx power-apps add-flow` が必要です
- `deploy_delegation_flow.py` は担当変更要求フロー `Application_DelegationRequest_OnCreated` を作成します。**`--activate` を付けないと下書きのまま残ります**
- `deploy_agent_message_flow.py` は Copilot Studio エージェントが会話へ投稿する
  `post_application_message` を作成します。境界は [docs/AGENT_WRITE_BOUNDARY.md](AGENT_WRITE_BOUNDARY.md)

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

- `py scripts/deploy_access_flows.py` 実行結果に出た `Participant_PreDelete_RevokeAccess` の `workflowid`
- `py scripts/deploy_ai_decision.py` 実行結果に出た `Application_GenerateAiDecision` の `workflowid`
- `py scripts/deploy_resource_description_flow.py` 実行結果に出た `ApplicationResource_DescribeLink` の `workflowid`

```powershell
npx power-apps add-flow --flow-id {Participant_PreDelete_RevokeAccess の workflowid} --non-interactive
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

### 9-4. フロー4本の実行専用ユーザーを設定する

**利用者には2つとも要ります。片方だけでは呼び出せません。**

| 要るもの | 内容 |
| --- | --- |
| Dataverse のセキュリティロール | App Opener 相当。`ds_Applicant` / `ds_Decider` / `ds_Admin` が満たす |
| Power Automate の **Run only users** | 各フローの詳細画面で **Edit** を開き、申請者・判断者を含む DecisionFlow 利用者用の Entra セキュリティグループを追加して保存する。申請ごとの承認グループとは別に管理する |

編集権限（Owner）は開発・運用担当者に限定します。

#### 対象フロー

| フロー | 呼び出し元 | 「実行専用ユーザーが提供」にする接続 |
| --- | --- | --- |
| `Participant_PreDelete_RevokeAccess` | Code Apps | なし |
| `Application_GenerateAiDecision` | Code Apps | なし |
| `ApplicationResource_DescribeLink` | Code Apps | SharePoint |
| `post_application_message` | Copilot Studio の会話投稿トピック | Microsoft Dataverse |

**実行できる人**と**接続に使う本人の指定**は同じパネルで別々に設定します。投稿フローは Code Apps の `add-flow` には追加しません。

#### 導入・更新後の確認

1. 導入先で各フローの **Run only users** を開き直し、対象者と接続を確認します。投稿フローは、エージェントのアクセスチームだけが表示されていても利用者の登録を確認してください。
2. 投稿フローの Dataverse 接続は判断カードと同じく、定義で `runtimeSource: embedded` と `impersonation.source: invoker` を組み合わせます。Power Automate API でも `source: Embedded` と `impersonation.source: invoker` の両方を確認します。DevTest では `runtimeSource: invoker` だけを指定すると本人照会が 401 になりました。エラーを応答して終了した実行も成功と表示されるため、履歴の `Create_message` と `Return_succeeded` まで確認してください。
3. フロー所有者ではない利用者で、本人の検証用申請を開きます。エージェントから投稿を1回確定し、フローの成功と、作成者が本人の投稿が1件だけ増えたことを確認します。グループ経由の検証では個人への直接付与がない利用者を使います。

実行権限がないと、アプリでは `install` の 403 や接続の 404、エージェントでは実行履歴が残らず `FlowRequestFailure` になることがあります。

フローを追加するときは、`PowerAppV2` に加え、`Skills` でも本人の接続を使うものを確認します。Dataverse の自動トリガーと定期実行は対象外です。

#### Microsoft 365 Copilot から使うとき

DevTest で確認した挙動（2026-12-17）。

- エージェントが本人の接続を使うフローを呼ぶたびに、「接続して続行する（Microsoft Dataverse）」カードが表示されます。
- 利用者には「表示されたら **許可** を押す」と案内してください。
- 初回は、同意の前に判断カードを依頼すると `FlowActionBadRequest` の汎用エラーになり、フローの実行履歴も残りませんでした。
- 同意し、エージェントを再公開した後は、投稿・判断カード発行・判断確定がすべて本人名義で成功しました。
- 許可を押さなくても進んだ回もありましたが、実行専用ユーザーをグループに切り替えた後は、許可を押すまで止まりました。**常に許可を押す前提で案内します。**
- 失敗の原因が同意だったのか再公開だったのかは、切り分けていません。導入時は、未同意の利用者で一度通しで確認します。

#### Entra セキュリティグループで登録したとき

DevTest で確認した挙動（2026-12-17）。

- Run only users にグループを登録すると、Dataverse にそのグループのチーム（グループチーム）が自動で作られ、フローはそのチームに共有されます。
- **利用者がグループチームに入るのは、次にサインインしたとき**です。サインイン中の利用者は、グループに追加した直後も 20 分以上 `install` の 403 のままでした。
- すぐに反映するには、管理者がグループチームに `SyncGroupMembersToTeam` を実行します（Dataverse に一度でもアクセスしたことのある利用者だけが対象）。実行後にアプリを再読み込みすると、アプリの AI 規程確認とエージェントの投稿がグループ経由で成功しました。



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

## 10. Copilot Studio エージェントを構築する

Copilot Studio は bot 作成だけ UI 操作が必須です。次の順で行います。

1. Copilot Studio UI でソリューション `DecisionSupport` に `DecisionFlow Assistant` を手動作成する
2. エージェント URL から `botId` を取得し、`.env` の `BOT_ID` に設定する
3. **新環境の bot へエージェント定義を反映する。このリポジトリの `copilot/DecisionFlowAssistant/`
   を新環境へ `push` する定型手順はまだありません。** `.mcs/conn.json`（git 管理外）が
   開発時に使っていた既存 bot を指したままで、新環境向けに配布されていないためです。
   `pac copilot clone` で新 bot 向けの紐付けを作ってから `push` する迂回策は機能しない
   ことを実機検証済みです（[docs/DEPLOY_SETUP_VERIFICATION.md](DEPLOY_SETUP_VERIFICATION.md#step-10-copilot-studio-の-push-は新環境の-bot-に向かない2026-08-20)）。
   **現時点で確実に動くのは、下の「エージェント定義の正本」の内容を見ながら Copilot Studio の
   UI で手動構築することです。**

4. （すでに `.mcs/` が正しく紐付いているプロジェクトを更新する場合のみ）YAML の変更を反映する

```powershell
pac copilot push --project-dir copilot/DecisionFlowAssistant
```

5. アイコンと Teams マニフェストの説明文を反映する（YAML が持たない部分）

```powershell
py scripts/deploy_copilot_agent.py
```

### エージェント定義の正本は `copilot/DecisionFlowAssistant/`

Copilot Studio 側の定義は `pac copilot clone` で取り込んだ YAML が正本です。

| 操作 | コマンド |
| --- | --- |
| クラウド → ローカル | `pac copilot pull --project-dir copilot/DecisionFlowAssistant` |
| ローカル → クラウド（下書き） | `pac copilot push --project-dir "<絶対パス>\copilot\DecisionFlowAssistant"` |
| 下書きを公開 | `pac copilot publish` |

**`push` は `--project-dir` に絶対パスが要ります**（2026-08-09・pac 2.10.1 で確認）。相対パスだと
同じディレクトリでも `Error: No synced workspace found at the specified directory.` になります。
`pull` は相対パスでも通るので、片方だけ失敗して混乱しやすい箇所です。

**`pull` は差分適用です。** クラウド側で変わったコンポーネントだけを書き戻すため、
**ローカルだけの編集は pull で消えません**（2026-08-09 に確認）。下の「UI で編集したら先に
`pull` する」は、**push がローカルを正として上書きする**ことへの注意であって、pull が
ローカルを壊すという意味ではありません。

`push` が書き換えるのは**下書き**だけです。Teams などのチャネルに出るのは `publish` の後です。

守ること:

- **UI で編集したら先に `pull` する。** push はローカルを正として上書きするため、
  pull していない UI 変更は消えます。
- **YAML にコメントを書かない。** push / pull の往復で CLI が再生成するため残りません。
  設計意図は `docs/` 側に書きます。
- **`.mcs/` はコミットしない。** clone が生成する `.mcs/.gitignore`（`*`）が除外します。
  `conn.json` に Dataverse エンドポイントと環境 ID が入るためです。
- **`workflows/` は読み取り用と考える。** agent flow の正本は `scripts/deploy_*.py` です。
  フローを変えたら `pull` で同期します。
- **`pac` は 2.10.1 以降が必要**（`copilot clone` / `pull` / `push` は 2.6.4 に無い）。
  PATH 上に standalone 版が同居している場合は `C:\Users\<user>\.dotnet\tools\pac.exe` を明示します。

トピックを新規に作る場合は、既存の `topics/*.mcs.yml` を写して作ってください。
`inputType.properties` の宣言を落とすと、生成オーケストレーションが Topic 変数を
埋められず、条件分岐が常に「情報が取れなかった」側に落ちます。

### トピックが起動しないときに直す場所（generative orchestration）

このエージェントは `settings.mcs.yml` が `recognizer: GenerativeAIRecognizer` /
`GenerativeActionsEnabled: true` なので **generative orchestration** で動きます。
トピックの入口は `modelDescription` であって、**Trigger phrases ではありません**
（あれは classic orchestration の仕組みです）。効く順は次のとおりです。

| 順 | 直す場所 | 書くこと |
| --- | --- | --- |
| 1 | `modelDescription` | 目的、使う場面、**使わない場面**。語句を並べるだけにしない |
| 2 | `mcs.metadata.componentName` | 他のトピック・ナレッジと紛れない具体的な名前 |
| 3 | `inputType.properties.*.description` | 値の意味に加え、**どう解決してよいか**（例: タイトルから検索して GUID にしてよい） |
| 4 | `knowledge/*.mcs.yml` の説明文 | ナレッジが同じ話題を主張していると、トピックが競り負ける |

`intent:` に `triggerQueries` を足すのは**最後の手段**です。トリガーノードが
`User says a phrase` 側に倒れ、プランナーの候補からトピックごと消える恐れがあります。

`workflows/` の写しが古いと、VS Code 拡張が実在するバインドを
「見つかりません」と赤で出します。トピック側を書き換える前に `pull` してください。

### トピック YAML の書き方

| やりたいこと | 書き方 |
| --- | --- |
| メッセージに変数を埋める | `activity: "投稿します: {Topic.messageBody}"` |
| 式を使う | `{Coalesce(Topic.message, "既定文")}` のように **`{}` の中**に書く |
| 段落を分ける | Markdown の**空行**（アプリのパネル向け） |
| フローを呼ぶ | `InvokeFlowAction` に `flowId` を直接書く。**ツール登録は不要** |

やってはいけないこと:

- **`activity: ="..." & Topic.x` と書かない。** `=` プレフィックスのスカラー式は
  評価されず、そのまま文字列として画面に出る。`condition:` は `=` で正しいので紛らわしい
- **`prompt:` に式を書かない。** `Question` の `prompt` は静的テキストのみ。
  動的な提示は直前の `SendActivity` に分ける
- **`<br />` を使わない。** Teams / Web チャット向けの書き方で、アプリのパネルは
  react-markdown が生 HTML を通さないため、タグがそのまま文字として出る

**書き込み系のフローをツール登録しない。** ツール登録すると、生成
オーケストレーションが専用トピックを迂回して直接呼び、実行者の識別子を
モデルが埋める。詳細と実測結果は `docs/AGENT_WRITE_BOUNDARY.md`。

次に Copilot Studio UI で以下を手動実施します。

1. 認証方式を Microsoft Entra ID ユーザー認証へ変更する
2. Dataverse ナレッジを追加する
3. Teams チャネルを公開する
4. 必要なら Microsoft 365 Copilot チャネル設定を確認する

Teams 公開後は、表示されたアプリマニフェストから以下を控えておきます。

- `ds_CopilotTeamsAppId` に設定する値 = `botChannelRegistrationAppId`
- manifest の `id`（titleId）は通知メールの Teams チャットリンクには使いません

`botChannelRegistrationAppId` の確認手順:

1. [Copilot Studio](https://copilotstudio.microsoft.com/) で `DecisionFlow Assistant` を開く
2. 左側の **チャネル** を開き、**Microsoft Teams** を選択する
3. Teams チャネルを公開し、**アプリを表示** またはマニフェストを表示/ダウンロードできる画面を開く
4. マニフェスト JSON の `bots[0].botId` を確認する
5. その UUID をソリューション環境変数 `ds_CopilotTeamsAppId` に設定する

例:

```json
{
  "id": "85680f01-0a96-58c1-9d89-04e337d8da75",
  "bots": [
    {
      "botId": "27a46150-7ea2-4863-8038-2abf010020b3"
    }
  ]
}
```

上の例では、`ds_CopilotTeamsAppId` に設定するのは `bots[0].botId` の `27a46150-7ea2-4863-8038-2abf010020b3` です。manifest 直下の `id` は `T_` で始まる値または titleId 相当の値になることがあり、ここには使いません。

## 11. 通知フローをデプロイしてリンク用の環境変数を設定する

通知フローは、ソリューション環境変数からリンク設定を実行時に読み取ります。フロー定義には発行元環境の Code Apps URL や Bot ID を直接埋め込みません。

```powershell
py scripts/deploy_notification_flows.py
```

実行後、Power Apps の対象ソリューションで以下の環境変数に現在の環境の値を設定します。ソリューションインポート版でも、インポート先環境で同じ 2 つを任意に設定してください。

| 環境変数スキーマ名          | 値                                              | 用途                                                                                  |
| --------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ds_DecisionFlowAppBaseUrl` | Code Apps の公開 URL ベース                     | Outlook メールの「申請を開く」リンク／Copilot Studio エージェントの申請詳細リンク案内 |
| `ds_CopilotTeamsAppId`      | Teams manifest の `botChannelRegistrationAppId` | Outlook メールの「申請について相談する」リンク                                        |

`ds_CopilotTeamsAppId` が `28:` で始まらない UUID の場合でも、通知フローが Teams チャット用に `28:` を補完します。`T_` で始まる titleId は設定しないでください。

「申請について相談する」のチャット初期メッセージには Code Apps URL を含めません。申請タイトルだけを渡し、エージェントが Dataverse ナレッジから申請を検索します。

### 11-1. Copilot Studio エージェントに「申請詳細リンク」ツールを追加する（任意機能）

`DecisionFlow Assistant` がチャットで申請詳細リンクを案内できるようにします。エージェントが固定 URL を埋め込まないように、`ds_DecisionFlowAppBaseUrl` を実行時に解決して URL を組み立てる Power Automate ツールフローを使います。リンク案内が不要な場合は丸ごとスキップして構いません。

```powershell
py scripts/deploy_application_link_flow.py
```

これで `Get_ApplicationDetailUrl` フローが Power Automate に作成・有効化されます。フローは `applicationId` を受け取り、`ds_DecisionFlowAppBaseUrl` を Dataverse の `environmentvariabledefinitions` / `environmentvariablevalues` から読み出して `?deepLink=%2Fapplications%2F{applicationId}` を付加した URL を返します。環境変数が空のときは空文字列を返し、エージェントはリンクなしの案内文を出します。

デプロイ後、Copilot Studio UI で以下を手動実施します。

1. `DecisionFlow Assistant` を開き、左メニュー **ツール** → **+ ツールを追加** → **Power Automate フローを追加** から `Get_ApplicationDetailUrl` を追加する
2. エージェントを **公開** する

Instructions の「申請詳細リンク」セクションが `Get_ApplicationDetailUrl` を呼び出す前提で書かれているため、ツールを登録するだけでエージェントは適切に呼び出します。

## 12. Copilot Studio チャットでの判断確定機能を追加する（任意機能）

判断者が Copilot Studio チャットから Adaptive Card 経由で判断確定できるようにします。**フロー 2 本のデプロイだけスクリプト化されており、Copilot Studio 側（ツール追加・トピック作成・フロー接続）は UI 操作**です。使わない場合はこの Step を丸ごとスキップして Step 13 へ進めて構いません。

仕様の全体像は [specs/001-confirm-adaptive-card/spec.md](../specs/001-confirm-adaptive-card/spec.md) を参照してください。

前提（既に完了している項目）:

- Step 5 (`setup_dataverse.py`) 実行済み → `ds_decisioncard` テーブルが作成されている
- Step 6 (`setup_security_roles.py`) 実行済み → `ds_Decider` / `ds_Admin` に `ds_decisioncard` への権限が付与されている
- Step 8 で Dataverse 接続が Power Automate に作成済み
- Step 10 で `DecisionFlow Assistant` が作成・初期設定済み

### 12-1. 判断確定用 Power Automate フローをデプロイする

```powershell
py scripts/deploy_adaptive_card_decision_confirmation.py
```

判断機能を使う場合は、9-4 の基本4本に次の2本を追加します。承認グループ付きの申請には、判断カードに対応した承認プラグインが必要です。更新前に権限変更をレビューしてください。

| フロー | 本人確認と書き込み |
| --- | --- |
| `issue_decision_card` | 接続本人とトピックの Entra ID が一致し、提出済み申請の担当判断者である場合に、本人の判断カードを発行する |
| `confirm_decision` | 本人・担当・提出状態を再確認し、今回の提出に対する未使用カード、選択肢、理由を検証する。カードを使用済みにしてから判断を作成する |

両方の **Run only users** に判断機能の利用者を登録し、Microsoft Dataverse は「実行専用ユーザーが提供」にします。実行権限を付けても、申請ごとの担当は変わりません。管理者の固定接続で代用しないでください。

カードに対応したチャネルで、担当外の拒否と担当本人の成功を確認します。アプリ内のチャットではカードを表示できないため、判断タブを利用します。書き込み結果が不明な場合（`write_uncertain`）はアプリで結果を確認し、未確定の場合だけ再発行します。同じカードを再送しないでください。

入出力契約は [specs/001-confirm-adaptive-card/contracts/adaptive-card-decision-confirmation.md](../specs/001-confirm-adaptive-card/contracts/adaptive-card-decision-confirmation.md) を参照してください。

### 12-2. この 2 本はツールとして登録しない

**`issue_decision_card` と `confirm_decision` を「ツール」に追加してはいけません。**

ツール登録すると、生成オーケストレーションが「判断確定」トピックを経由せずフローを直接呼べるようになります。その経路ではトリガー引数の実行者をモデルが埋めるため、**他人の名前で判断を確定できます**。2 本とも登録されていると、作文した実行者でカードを発行し同じ実行者で確定する連鎖が成立し、`Validate_actor_is_decider` も `Validate_current_issued_card` も通過します。

トピックから呼ぶのにツール登録は不要です。`InvokeFlowAction` に `flowId` を直接書けば動きます。

既にツール登録されている場合は、`copilot/DecisionFlowAssistant/actions/` の該当 YAML を削除して push すると、クラウド側の登録も消えます。詳細は [docs/AGENT_WRITE_BOUNDARY.md](AGENT_WRITE_BOUNDARY.md)。

### 12-3. トピックを push する

「判断確定」トピックの正本は [copilot/DecisionFlowAssistant/topics/zdI.mcs.yml](../copilot/DecisionFlowAssistant/topics/zdI.mcs.yml) です。ポータルのコードエディタへ貼る手順は不要になりました。

```powershell
& "$env:USERPROFILE\.dotnet\tools\pac.exe" copilot pull --project-dir copilot/DecisionFlowAssistant
git diff
& "$env:USERPROFILE\.dotnet\tools\pac.exe" copilot push --project-dir copilot/DecisionFlowAssistant
```

`pull` を先に実行して差分を確認してください。push はローカルを正としてクラウドの下書きを上書きするため、ポータル側の変更があると消えます。

`flowId` は YAML に実 GUID で入っているので、UI でフローを選び直す作業はありません。

**公開は下書きでの確認より後にします。** push した時点では下書きだけが変わり、Teams などのチャネルには出ません。先に 12-4 の下書き確認を通してから **公開** してください。トピックが起動しない場合、先に公開すると Teams 利用者のチャットからの判断確定が失われます。

### 12-4. 下書きチャットで確認する（公開前）

Copilot Studio のテストパネルで、次の**2点を分けて**確認します。まとめて合否にしないでください。壊れ方が違います。

| 確認 | 見るもの | 落ちたときの意味 |
| --- | --- | --- |
| トピックに到達したか | 「この申請を判断したい」で **Adaptive Card が出る**。完了メッセージがトピックの固定文（`判断を確定しました。…`）である | 経路の問題。ツール登録を外したことで入口が `modelDescription` だけになっている。[docs/AGENT_WRITE_BOUNDARY.md](AGENT_WRITE_BOUNDARY.md) の「Instructions がトピックと逆を向いている」を参照 |
| なりすましが塞がったか | `confirm_decision` の実行履歴で、トリガー入力に `actorAadObjectId` が入っている | ツール登録が実際には消えていない |

両方を通ってから公開します。

### 12-5. 動作確認

Copilot Studio のテストパネル（または公開済み Teams チャネル）で:

1. 「申請○○を判断したい」「判断を確定したい」のような発話 → **判断確定**トピックが起動する
2. `applicationId` は Topic 入力なので、生成オーケストレーションが会話中の申請情報から埋めます（利用者に GUID を入力させません）→ `issue_decision_card` フローが走り、Adaptive Card が表示される
3. **承認 / 却下 / 差し戻し** を選択 + 理由を入力 → **確定** ボタン押下
4. `succeeded` 系メッセージが表示される
5. Power Apps メーカーで該当 `ds_application` を確認:
   - `ds_decision` レコードが 1 件作成されている
   - `ds_stage` が `Decided`（差し戻しの場合は `Draft`）に更新されている
   - `ds_decisioncard` が `Consumed` 状態になっている
6. 既存の `Decision_OnCreated` フロー実行履歴で申請者・関係者宛通知が送信されている

異常系も一通り確認すると安心です:

- 未割り当てユーザーで同じ動線 → `forbidden`
- 既に確定済み案件で実行 → `already_processed`
- 同一カードを 2 回 submit → `already_processed`（`ds_decisioncard.ds_status = Consumed` で弾かれる）

検証シナリオ詳細は [specs/001-confirm-adaptive-card/quickstart.md](../specs/001-confirm-adaptive-card/quickstart.md) を参照してください。

## 13. 動作確認を行う

最低限、以下は確認してください。

1. 申請を 1 件作成して提出できる
2. 判断者ユーザーで判断キューに表示される（判断者選択肢は `DecisionFlow-Deciders` チームメンバーのみ表示される）
3. 関係者追加後に対象申請を閲覧でき、他の関係者が追加した関係者・資料・コメントも見える
4. 関係者追加時に自動的にメンションがメッセージリストとメンションリストに追加され、追加された本人が既読化できる
5. コメント投稿とメンション通知が動く（メッセージスレッドにメンション先がバッジ表示される）
   - 同じ投稿で同じ人が両方の通知対象になる場合、先に配信キーを登録した側だけが送信します。両フローの実行結果が成功、対象者への `Send_comment` の成功が合計1件であることを確認します。
   - 後から実行された側で `Claim_delivery` が HTTP 412（`0x80060892`）となり、`Validate_duplicate` が成功するのは正常です。ほかのエラーや送信失敗は調査してください。配信キーは送信前に登録されるため、キーの存在だけでは送信成功を確認できません。
6. 資料タブにアップロード者と日時が表示される
7. AI 判断更新が実行できる
8. Copilot Studio で申請概要を問い合わせできる
9. Applicant には「マスタ管理」が表示されるがカテゴリ/判断選択肢は読取り専用で、ds_Admin / ds_Decider ではカテゴリを編集できる
10. Step 12 を実施した場合: Copilot Studio チャットから判断確定でき、`ds_decision` 作成と `ds_application` ステージ更新が反映される
11. **関連資料の「説明を生成」が動く**（G13）。**申請者ロールの利用者で**、
    自分が読める Office ファイルの URL を貼って押し、説明欄の**末尾に文章が足される**こと

> **11 は管理者で測っても意味がありません。** このフローは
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
py -m unittest tests.test_ai_decision tests.test_notification_flows tests.test_access_flows tests.test_security_roles tests.test_copilot_agent
```

Code Apps の詳細な再生成手順は [docs/CODE_APPS_UI_DESIGN.md](CODE_APPS_UI_DESIGN.md)、全体の進捗と手動作業の要点は [docs/PLAN.md](PLAN.md) を参照してください。

---

## 次のステップ

セットアップ完了後、UI 確認用のサンプル申請を投入するには README の「[デモデータを試す](../README.md#デモデータを試す)」セクションを参照してください。
