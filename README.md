# DecisionFlow

DecisionFlow は、申請者が判断者へ意思決定を依頼し、会話・関連資料・判断結果・AI 判断を一元管理するプラットフォームです。

**主な機能:**

- 申請の作成・提出・判断キュー管理
- スレッド型会話とメンション通知
- AI による申請概要・推奨判断・判断コメントドラフト生成
- 判断者向けAI判断支援（提出時の規程と、同じ承認グループの過去の判断を材料にする。承認グループと管理者だけが見られる）
- 関係者への自動通知・停滞リマインド

**技術スタック:**

| レイヤー        | 技術                                                                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| フロントエンド  | Power Apps Code Apps（TypeScript + React + Vite、Tailwind CSS + shadcn/ui、TanStack React Query）                                                                                 |
| データ          | Microsoft Dataverse（Power Apps Code SDK 経由）                                                                                                                                   |
| バックエンド    | Power Automate（フロー一覧は [ARCHITECTURE 4.1](docs/ARCHITECTURE.md#41-フロー一覧)）、AI Builder（`DecisionRecommendation` / `ResourceDescription` / `ResourceDescriptionText`） |
| デプロイ自動化  | Python スクリプト群（`scripts/`）、PAC CLI、Power Apps Code Apps SDK                                                                                                              |

## 紹介動画

コンセプトと主要機能を3分で紹介する動画です。

[▶ decisionflow-intro.mp4 を再生する](https://github.com/PLUG365/DecisionFlow/raw/main/docs/media/decisionflow-intro.mp4)

ナレーション音声: VOICEVOX:ずんだもん


## 謝辞

本プロジェクトは [geekfujiwara](https://github.com/geekfujiwara) 氏の成果物を土台に構築しています。
Power Platform コードファースト開発の知見を惜しみなく公開・共有いただいたことに、心より感謝申し上げます。

- **[CodeAppsDevelopmentStandard](https://github.com/geekfujiwara/CodeAppsDevelopmentStandard)**  
  本リポジトリのクローン元。デプロイスクリプト・Dataverse 連携パターン・開発標準の大部分はここから学び、拡張しています。
- **[CodeAppsStarter](https://github.com/geekfujiwara/CodeAppsStarter)**  
  Code Apps の UI コンポーネント構成・shadcn/ui 活用パターンの設計参考にさせていただきました。

## ドキュメント構成

このリポジトリの設計・実装・運用に関する情報は以下のドキュメントに集約しています。
**README はセットアップ手順のエントリーポイントです。** 詳細な設計・実装状況は各ドキュメントを参照してください。

| ドキュメント                                                                               | 役割                                                                                                        |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| **README.md**（本ファイル）                                                                | セットアップ手順の入口。初めてリポジトリを触る人向けのガイド                                                |
| [docs/DEPLOY_SETUP.md](docs/DEPLOY_SETUP.md)                                               | デプロイ版の詳細セットアップ手順（Step 1〜13）。README から切り出した本体                                   |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                                               | コンポーネント構成、データモデル、フロー設計、AI 仕様。**設計の正として扱う**                       |
| [docs/CODE_APPS_UI_DESIGN.md](docs/CODE_APPS_UI_DESIGN.md)                                 | Code Apps 画面、Hooks、サービス層、UI 実装状況                                                              |
| [docs/MIGRATIONS.md](docs/MIGRATIONS.md)                                                   | Dataverse メタデータ変更と適用履歴                                                                          |
| [docs/POWER_PLATFORM_DEVELOPMENT_STANDARD.md](docs/POWER_PLATFORM_DEVELOPMENT_STANDARD.md) | Power Platform コードファースト開発標準                                                                     |
| [docs/DATAVERSE_GUIDE.md](docs/DATAVERSE_GUIDE.md)                                         | Dataverse 実装ガイド                                                                                        |

## Power Platform 環境の前提

DecisionFlow を導入する前に、対象の Power Platform 環境で以下を確認してください。ソリューションインポート版・デプロイ版のどちらでも必要になる前提です。

- Dataverse が有効な Power Platform 環境であること（DecisionFlow のテーブルはソリューションインポートまたはデプロイスクリプトで作成されます）
- Power Apps Code Apps を利用できる環境であること
- Power Automate で Microsoft Dataverse / Office 365 Outlook / Microsoft Teams の接続を作成できること
- 対象環境でソリューションのインポート、フローの有効化、セキュリティロールの割り当てができる権限を持っていること
- 組織の DLP ポリシーで、Dataverse / Outlook / Teams / AI Builder の利用がブロックされていないこと

検証や試用では、既存業務アプリと分けた専用の開発・検証環境を使うことを推奨します。

## セットアップ方法を選ぶ

DecisionFlow は、Dataverse、Power Automate、Power Apps Code Apps、AI Builder を組み合わせて構成します。まず利用したい場合は **ソリューションインポート版**、コードから環境を再構築・開発したい場合は **デプロイ版** を使ってください。

| 方法                       | 向いている人                                                   | 内容                                                                                                             |
| -------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| ソリューションインポート版 | とりあえず試したい人、既存環境に導入したい人                   | GitHub Release のソリューションZipを Power Platform 環境へインポートする                                         |
| デプロイ版                 | 開発・改修したい人、テーブルやフローをコードから再生成したい人 | このリポジトリを clone し、Python スクリプトと CLI で Dataverse / フロー / Code Apps を構築する |

## セットアップ手順（ソリューションインポート版）

GitHub Release に公開されたソリューションZipを使って、DecisionFlow を対象の Power Platform 環境へ導入する手順です。ソースコードをビルドせずに利用を開始したい場合は、こちらから進めてください。

### 1. 事前に必要なもの

- 上記の前提を満たす Power Platform 環境
- 対象環境でソリューションをインポートできる権限
- Power Automate の接続を作成・認証できるアカウント
- Microsoft Dataverse / Office 365 Outlook / Microsoft Teams 接続

### 2. ソリューションZipを取得する

1. GitHub リポジトリの **[Releases](https://github.com/PLUG365/DecisionFlow/releases)** を開く
2. 最新リリースの Assets から `DecisionSupport` のソリューションZipをダウンロードする
3. 管理対象ソリューションが提供されている場合は、通常は管理対象Zipを選択する

### 3. Power Platform にインポートする

1. [Power Apps](https://make.powerapps.com/) を開き、右上の環境セレクターで導入先環境を選択する
2. 左メニュー **ソリューション** を開く
3. **ソリューションのインポート** を選択する
4. ダウンロードしたソリューションZipを選択する
5. 接続参照の画面が表示された場合は、対象環境の Dataverse / Outlook / Teams 接続を割り当てる
6. インポートを実行し、完了するまで待つ

### 4. インポート後の設定を行う

インポートだけでは、利用者・接続・チャネル公開など環境依存の設定は完了しません。少なくとも以下を確認してください。

1. Power Automate でインポートされたフローを開き、接続エラーがないことを確認する
2. 必要なフローがオフになっている場合はオンにする
3. Code Apps のアプリを一度開き、初期カテゴリ、各カテゴリの初期レギュレーション、固定判断選択肢が自動作成されることを確認する
4. Power Automate で、アプリから呼ぶフロー2本に、DecisionFlow 利用者用の Entra セキュリティグループを **Run only users** として登録する（[導入手順 9-4](docs/DEPLOY_SETUP.md)）。
5. Power Platform 管理センターで `DecisionFlow-Deciders` グループチームを作成・関連付けし、`ds_Decider` ロールを割り当てる
6. 利用者に `ds_Applicant`、管理者に `ds_Admin` を割り当てる
7. Code Apps のアプリを開き、申請作成・提出・判断キュー表示が動くことを確認する
8. 通知メールにリンクを入れる場合は、ソリューション環境変数 `ds_DecisionFlowAppBaseUrl` を導入先環境の値に設定する
9. Teams / Microsoft 365 Copilot でアシスタントを使う場合は、移送先で本人接続と読み取りツール3件の許可を確認してから公開する。[導入手順 10](docs/DEPLOY_SETUP.md#10-decisionflow-アシスタントを読み取り専用で公開する任意)

リンク用のソリューション環境変数:

| 環境変数スキーマ名          | 値                                              | 用途                                                                                  |
| --------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ds_DecisionFlowAppBaseUrl` | Code Apps の公開 URL ベース                     | Outlook メールの「申請を開く」リンク |

## セットアップ手順（デプロイ版）

ソースコードから DecisionFlow を構築・改修する場合の手順は、長くなるため別ドキュメントに切り出しています。

**👉 [docs/DEPLOY_SETUP.md](docs/DEPLOY_SETUP.md) を参照してください。**

全体の流れ:

| Step | 内容                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------ |
| 1〜3 | 事前準備（ツール、`.env`、PAC CLI / Python 認証）                                                                        |
| 4〜6 | Dataverse 構築（事前チェック → テーブル → セキュリティロール）                                                          |
| 7    | 管理センターで判断者グループチームを手動設定                                                                            |
| 8-1  | **AI Builder プロンプト3本を UI で作成し、ソリューションへ登録**（作成は API 不可。ここを飛ばすと 8-2 が落ちる）        |
| 8-2  | Power Automate フローのデプロイ（access / notification / ai_decision / delegation / resource_description） |
| 9    | Code Apps を対象環境へ初回デプロイ                                                                                      |
| 11   | 通知フローのデプロイとリンク用環境変数の設定                                                                            |
| 13   | 動作確認                                                                                                                 |

事前に必要なもの（クイックリファレンス）:

- Windows + PowerShell
- Node.js 20 系以上
- Python 3.11 系以上
- PAC CLI
- 対象環境の Power Apps / Power Automate にアクセスできるアカウント
- 「Power Platform 環境の前提」を満たす Power Platform 環境

```powershell
npm install
pip install -r requirements.txt
```

## 注意事項

- `.env`, `.auth_record.json`, `power.config.json`, `.power/`, `src/generated/` は環境固有情報を含むため Git 管理しません。
- Dataverse 接続は環境内に事前作成が必要です。スクリプトは接続候補を検索し、接続参照を更新します。
- `DecisionFlow-Deciders` の Dataverse グループチーム紐付けと `ds_Decider` ロール付与は、Power Platform 管理センターで手動実施します。

## ライセンス

MIT License。詳細は [LICENSE](LICENSE) を参照してください。
