import { localMediaRequest } from '@/lib/create/media';
import { handleBuilderPost } from '../../../../lib/agents/builder';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  if(!localMediaRequest(request,true))return Response.json({error:'Open Orson on localhost.'},{status:403});
  return handleBuilderPost(request);
}
