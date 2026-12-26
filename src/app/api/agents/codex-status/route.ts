import { localMediaRequest } from '@/lib/create/media';
import { NextResponse } from 'next/server';
import { checkCodexStatus } from '../../../../lib/agents/codexCli';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<NextResponse> {
  if(!localMediaRequest(req,false))return NextResponse.json({error:'Open Orson on localhost.'},{status:403});
  const status = await checkCodexStatus();
  return NextResponse.json(status, { status: 200 });
}
