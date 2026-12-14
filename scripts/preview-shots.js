// 見た目の確認用（開発専用）：見本データで起動したアプリを Playwright で撮影する。
// Playwright MCP の browser_run_code_unsafe に filename で渡して使う（このファイルは関数式1つだけを持つ）。
// 起動: VITE_DECISIONFLOW_APPROVAL_GROUPS=1 npm run preview:ui 。出力先 df-preview/ は Git の管理外。
async (page) => {
  // 手元の確認用サーバー（vite.preview.config.ts の host・port と合わせる）。
  const BASE = ['http', '//' + ['127', '0', '0', '1'].join('.') + ':5174'].join(':')
  const DIR = 'DecisionSupport/df-preview'
  // name: ファイル名、path: 開く画面、then: 開いた後の操作（任意）
  const SCREENS = [
    { name: 'dashboard', path: '/dashboard' },
    { name: 'applications', path: '/applications' },
    {
      name: 'application-new',
      path: '/applications',
      then: async (p) => {
        await p.getByRole('button', { name: '申請を作成' }).click()
        await p.waitForTimeout(400)
        await p.getByRole('button', { name: '申請先を選択 申請先を選択' }).click()
        await p.waitForTimeout(300)
        await p.getByRole('option', { name: /営業部/ }).first().click()
        await p.waitForTimeout(300)
      },
    },
    {
      name: 'detail',
      path: '/queue',
      then: async (p) => {
        await p.getByText(/A社向け/).first().click()
        await p.waitForTimeout(600)
      },
    },
    { name: 'masters', path: '/masters' },
    {
      name: 'masters-group',
      path: '/masters',
      then: async (p) => {
        await p.getByRole('button', { name: 'グループを選択 グループを選択' }).click()
        await p.waitForTimeout(300)
        await p.getByRole('option', { name: /営業部/ }).first().click()
        await p.waitForTimeout(300)
      },
    },
  ]
  const DEVICES = [
    { name: 'm', schemes: ['light', 'dark'], options: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: 'pc', schemes: ['light'], options: { viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 } },
  ]
  const browser = page.context().browser()
  const shots = []
  const problems = []
  for (const device of DEVICES) {
    for (const scheme of device.schemes) {
      const ctx = await browser.newContext({ ...device.options, colorScheme: scheme, locale: 'ja-JP' })
      const p = await ctx.newPage()
      p.on('pageerror', e => problems.push(`${device.name}-${scheme} pageerror: ${e.message.slice(0, 200)}`))
      for (const screen of SCREENS) {
        try {
          await p.goto(BASE + screen.path, { waitUntil: 'networkidle' })
          await p.waitForTimeout(500)
          if (screen.then) await screen.then(p)
        } catch (e) {
          problems.push(`${device.name}-${scheme}「${screen.name}」：操作に失敗 ${String(e.message).slice(0, 120)}`)
          continue
        }
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        if (overflow > 0) problems.push(`${device.name}-${scheme}「${screen.name}」：ページが横に ${overflow}px はみ出している`)
        const path = `${DIR}/${device.name}-${scheme}-${screen.name}.png`
        await p.screenshot({ path, fullPage: !screen.name.startsWith('application-new') })
        shots.push(path)
      }
      await ctx.close()
    }
  }
  return { shots, problems }
}
