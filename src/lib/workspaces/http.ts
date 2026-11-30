import { NextResponse } from 'next/server';
import { WorkspaceError } from './model';

export function workspaceOwnerKey(request: Request) {
  return request.headers.get('Authorization')?.match(/^Bearer ([a-zA-Z0-9_-]{32})$/i)?.[1];
}

const MAX_BODY_BYTES = 16_384;

export async function readWorkspaceBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new WorkspaceError('Send a JSON workspace request.');
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new WorkspaceError('The workspace request is too large.', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError('Send a valid JSON workspace request.');
  } finally {
    reader.releaseLock();
  }
}

export function workspaceResponse(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

export function workspaceFailure(error: unknown) {
  // Do not log request bodies, SQL, preview capabilities, or database errors.
  return error instanceof WorkspaceError
    ? workspaceResponse({ error: error.message }, error.status)
    : workspaceResponse({ error: 'ReplayDB could not complete the workspace request. Try again shortly.' }, 500);
}
