import { localMediaRequest } from '@/lib/create/media';
import { NextResponse } from 'next/server';
import {
  CriticRequestSchema,
  CriticResponseSchema,
} from '../../../../lib/scene/schema';
import { runDemoCritic } from '../../../../lib/agents/demoAgents';
import {
  buildCriticSystemPrompt,
  serializeSceneForAgent,
} from '../../../../lib/agents/prompts';
import {
  callCodexCliJson,
  CodexUnavailableError,
} from '../../../../lib/agents/codexCli';
import {
  callProviderJson,
  DEFAULT_PROVIDER_MODELS,
  resolveApiKey,
} from '../../../../lib/agents/providers';

export const runtime = 'nodejs';

export async function POST(req: Request): Promise<NextResponse> {
  if(!localMediaRequest(req,true))return NextResponse.json({error:'Open Orson on localhost.'},{status:403});
  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const parsedReq = CriticRequestSchema.safeParse(rawBody);
    if (!parsedReq.success) {
      return NextResponse.json(
        {
          error: 'Invalid Critic request payload.',
          issues: parsedReq.error.issues,
        },
        { status: 400 },
      );
    }

    const {
      shotId,
      shotName,
      scene,
      frames,
      provider,
      model,
      reasoningEffort,
      totalShots,
    } = parsedReq.data;

    if (provider === 'demo') {
      const result = runDemoCritic(scene, shotId, totalShots);
      return NextResponse.json(CriticResponseSchema.parse(result), { status: 200 });
    }

    const systemPrompt = buildCriticSystemPrompt();
    const compactScene = serializeSceneForAgent(scene);
    const userText = [
      `ShotId: ${shotId}`,
      shotName ? `ShotName: ${shotName}` : null,
      `TotalShots: ${totalShots}`,
      `SceneIR: ${compactScene}`,
    ]
      .filter(Boolean)
      .join('\n');

    const images = frames.map((f) => ({
      dataUrl: f.dataUrl,
      label: `Beat "${f.beatLabel}" at t=${f.timestamp}s`,
    }));

    let resolvedModel: string;
    let rawResult: unknown;

    if (provider === 'codex') {
      resolvedModel = model?.trim() || DEFAULT_PROVIDER_MODELS.codex;
      rawResult = await callCodexCliJson({
        model: resolvedModel,
        effort: reasoningEffort ?? 'low',
        systemPrompt,
        userText,
        images,
      });
    } else {
      const apiKey = resolveApiKey(provider, req.headers.get('x-provider-api-key'));
      if (!apiKey) {
        return NextResponse.json(
          {
            error: `Missing API key for provider "${provider}". Switch to Demo Mode or configure your key in Agent Settings.`,
          },
          { status: 401 },
        );
      }

      resolvedModel = model?.trim() || DEFAULT_PROVIDER_MODELS[provider];
      rawResult = await callProviderJson({
        provider,
        model: resolvedModel,
        apiKey,
        systemPrompt,
        userText,
        images,
      });
    }

    const resultObj =
      rawResult !== null && typeof rawResult === 'object'
        ? (rawResult as Record<string, unknown>)
        : {};

    const normalizedDiagnostics = Array.isArray(resultObj.diagnostics)
      ? resultObj.diagnostics.map((item, idx) => {
          if (item !== null && typeof item === 'object') {
            const d = item as Record<string, unknown>;
            return {
              ...d,
              id: typeof d.id === 'string' && d.id ? d.id : `${shotId}-diag-${idx + 1}`,
              shotId: typeof d.shotId === 'string' && d.shotId ? d.shotId : shotId,
            };
          }
          return item;
        })
      : resultObj.diagnostics;

    const parsedRes = CriticResponseSchema.safeParse({
      ...resultObj,
      diagnostics: normalizedDiagnostics,
      provider,
      model: resolvedModel,
    });

    if (!parsedRes.success) {
      return NextResponse.json(
        {
          error: 'Provider returned an invalid CriticResponse payload.',
          issues: parsedRes.error.issues,
        },
        { status: 502 },
      );
    }

    return NextResponse.json(parsedRes.data, { status: 200 });
  } catch (err) {
    if (err instanceof CodexUnavailableError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    const message = err instanceof Error ? err.message : 'Visual Critic request failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
