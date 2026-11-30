import { buildAssistantEvidence, chatRequestSchema, validateAssistantOutput, validateChatOutput } from '@/lib/workspaces/assistant-evidence';
import { assistantConfigured, requestBugChat, requestBugExplanation } from '@/lib/workspaces/assistant-provider';
import { assistantWindowMs, nextAssistantWindow, type AssistantWindow } from '@/lib/workspaces/assistant-rate-window';
import { readWorkspaceBody, workspaceFailure, workspaceOwnerKey, workspaceResponse } from '@/lib/workspaces/http';
import { WorkspaceError } from '@/lib/workspaces/model';
import { WorkspaceStore } from '@/lib/workspaces/store';
import { hasReproduction } from '@/lib/workspaces/transaction-model';

export const runtime = 'nodejs';
export const maxDuration = 30;

const store = new WorkspaceStore();
let localMinute = -1;
let localWindow: AssistantWindow | undefined;

type Route = { params: Promise<{ id: string }> };

async function ownedWorkspace(id: string, request: Request) {
  const key = workspaceOwnerKey(request);
  const workspace = key && await store.getOwned(id, key);
  if (!workspace) throw new WorkspaceError('Workspace link unavailable or owner key invalid.', 404);
  return workspace;
}

async function reserveRequest(id: string, signal: AbortSignal) {
  const minute = Math.floor(Date.now() / assistantWindowMs);
  if (store.hosted) return store.hosted.reserveAssistantRequest(id, minute, signal);
  if (localMinute !== minute) {
    localMinute = minute;
    localWindow = undefined;
  }
  const next = nextAssistantWindow(id, localWindow);
  if (!next) return false;
  localWindow = next;
  return true;
}

async function requireEmptyBody(request: Request) {
  // Next can represent an empty browser POST as a readable stream.
  const reader = request.body?.getReader();
  if (!reader) return;
  const timeout = AbortSignal.timeout(2_000);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  timeout.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (timeout.aborted || value?.byteLength) throw new WorkspaceError('The assistant request must have an empty body.', 400);
      if (done) return;
    }
  } finally {
    timeout.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function GET(request: Request, { params }: Route) {
  try {
    const workspace = await ownedWorkspace((await params).id, request);
    return workspaceResponse({ workspace });
  } catch (error) {
    return workspaceFailure(error);
  }
}

export async function POST(request: Request, { params }: Route) {
  try {
    const { id } = await params;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(26_000)]);
    const workspace = await ownedWorkspace(id, request);
    if (!hasReproduction(workspace)) throw new WorkspaceError('This workspace does not have a verified reproduction check.', 422);
    if (!assistantConfigured()) throw new WorkspaceError('The AI assistant is unavailable until a model provider is configured.', 503);
    const isChat = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() === 'application/json';
    const chat = isChat ? chatRequestSchema.safeParse(await readWorkspaceBody(request)) : null;
    if (chat && !chat.success) throw new WorkspaceError('Send a short question about the replay without logs or credentials.');
    if (!chat) await requireEmptyBody(request);
    const evidence = buildAssistantEvidence(workspace);
    if (!await reserveRequest(id, signal)) {
      const response = workspaceResponse({ error: 'The assistant reached its request limit. Try again in a minute.' }, 429);
      response.headers.set('Retry-After', String(Math.ceil((assistantWindowMs - Date.now() % assistantWindowMs) / 1_000)));
      return response;
    }
    if (chat?.success) {
      const reply = validateChatOutput(await requestBugChat(evidence, chat.data, signal), evidence);
      if (!reply) throw new WorkspaceError('The model did not return a usable reply. Try again.', 502);
      return workspaceResponse({ reply });
    }
    const explanation = validateAssistantOutput(await requestBugExplanation(evidence, signal), evidence);
    if (!explanation) throw new WorkspaceError('The model did not return a usable explanation. Try again.', 502);
    return workspaceResponse({ explanation });
  } catch (error) {
    return workspaceFailure(error);
  }
}
