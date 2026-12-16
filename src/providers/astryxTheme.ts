// astryx の neutral テーマに、UIデザイン基準（DADS準拠）の数値を当てる。
// 色は [ライト, ダーク] の組で指定する。フォントは外部フォントを読み込まず、端末のシステムフォントにする。
import { defineTheme } from '@astryxdesign/core/theme'
import { neutralTheme } from '@astryxdesign/theme-neutral'

const systemFont = 'system-ui, -apple-system, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Meiryo", sans-serif'

export const dadsTheme = defineTheme({
  name: 'dads',
  extends: neutralTheme,
  tokens: {
    '--font-family-body': systemFont,
    '--font-family-heading': systemFont,
    '--color-background-body': ['#F7F8FA', '#111827'],
    '--color-background-surface': ['#FFFFFF', '#1F2937'],
    '--color-background-card': ['#FFFFFF', '#1F2937'],
    '--color-background-muted': ['#F1F4F8', '#1A2436'],
    '--color-background-popover': ['#FFFFFF', '#263346'],
    '--color-text-primary': ['#1A1A1A', '#F9FAFB'],
    '--color-text-secondary': ['#525252', '#CBD5E1'],
    '--color-accent': ['#0031D8', '#66A6FF'],
    '--color-accent-muted': ['#EAF0FF', '#213656'],
    '--color-on-accent': ['#FFFFFF', '#071A38'],
    '--color-text-accent': ['#0031D8', '#66A6FF'],
    '--color-icon-accent': ['#0031D8', '#66A6FF'],
    // astryx：--color-border はカード・区切り線、--color-border-emphasized は入力欄の枠。
    // DADS：区切りは薄く（#D3D6DD）、入力欄の境界は濃く（#666666）。
    '--color-border': ['#D3D6DD', '#4B5563'],
    '--color-border-emphasized': ['#666666', '#94A3B8'],
    '--color-error': ['#B3261E', '#FFB4AB'],
    '--color-error-muted': ['#FFF0EE', '#45221F'],
    '--color-on-error': ['#FFFFFF', '#3B0B08'],
    // フォーカス枠：キーボード操作時のみ控えめな 1.5px 枠。入力欄の太い内枠リングは出さない（DADS基準）。
    '--focus-outline-width': '1.5px',
    '--focus-outline-offset': '2px',
    '--focus-outline-color': ['#0031D8', '#FFDA69'],
    '--shadow-inset-selected': 'none',
    // カード影：ライトは控えめ、ダークは省く（DADS基準）。
    '--shadow-low': ['0px 2px 8px rgba(0, 0, 0, 0.04)', 'none'],
    // 文字の大きさ：astryx は rem 基準で、PartnerLedger の :root は14pxのため14/16倍に縮む。
    // --font-size-* も含めて UIデザイン基準「道具の画面」の値を px で固定する（本文15・補助13・見出し17・画面タイトル20）。
    '--font-size-xs': '12px',
    '--font-size-sm': '13px',
    '--font-size-base': '15px',
    '--font-size-lg': '17px',
    '--font-size-xl': '20px',
    '--font-size-2xl': '24px',
    '--text-body-size': '15px',
    '--text-label-size': '15px',
    '--text-supporting-size': '13px',
    '--text-heading-1-size': '24px',
    '--text-heading-2-size': '20px',
    '--text-heading-3-size': '17px',
    '--text-heading-4-size': '15px',
    '--radius-element': '8px',
    '--radius-container': '12px',
  },
})
