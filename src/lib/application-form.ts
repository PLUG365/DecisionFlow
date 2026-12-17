export function closeAction(busy: boolean, initial: string, current: string) {
  if (busy) return "wait";
  return initial === current ? "close" : "confirm";
}

export function routeIssue(groupId: string, options: { value: string }[], selected: string) {
  if (!groupId) return null;
  if (!options.length) {
    return "自分以外に選べる判断者がいません。別の申請先を選ぶか、管理者に承認メンバーの追加を依頼してください。";
  }
  return options.some(option => option.value === selected) ? null : "判断者を選択してください。";
}
