import { z } from 'zod';
import { readWorkspaceBody, workspaceFailure, workspaceResponse } from '@/lib/workspaces/http';
import { workspaceInput, WorkspaceError } from '@/lib/workspaces/model';
import { WorkspacePublication } from '@/lib/workspaces/publication';

const publication = new WorkspacePublication();
const actions = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), input: workspaceInput }).strict(),
  z.object({ action: z.literal('publish'), previewToken: z.string().length(32), approved: z.boolean() }).strict(),
]);

export async function POST(request: Request) {
  try {
    const action = actions.safeParse(await readWorkspaceBody(request));
    if (!action.success) {
      const path = action.error.issues[0]?.path[0];
      if (path === 'previewToken' || path === 'approved') {
        throw new WorkspaceError('A current, explicitly approved preview is required to publish.', 403);
      }
      throw new WorkspaceError('Check the title, description, source case, SQL, and selected schema. Use distinct lowercase names for tables and columns.');
    }
    const { data } = action;
    if (data.action === 'preview') return workspaceResponse(await publication.preview(data.input));
    return workspaceResponse(await publication.publish(data.previewToken, data.approved), 201);
  } catch (error) {
    return workspaceFailure(error);
  }
}
