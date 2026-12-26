import { handleRevisePost } from '../../../lib/agents/revise';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  return handleRevisePost(request);
}
