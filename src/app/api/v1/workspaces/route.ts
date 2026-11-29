import { z } from 'zod';
import { readWorkspaceBody, workspaceFailure, workspaceResponse } from '@/lib/workspaces/http';
import { workspaceInput, WorkspaceError } from '@/lib/workspaces/model';
import { WorkspacePublication } from '@/lib/workspaces/publication';
import { workspaceTokenPattern } from '@/lib/workspaces/store';
import { TRANSACTION_ID_PATTERN } from '@/lib/workspaces/transaction-model';
import { listWorkspaceTransactions, prepareTransactionWorkspace } from '@/lib/workspaces/transaction-source';

const publication = new WorkspacePublication();
// A previously loaded page can still send the old standalone source field.
const source = z.literal('demo').optional();
const txId = z.string().regex(TRANSACTION_ID_PATTERN).refine((id) => id.length < 19 || id <= '9223372036854775807');
const actions = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), input: workspaceInput }).strict(),
  z.object({ action: z.literal('list-transactions'), source, before: txId.optional() }).strict(),
  z.object({ action: z.literal('preview-transaction'), source, id: txId }).strict(),
  z.object({ action: z.literal('publish'), previewToken: z.string().regex(workspaceTokenPattern), approved: z.boolean() }).strict(),
]);

export async function POST(request: Request) {
  try {
    const action = actions.safeParse(await readWorkspaceBody(request));
    if (!action.success) {
      const path = action.error.issues[0]?.path[0];
      if (path === 'previewToken' || path === 'approved') {
        throw new WorkspaceError('A current, explicitly approved preview is required to publish.', 403);
      }
      throw new WorkspaceError('Check the selected transaction or workspace settings and try again.');
    }
    const { data } = action;
    if (data.action === 'preview') return workspaceResponse(await publication.preview(data.input));
    if (data.action === 'list-transactions') return workspaceResponse(listWorkspaceTransactions(data.before));
    if (data.action === 'preview-transaction') return workspaceResponse(await publication.prepare(() => prepareTransactionWorkspace(data.id)));
    return workspaceResponse(await publication.publish(data.previewToken, data.approved), 201);
  } catch (error) {
    return workspaceFailure(error);
  }
}
