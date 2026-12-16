import { Link } from "react-router-dom";
import {
  AtSign,
  ChevronDown,
  Columns3,
  FileText,
  LayoutDashboard,
  Paperclip,
  Search,
  Send,
  Settings2,
  Sparkles,
  Gavel,
  PencilLine,
  type LucideIcon,
} from "lucide-react";
import { StageBadge } from "@/components/stage-badge";
import { ApplicationStage } from "@/types/decisionflow";

/**
 * 使い方のヘルプ。データを読まない固定の文章だけの画面。
 * 文言は画面上のボタン名・見出しと揃える（画面の文言を変えたらここも直す）。
 * 初回の設定（管理者が最初に開くと初期データがそろう・承認グループを作る）も扱う。
 */

type Step = { icon: LucideIcon; title: string; body: string };

const steps: Step[] = [
  {
    icon: PencilLine,
    title: "下書きを作る",
    body: "申請リストの「申請を作成」から、タイトルと本文を書いて下書き保存します。",
  },
  {
    icon: Send,
    title: "提出する",
    body: "保存方法で「提出する」を選び「提出」を押します。確認のあと、判断者へ届きます。",
  },
  {
    icon: Sparkles,
    title: "判断者がAIと確認する",
    body: "担当の判断者が申請を開くと、AI判断が作られます。同じ承認グループの過去の判断も材料にします。",
  },
  {
    icon: Gavel,
    title: "判断を受け取る",
    body: "判断者が承認・却下・差し戻しを決めると、メールで届きます。差し戻しは直して再提出します。",
  },
];

type ScreenGuide = { icon: LucideIcon; label: string; path: string; body: string };

const screens: ScreenGuide[] = [
  {
    icon: LayoutDashboard,
    label: "ダッシュボード",
    path: "/dashboard",
    body: "ステージ別・カテゴリ別の件数と、希望期限を過ぎた申請を確認します。",
  },
  {
    icon: FileText,
    label: "申請リスト",
    path: "/applications",
    body: "申請の作成・編集・削除・下書きへの戻しを行います。「自分」「全体」で表示範囲を切り替えます。",
  },
  {
    icon: Columns3,
    label: "判断キュー",
    path: "/queue",
    body: "自分が判断者の申請を「提出済み」「差し戻し中」「判断済み」の列で確認します。",
  },
  {
    icon: Search,
    label: "横断検索",
    path: "/search",
    body: "申請・会話・判断理由・関連資料をまとめて検索します。",
  },
  {
    icon: AtSign,
    label: "メンション",
    path: "/mentions",
    body: "自分宛てのメンションを一覧し、既読にします。",
  },
  {
    icon: Paperclip,
    label: "関連資料",
    path: "/resources",
    body: "申請に付けた資料リンクを一覧し、不要なものを削除します。",
  },
  {
    icon: Settings2,
    label: "マスタ管理",
    path: "/masters",
    body: "承認グループ、申請パターン、規程を管理します。編集は管理者が行います。",
  },
];

type Faq = { q: string; a: string[] };

const faqs: Faq[] = [
  {
    q: "申請先が選べない",
    a: [
      "受付中の承認グループがありません。管理者に、マスタ管理で承認グループを作ってもらってください。",
    ],
  },
  {
    q: "提出した申請を直したい",
    a: [
      "申請リストの「下書きに戻す」を押すと、下書きに戻って編集できます。",
      "直したら、もう一度提出してください。判断者へ改めて通知されます。",
    ],
  },
  {
    q: "AI判断はだれが見られる？",
    a: [
      "承認グループの人と管理者だけです。申請者や、グループに入っていない関係者には表示されません。同じグループの過去の申請と判断を材料にするためです。",
      "作られるのは、担当の判断者が提出済みの申請を開いたときです。担当の判断者は「判断」タブの「AI判断更新」で作り直せます。",
      "差し戻しや「下書きに戻す」で申請が下書きに戻ると、AI判断は消えます。再提出のあと、新しく作られます。",
    ],
  },
  {
    q: "AI判断の作成が失敗した・時間がかかる",
    a: [
      "失敗しても申請には影響しません。担当の判断者が「判断」タブの「AI判断更新」を押すと、もう一度作れます。",
      "作成中に申請が変わった場合は、古い内容で作った結果を保存しません。もう一度押してください。",
    ],
  },
  {
    q: "AIの推奨判断どおりに決まるの？",
    a: [
      "決まりません。AIの結果は参考情報です。判断は判断者が理由を書いて確定します。",
    ],
  },
  {
    q: "差し戻された申請はどうなる？",
    a: [
      "下書きに戻り、ステージに「差し戻し」と表示されます。申請の「概要」タブで差し戻しの理由を確認できます。",
      "直して再提出すると、判断者が改めて判断します。過去の判断記録は「経緯」タブに残ります。",
    ],
  },
  {
    q: "判断者を変えたい",
    a: [
      "提出済みの申請なら、今の判断者または管理者が、申請画面の上にある「担当を変更」で引き継げます。",
      "変更は記録に残り、新旧の判断者と申請者へメールで知らせます。",
    ],
  },
  {
    q: "申請を削除したい",
    a: [
      "自分が起票した下書きだけ、申請リストのごみ箱ボタンで削除できます。会話や判断記録も一緒に消え、元に戻せません。",
      "提出済みの申請は、先に「下書きに戻す」を押してください。",
    ],
  },
  {
    q: "関係者を追加・削除したい",
    a: [
      "申請の「関係者」タブで追加・削除します。追加した人は申請を閲覧し、会話に参加できます。",
      "削除すると、その人は申請を見られなくなります。",
    ],
  },
  {
    q: "画面が古いまま・新しいボタンが出ない",
    a: [
      "ページを再読み込みしてください。iPhone では Safari を一度閉じてから開き直してください。",
    ],
  },
];

const notifications: { when: string; to: string }[] = [
  { when: "申請が提出されたとき", to: "判断者と関係者" },
  { when: "判断が確定したとき", to: "申請者と関係者" },
  { when: "コメントでメンションされたとき", to: "メンションされた人" },
  { when: "判断担当が変わったとき", to: "新旧の判断者と申請者" },
  { when: "希望期限を過ぎた・提出から3日以上たった（毎朝9時）", to: "判断者" },
];

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h3 id={id} className="text-lg font-semibold tracking-tight">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Disclosure({ summary, children }: { summary: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-[16px] font-semibold hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
        {summary}
        <ChevronDown
          className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-2 border-t px-4 py-3 text-[15px] leading-relaxed">{children}</div>
    </details>
  );
}

export default function HelpPage() {
  return (
    <div className="max-w-5xl space-y-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">ヘルプ</h2>
        <p className="text-sm text-muted-foreground">
          DecisionFlow は、申請を提出し、判断者がAIの助言と過去の判断を参考に、理由を残して判断するアプリです。
        </p>
      </div>

      <Section id="help-flow" title="申請の流れ">
        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {steps.map((step, index) => (
            <li key={step.title} className="min-w-0 rounded-xl border bg-card p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <step.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="text-sm font-semibold text-muted-foreground">
                  {index + 1}
                </span>
                <span className="font-semibold">{step.title}</span>
              </div>
              <p className="text-[15px] leading-relaxed text-muted-foreground">{step.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="help-stages" title="ステージの見方">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border bg-card p-4 sm:grid-cols-[max-content_minmax(0,1fr)]">
          <dt><StageBadge stage={ApplicationStage.Draft} /></dt>
          <dd className="text-[15px]">まだ提出していない申請です。判断者には届いていません。</dd>
          <dt><StageBadge stage={ApplicationStage.Submitted} /></dt>
          <dd className="text-[15px]">判断者の判断を待っています。申請者は編集できません（下書きに戻すことはできます）。</dd>
          <dt><StageBadge stage={ApplicationStage.Draft} latestDecisionOptionName="差し戻し" /></dt>
          <dd className="text-[15px]">判断者から修正を求められました。直して再提出します。</dd>
          <dt><StageBadge stage={ApplicationStage.Decided} /></dt>
          <dd className="text-[15px]">承認または却下が確定しました。結果と理由は申請の「判断」タブで見られます。</dd>
        </dl>
      </Section>

      <Section id="help-roles" title="役割ごとの操作">
        <div className="space-y-2">
          <Disclosure summary="申請者（申請を出す人）">
            <p>
              申請を作るときは、まず「申請先」のグループを選びます。迷ったら「申請の目的」を書いて「候補を探す」を押すと、AIが申請先を提案します。続けて「申請パターン」を選ぶと、本文のテンプレートと規程が使えます。
            </p>
            <p>
              本文はカテゴリのテンプレートを挿入して書き始められます。「レギュレーションを確認」で、提出前に守るべき決まりを読めます。
            </p>
          </Disclosure>
          <Disclosure summary="判断者（判断する人）">
            <p>
              判断キューの「提出済み」の列から申請を開き、「判断」タブで承認・却下・差し戻しを選びます。理由は必須です。差し戻すときは、直してほしい点を具体的に書いてください。
            </p>
            <p>
              担当の申請を開くと、「判断」タブにAI判断（要約・推奨判断・リスク・同じ承認グループの類似案件）が作られます。承認グループの人と管理者だけが見られ、申請者には表示されません。
            </p>
            <p>
              判断キューから開いた申請は、「前の申請」「次の申請」ボタン、またはキーボードの [ と ] で順に移れます。
            </p>
            <p>
              自分では判断できない申請は、申請画面の上にある「担当を変更」で別の判断者へ引き継げます。判断の内容は「判断記録を印刷」で紙やPDFに残せます。
            </p>
          </Disclosure>
          <Disclosure summary="関係者（相談に加わる人）">
            <p>
              申請の関係者に追加されると、申請を閲覧し、「会話」タブでコメントや返信ができます。提出されたときと判断が確定したときに、メールが届きます。
            </p>
          </Disclosure>
          <Disclosure summary="管理者">
            <p>
              マスタ管理で承認グループ（受付先・既定の判断者・承認メンバー）と、申請パターン・規程を管理します。判断選択肢（承認・却下・差し戻し）は固定で、変更できません。
            </p>
            <p>
              導入直後は、管理者がアプリを最初に開いたときに、初期の申請パターンと判断選択肢が作られます。そのあと承認グループを1つ以上作ると、申請を受け付けられるようになります。
            </p>
          </Disclosure>
        </div>
      </Section>

      <Section id="help-conversation" title="会話とメンション">
        <div className="space-y-2 rounded-xl border bg-card p-4 text-[15px] leading-relaxed">
          <p>
            申請の「会話」タブで、申請者・判断者・関係者がやり取りできます。返信はコメントの下にまとまります。
          </p>
          <p>
            「メンション先」で相手を選んで投稿すると、その人にメールが届き、メンション画面にも表示されます。選べるのは、その申請の申請者・判断者・関係者です。
          </p>
        </div>
      </Section>

      <Section id="help-screens" title="画面の一覧">
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {screens.map((screen) => (
            <li key={screen.path} className="min-w-0">
              <Link
                to={screen.path}
                className="flex h-full min-h-12 items-start gap-3 rounded-xl border bg-card p-4 hover:bg-muted/50"
              >
                <screen.icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-semibold">{screen.label}</span>
                  <span className="block text-[15px] leading-relaxed text-muted-foreground">
                    {screen.body}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="help-notifications" title="メールが届くとき">
        <div className="overflow-hidden rounded-xl border bg-card">
          <table className="w-full text-left text-[15px]">
            <thead className="bg-muted/40 text-sm text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-semibold">きっかけ</th>
                <th scope="col" className="px-4 py-2 font-semibold">届く人</th>
              </tr>
            </thead>
            <tbody>
              {notifications.map((row) => (
                <tr key={row.when} className="border-t">
                  <td className="px-4 py-3 align-top">{row.when}</td>
                  <td className="px-4 py-3 align-top">{row.to}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="help-faq" title="困ったとき">
        <div className="space-y-2">
          {faqs.map((faq) => (
            <Disclosure key={faq.q} summary={faq.q}>
              {faq.a.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </Disclosure>
          ))}
        </div>
      </Section>
    </div>
  );
}
