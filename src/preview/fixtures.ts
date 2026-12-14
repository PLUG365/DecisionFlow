// 見た目の確認用（開発専用）の見本データ。人名・組織名はすべて架空。アプリ本体からは import しない。
// systemusers の先頭が「現在の利用者」になる（偽物の getClient は絞り込み条件を無視するため）。
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const day = (offset: number) => new Date(Date.UTC(2026, 11, 15 + offset, 1, 30)).toISOString()

const U = { me: id(1), hanako: id(2), ichiro: id(3), long: id(4), jiro: id(5) }
const G = { sales: id(11), dx: id(12), old: id(13) }
const C = { general: id(21), discount: id(22), dx: id(23) }
const O = { approve: id(31), reject: id(32), back: id(33) }
const A = { draft: id(41), toMe: id(42), mine: id(43), legacy: id(44), oldGroup: id(45) }

const user = (systemuserid: string, fullname: string) => ({
  systemuserid, fullname, azureactivedirectoryobjectid: systemuserid,
  internalemailaddress: `${systemuserid.slice(-4)}@example.invalid`,
})

export const tables: Record<string, Record<string, unknown>[]> = {
  systemusers: [
    user(U.me, "確認 太郎"),
    user(U.hanako, "判断 花子"),
    user(U.ichiro, "申請 一郎"),
    user(U.long, "長い名前の承認者 佐々木 恵美子（経営企画部 兼 DX推進室）"),
    user(U.jiro, "関係 次郎"),
  ],
  ds_approvalgroups: [
    { ds_approvalgroupid: G.sales, ds_name: "営業部", ds_description: "値引き・特別条件・大口契約の申請を受け付けます。", _ds_deciderid_value: U.hanako, statecode: 0 },
    { ds_approvalgroupid: G.dx, ds_name: "DX推進プロジェクト（2026年度 全社業務改革）", ds_description: "", _ds_deciderid_value: U.long, statecode: 0 },
    { ds_approvalgroupid: G.old, ds_name: "旧 営業企画課", ds_description: "組織変更により受付を停止しました。", _ds_deciderid_value: U.me, statecode: 1 },
  ],
  ds_approvalmembers: [
    { ds_approvalmemberid: id(51), _ds_approvalgroupid_value: G.sales, _ds_userid_value: U.me },
    { ds_approvalmemberid: id(52), _ds_approvalgroupid_value: G.sales, _ds_userid_value: U.ichiro },
    { ds_approvalmemberid: id(53), _ds_approvalgroupid_value: G.dx, _ds_userid_value: U.jiro },
  ],
  ds_categories: [
    { ds_categoryid: C.general, ds_name: "一般申請", ds_sortorder: 1, ds_description: "どのグループでも使える共通の申請",
      ds_template: "【目的】\n【内容】\n【金額・期限】", ds_regulationtext: "10万円以上は見積書を2社分添付する。期限は提出から5営業日以上空ける。" },
    { ds_categoryid: C.discount, ds_name: "特別値引き申請", ds_sortorder: 2, _ds_approvalgroupid_value: G.sales,
      ds_template: "【顧客】\n【値引き率】\n【理由】", ds_regulationtext: "値引き率20%を超える場合は粗利の試算を添付する。" },
    { ds_categoryid: C.dx, ds_name: "DX投資", ds_sortorder: 3, _ds_approvalgroupid_value: G.dx },
  ],
  ds_decisionoptions: [
    { ds_decisionoptionid: O.approve, ds_name: "承認", ds_description: "申請内容を承認する", ds_sortorder: 1 },
    { ds_decisionoptionid: O.reject, ds_name: "却下", ds_description: "申請内容を却下する", ds_sortorder: 2 },
    { ds_decisionoptionid: O.back, ds_name: "差し戻し", ds_description: "追加情報や修正を求めて差し戻す", ds_sortorder: 3 },
  ],
  ds_applications: [
    { ds_applicationid: A.draft, ds_name: "展示会出展費の申請", ds_body: "【目的】新規顧客の獲得\n【内容】春の展示会に出展\n【金額・期限】45万円", ds_stage: 100000000,
      _ds_approvalgroupid_value: G.sales, _ds_categoryid_value: C.general, _ds_deciderid_value: U.hanako, _createdby_value: U.me,
      createdon: day(-2), modifiedon: day(-1), ds_duedate: day(10) },
    { ds_applicationid: A.toMe, ds_name: "A社向け 年間保守契約の特別値引き（前年比25%・3年契約への切り替えに伴う条件変更）",
      ds_body: "【顧客】A社\n【値引き率】25%\n【理由】3年契約への切り替え", ds_stage: 100000001, ds_submittedat: day(-3),
      _ds_approvalgroupid_value: G.sales, _ds_categoryid_value: C.discount, _ds_deciderid_value: U.me, _createdby_value: U.ichiro,
      ds_regulationsnapshot: "値引き率20%を超える場合は粗利の試算を添付する。", createdon: day(-4), modifiedon: day(-3), ds_duedate: day(2),
      ds_aiapplicationsummary: "3年契約への切り替えを条件に、年間保守を25%値引きする申請。", ds_aidecisionoptiontext: "差し戻し",
      ds_aidecisioncomment: "規程上、20%超の値引きには粗利試算の添付が必要ですが、添付がありません。", ds_aidecisionupdatedat: day(-3) },
    { ds_applicationid: A.mine, ds_name: "業務ソフトのライセンス追加", ds_body: "10ライセンス追加", ds_stage: 100000001, ds_submittedat: day(-1),
      _ds_approvalgroupid_value: G.dx, _ds_categoryid_value: C.dx, _ds_deciderid_value: U.long, _createdby_value: U.me,
      createdon: day(-1), modifiedon: day(-1) },
    { ds_applicationid: A.legacy, ds_name: "備品購入（グループ導入前の申請）", ds_body: "ノートPC 2台", ds_stage: 100000004, ds_submittedat: day(-20),
      _ds_categoryid_value: C.general, _ds_deciderid_value: U.hanako, _createdby_value: U.me, createdon: day(-21), modifiedon: day(-18) },
    { ds_applicationid: A.oldGroup, ds_name: "販促物の増刷", ds_body: "パンフレット5,000部", ds_stage: 100000001, ds_submittedat: day(-6),
      _ds_approvalgroupid_value: G.old, _ds_categoryid_value: C.general, _ds_deciderid_value: U.me, _createdby_value: U.jiro,
      ds_regulationsnapshot: "10万円以上は見積書を2社分添付する。", createdon: day(-7), modifiedon: day(-6) },
  ],
  ds_participants: [
    { ds_participantid: id(61), ds_name: "関係者", ds_role: 100000003, _ds_applicationid_value: A.toMe, _ds_userid_value: U.jiro, _ds_addedbyid_value: U.ichiro, ds_addedat: day(-3) },
  ],
  ds_messages: [
    { ds_messageid: id(71), ds_name: "投稿", ds_body: "粗利の試算は来週添付します。先に方向性だけご確認ください。", ds_kind: 100000000,
      _ds_applicationid_value: A.toMe, _createdby_value: U.ichiro, createdon: day(-2) },
    { ds_messageid: id(72), ds_name: "通知", ds_body: "申請 一郎 さんがあなたを関係者に追加しました。", ds_kind: 100000003,
      _ds_applicationid_value: A.toMe, _createdby_value: U.ichiro, createdon: day(-3) },
  ],
  ds_mentions: [
    { ds_mentionid: id(81), ds_name: "メンション", ds_isread: false, _ds_messageid_value: id(71), _ds_targetuserid_value: U.me, createdon: day(-2) },
  ],
  ds_decisions: [
    { ds_decisionid: id(91), ds_name: "判断", ds_rationale: "予算内のため承認。", ds_decidedat: day(-18),
      _ds_applicationid_value: A.legacy, _ds_deciderid_value: U.hanako, _ds_decisionoptionid_value: O.approve },
  ],
  ds_applicationresources: [
    { ds_applicationresourceid: id(101), ds_name: "見積書（A社）", ds_url: "https://example.invalid/quote", ds_description: "",
      _ds_applicationid_value: A.toMe, _createdby_value: U.ichiro, createdon: day(-3) },
  ],
  ds_delegationhistories: [],
}
