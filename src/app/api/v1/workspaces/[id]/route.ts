import { workspaceFailure, workspaceResponse } from '@/lib/workspaces/http';
import { WorkspaceStore } from '@/lib/workspaces/store';

const store = new WorkspaceStore();
type Route = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Route) {
  try {
    const workspace = await store.get((await params).id);
    return workspace ? workspaceResponse(workspace) : workspaceResponse({ error: 'Workspace link unavailable.' }, 404);
  } catch (error) {
    return workspaceFailure(error);
  }
}

export async function DELETE(request: Request, { params }: Route) {
  try {
    const token = request.headers.get('Authorization')?.match(/^Bearer ([a-zA-Z0-9_-]{32})$/i)?.[1];
    if (token && await store.revoke((await params).id, token)) return workspaceResponse({ revoked: true });
    return workspaceResponse({ error: 'Workspace link unavailable or owner key invalid.' }, 404);
  } catch (error) {
    return workspaceFailure(error);
  }
}
