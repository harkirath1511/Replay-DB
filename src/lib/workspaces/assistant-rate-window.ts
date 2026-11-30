export const assistantWindowMs = 60_000;
export const assistantWorkspaceLimit = 6;

export type AssistantWindow = { total: number; workspaces: Record<string, number> };

export function nextAssistantWindow(id: string, current?: AssistantWindow) {
  const total = current?.total ?? 0;
  const used = current?.workspaces[id] ?? 0;
  if (total >= 12 || used >= assistantWorkspaceLimit) return null;
  return { total: total + 1, workspaces: { ...current?.workspaces, [id]: used + 1 } };
}
