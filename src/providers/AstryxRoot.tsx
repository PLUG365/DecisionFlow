// astryx の共通の土台：日本語の表示（i18n）と DADS テーマを、アプリ全体に一度だけ当てる。
// テストで部品を単体で描画するときも、この部品で包む（包まないと「Required」など英語になる）。
import type { ReactNode } from 'react'
import { Theme } from '@astryxdesign/core/theme'
import { InternationalizationProvider } from '@astryxdesign/core/i18n'
import jaJP from '@astryxdesign/core/locales/ja-JP.generated.js'
import { dadsTheme } from './astryxTheme'

export type AstryxColorMode = 'light' | 'dark' | 'system'

export function AstryxRoot({ mode = 'system', children }: { mode?: AstryxColorMode; children: ReactNode }) {
  return <InternationalizationProvider locale="ja-JP" messages={{ 'ja-JP': jaJP }}>
    <Theme theme={dadsTheme} mode={mode}>{children}</Theme>
  </InternationalizationProvider>
}
