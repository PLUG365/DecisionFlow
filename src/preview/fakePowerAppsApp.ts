// 見た目の確認用（開発専用）：getContext の代わり。src/preview/fakePowerAppsApp.ts として置く。架空の利用者を返す。
// アプリが読む項目（user.fullName / userPrincipalName / objectId など）に合わせて足す。
export async function getContext() {
  return {
    user: { fullName: '確認 太郎', userPrincipalName: 'preview.user', objectId: 'preview-user' },
    app: { appId: 'preview', environmentId: 'preview' },
    host: { sessionId: 'preview' },
  }
}
