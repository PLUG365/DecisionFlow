# 承認グループの同期処理（実機未検証）

既存の全体読取や非同期共有が残る環境ではアクセス分離を保証できない。以下の前提が揃うまでは適用しない。現時点ではローカル開発用ソースのみ。既存環境のインストール手順を変更せず、署名鍵やアセンブリは管理しない。

## ローカル検査

Windows で .NET Framework のコンパイラと既存の CRM SDK CoreAssemblies 9.0.2.60 を使い、ここで `./verify.ps1` を実行する。別のキャッシュ位置の場合は `-SdkDirectory` に SDK と Proxy の DLL があるディレクトリを渡す。SDK の取得・接続・登録は行わない。テストは権限関数の役割・状態の組合せと不許可の列更新に加え、メモリ上の疑似サービスで同期処理を通しで動かす（判断者変更・無効化後の継続・重複所属・差し戻し・カテゴリの編集者と初期5件・グループのない旧データの拒否）。疑似サービスは DevTest で観測したパイプラインの動き（2026-12-15）を模す。PreOperation の Target に作成者・更新日時などのシステム列が入る、プラグインからの書き込みは深さ+1・SYSTEM 実行で再びステップを通る、親の SharedVariables は子から見えず要求の tag だけが届く。トランザクションの巻き戻し、カスケード共有、実際の権限判定、SYSTEM の ID の取得方法は検査対象外。

## 2026-12-18 の変更（承認グループ方式だけにした）

- グループのない申請（旧方式）とその子の行、親のない行は、作成・更新・削除のすべてを拒否する。旧データは `scripts/cleanup_legacy_data.py` で消す（ステップを一時停止して消し、必ず戻す）。
- 判断カード（`ds_decisioncard`）の処理とステップを撤去した。
- カテゴリ：作成・更新はそのグループの承認者（有効な所属行、または既定の判断者）と管理者だけ。管理者は「その承認グループの行に Write がある人」（`RetrievePrincipalAccess`）。グループの指定は必須で、付け替えは管理者も不可。グループの行をロックしてから所属を読むので、所属の解除と競合しない。削除はロールで管理者だけ。
- 承認グループを作ると、同じ処理の中で標準の5カテゴリ（`src/lib/initial-data.ts` と同じ。`tests/test_standard_categories.py` で照合）を作る。内部の作成は、深さ2以上・実行者と起点がともに SYSTEM・要求の tag が「カテゴリ表とそのグループ」を名指し、のときだけ検査を省く。
- 申請のカテゴリは、申請先のグループのカテゴリに限る（グループのないカテゴリは不可）。
- 担当変更履歴は、申請がグループに共有されている間はチームが読める（再提出のときに共有し直す）。

## 登録設計

対象は `ds_` 接頭辞の標準テーブル。アセンブリには Approval.cs のみを含める。全ステップで `DecisionFlow.Approval`、同期、呼出ユーザー、属性フィルターなし。書き換えプラグインとの実行順競合がないことを確認する。以下の組合せで PreOperation (20) と PostOperation (40) の両方が必要。

| テーブル | メッセージ |
| --- | --- |
| ds_approvalgroup, ds_approvalmember | Create / Update / Delete |
| ds_application | Create / Update / Delete |
| ds_message, ds_mention, ds_participant, ds_applicationresource, ds_decision | Create / Update / Delete |
| ds_delegationrequest | Create / Update / Delete |
| ds_aidecision | Create / Update / Delete |
| ds_category | Create / Update / Delete |

登録は `scripts/register_approval_steps.py`（足りないステップだけ作る。既定は確認だけ）。

実行者は InitiatingUserId で取得。代理人を示す入力列を信用しない。プラグイン内の行取得、アクセスチーム同期、所有権と共有の変更は SYSTEM で行う。内部の行ロック、所有権とステージ更新は、要求の tag で対象行を名指しし、かつ深さ2以上で UserId・InitiatingUserId とも SYSTEM の場合だけ内部として素通しする（tag は利用者も送れるが、SYSTEM にはなれない）。親の SharedVariables は子から見えないため使わない。PreOperation の Target に入るシステム列（作成者・更新者・日時）は利用者の指定として扱わない。作成時の所有者・状態は既定値（本人・本人の部署・有効）以外を拒否する。例外はトランザクションを中断する。管理者でも公開後のグループは削除できない。非アクティブ化は新規受付停止であり、既存の所属を解除する操作とは区別する。

申請は下書きから作成する。提出時にカテゴリの規程本文を ds_regulationsnapshot に保存し、本人と明示した関係者に加えて承認グループのアクセスチームにも共有する。担当変更時は ds_delegationhistory に記録する。提出後に変更できるのは判断者だけで、起票者か、現在も所属している担当判断者が行える（変更先は現在の承認者に限る）。判断作成時に段階を同期反映する。「差し戻し」の選択肢名は既存の判定に合わせている。下書きに戻るときはグループ共有を外し、その申請の ds_aidecision（AI判断）を削除する。ds_aidecision は承認グループの所有者が持ち、アクセスチームにだけ共有する（関係者には共有しない）。作成できるのは担当の判断者だけで、更新と利用者による削除は拒否する（2026-12-16、`docs/AI_DECISION_GROUP_ONLY.md`）。

## 稼働前に人間が確認する事項

- 実効権限を全ロール・チーム・既存共有から確認する。管理者だけが承認グループ・メンバー・規程を変更できること。一般利用者から Share、Assign、代理実行、プラグイン迂回、アクセスチーム直接編集、全体読取を外す。管理者の特権は別管理。直接読取、一覧、集計、検索は Dataverse のアクセス制御に依存する。
- 申請とメンションの Write、関係者と資料の Delete、対象テーブルの Read / Append / AppendTo などは業務上必要な Basic 範囲に限定する。投稿者・関係者・資料作成者の脱退後に所有由来の読取が残らないよう、対象子レコードの所有権を申請者へ移す。組織の旧所有者への自動再共有が無効であることを確認する。既存の共有や別の自動処理がアクセスを復活させないこと。
- グループ申請に対する旧関係者共有フロー、旧担当変更フロー、判断作成後のステージ再更新、メンションの所有権再変更を停止・分岐する。ロック用 ds_accesslock だけの書き込みで通知などを起動しない。グループ用の有効な本人接続を検証する。Teams の確認カード経路の本人特定・発行・消費は別途検証が必要。
- 署名・ソリューションへの組み込み、実際の権限・カスケード共有検証、データ移行、トリガーの共存確認は未実施。未設定の既存案件は自動移行しない。実運用の判断前に別環境で G1〜G9 を実施する。
- 特に所属・関係者の解除直後、代理作成、無効なメンション先、判断の二重登録、担当変更競合、直接の関連付け操作と一括 API を検査する。明示共有の処理時間とデッドロック、同時実行時のロールバックを実測する。関連行が1ページを超える場合は現在の実装では処理を拒否する。
- 前提: 配信するフローの接続所有者は System Administrator または ds_Admin であること（グループモードでも ds_Admin は従来の全権限を保つ）。ds_Applicant・ds_Decider だけの所有者では、コメント通知・旧案件の共有付与・判断後の段階更新が失敗する。
- ds_Admin は全件を閲覧でき、Share・Assign も持つ（信頼された役割として扱う）。グループ案件の作成・更新・削除は同期処理が判定するが、Share・Assign は同期処理の対象外。
- 申請→カテゴリの関連の削除動作（カスケード未指定）。連鎖削除を適用した環境で、メンション・返信の削除順と ParentContext の鎖、一般利用者（ds_ ロール）が会話つき下書きを削除できること（連鎖先の削除権限が要らないこと）、関係者削除時に動く旧フロー（Participant_PreDelete_RevokeAccess）が連鎖削除で失敗しないこと。親のない子行を `$ref` で後から申請に結び付けたとき Update の同期処理が動くこと。
- 確認済み（2026-12-15 DevTest の診断用プラグイン）: PreOperation の Target には作成時 createdby・createdon・modifiedby・modifiedon・modifiedonbehalfby・ownerid・owningbusinessunit・owninguser・statecode・statuscode、更新時 modifiedby・modifiedon・modifiedonbehalfby が入る。`CreateOrganizationService(null)` からの入れ子更新は深さ2、UserId・InitiatingUserId とも SYSTEM。親が実行中に足した SharedVariables は子の ParentContext から見えず、要求の tag は子の SharedVariables に届く（利用者も Web API の `?tag=` で送れる）。旧設計は最初のグループ作成で拒否されたため、上記の判定に作り直した。
- 2026-12-15 再配信の結果（管理者1人での確認、30項目中29項目が想定どおり）: グループ作成・チーム紐付け・編集時のロック・提出・チーム共有・取り下げ時の共有解除・投稿の所有者移管・If-Match 付き更新が通り、偽の tag・自己承認・無効化は拒否された。利用者が付けた tag は入れ子の呼び出しに引き継がれる（プラグインが自分の tag を付けると「同じキー」エラーで止まる＝閉じる側）。ds_ の行へ SYSTEM で書く別の部品は環境に無い（PartnerLedger は pl_ のみ）ので、設計に戻る条件には当たらない。プラグイン有効中はグループなしの申請を新規作成できないため、有効化はコードアプリのフラグON配信と同時に行う。
- 下書きの削除（2026-12-15 決定: 会話・関係者・資料・判断・担当変更履歴ごと削除）。DevTest の観測では、申請の Delete は SYSTEM で動き、関連の連鎖（子の削除・紐付け解除）は申請の PreOperation より前に、深さ1・SYSTEM 実行・InitiatingUserId＝削除した本人で行われる。子からは ParentContext に申請の Delete（stage 30、申請の ID つき）が見える。削除中の申請への入れ子のロック更新は通る。設計は次のとおり。

  | 項目 | 内容 |
  | --- | --- |
  | 連鎖 | `scripts/migrate_cascade_delete.py` で申請→子と投稿→メンションの Delete を Cascade にする。返信は自己参照のため RemoveLink のまま |
  | 子で通す条件 | 削除（または返信の親を外す更新）で、実行者が SYSTEM、ParentContext の鎖に「この申請の Delete」があり、削除した本人が起票者で、申請が下書き |
  | 最終確認 | 申請の PreOperation がロックの下で起票者・下書きを確認する。拒否すれば連鎖ごと巻き戻る |
  | 拒否が続くもの | 起票者以外・提出後・判断後の削除、投稿や判断を1件だけ直接消すこと、返信の親を直接外すこと |
  | 旧方式 | 2026-12-18 からは旧方式の申請の削除も拒否する（旧データは一時停止して消す） |
  | 試験 | 疑似環境に連鎖の順序と巻き戻しを入れ、拒否時に子が残ること、子の段階の各条件が単独で効くことを確かめる |
- 再配信後に最初に確認: プラグインの `WhoAmI` が返す ID が入れ子更新の UserId（SYSTEM）と一致すること（不一致なら内部更新が拒否され、グループ作成が失敗する＝閉じる側に倒れる）。作成時に入るシステム列の値が既定値（本人・本人の部署・状態0・状態理由1）であること。PreOperation で SharedVariables に置いた値が同じ要求の PostOperation で読めること（読めないときは全操作を拒否する＝閉じる側に倒す）。外側の要求に付けた `?tag=` が、tag なしの入れ子の SYSTEM 更新の SharedVariables に引き継がれないこと（引き継がれ、かつ ds_ 行へ SYSTEM で書く別の部品がある場合は、この判定の前提が崩れるので設計に戻る）。各テーブルで作成時の Target のキーを記録する（既定値の列が入るか）。PreOperation で自分の行をロック更新するため、If-Match 付きの更新が競合エラーにならないこと。子行の所有者変更が別の入れ子処理を起こさないこと。
- コードアプリで `ds_approvalgroup` と `ds_approvalmember` をデータソースに追加する（`.power/schemas` は Git 管理外のため、フラグONの配信前に環境で追加する。未追加だと画面のデータ読込が失敗する）。
- フラグONで `deploy_access_flows.py` と `deploy_notification_flows.py` を再配信し、関係者共有と判断の共有付与がグループ未設定の案件だけで動くことを確認する。関係者を外した直後に旧フローが共有を戻さないこと。
- Copilot・Teams の判断確定（confirm_decision / issue_decision_card）は 2026-12-18 にエージェントごと撤去した。共有解除フロー（Participant_PreDelete_RevokeAccess）はグループ案件にも呼べてしまう（閲覧を減らす方向のみ）。
- 個別フローに残る認可・一意性も要確認。投稿再送は同一のリクエストIDを保持すること。AIのバージョン照合と保存の間の競合、カテゴリ改定を跨ぐ再確認、通知失敗後の再送、担当交代通知はこのプラグインだけでは解決しない。

参考 [Microsoft Learn のアクセスチームの共有仕様](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/use-access-teams-owner-teams-collaborate-share-information)
