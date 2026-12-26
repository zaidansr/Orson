import { localMediaRequest } from '@/lib/create/media';
import { NextResponse } from 'next/server';
import {
  DirectorRequestSchema,
  DirectorResponseSchema,
  ScenePatchSchema,
} from '../../../../lib/scene/schema';
import { runDemoDirector } from '../../../../lib/agents/demoAgents';
import {
  buildDirectorSystemPrompt,
  estimateTokens,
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

    const parsedReq = DirectorRequestSchema.safeParse(rawBody);
    if (!parsedReq.success) {
      return NextResponse.json(
        {
          error: 'Invalid Director request payload.',
          issues: parsedReq.error.issues,
        },
        { status: 400 },
      );
    }

    const {
      prompt,
      scene,
      shotName,
      styleBrief,
      provider,
      model,
      reasoningEffort,
      fromCriticDiagnostic,
    } = parsedReq.data;

    const systemPrompt = buildDirectorSystemPrompt();
    const compactScene = serializeSceneForAgent(scene);
    const userText = [
      shotName ? `Shot: ${shotName}` : null,
      styleBrief ? `Style: ${styleBrief}` : null,
      fromCriticDiagnostic
        ? `CriticDiagnostic: ${JSON.stringify(fromCriticDiagnostic)}`
        : null,
      `Prompt: ${prompt}`,
      `SceneIR: ${compactScene}`,
    ]
      .filter(Boolean)
      .join('\n');

    if (provider === 'demo') {
      const { patch, agentNote } = runDemoDirector(scene, prompt, fromCriticDiagnostic);
      const tokenEstimate = {
        input: estimateTokens(`${systemPrompt}\n${userText}`),
        output: estimateTokens(JSON.stringify({ patch, agentNote })),
      };

      const payload = DirectorResponseSchema.parse({
        patch,
        agentNote,
        provider: 'demo',
        model: model?.trim() || DEFAULT_PROVIDER_MODELS.demo,
        tokenEstimate,
      });

      return NextResponse.json(payload, { status: 200 });
    }

    let resolvedModel: string;
    let rawResult: unknown;

    if (provider === 'codex') {
      resolvedModel = model?.trim() || DEFAULT_PROVIDER_MODELS.codex;
      rawResult = await callCodexCliJson({
        model: resolvedModel,
        effort: reasoningEffort ?? 'low',
        systemPrompt,
        userText,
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
      });
    }

    const resultObj =
      rawResult !== null && typeof rawResult === 'object'
        ? (rawResult as Record<string, unknown>)
        : {};
    const patchCandidate = resultObj.patch ?? rawResult;
    const parsedPatch = ScenePatchSchema.safeParse(patchCandidate);

    if (!parsedPatch.success) {
      return NextResponse.json(
        {
          error: 'Provider returned an invalid ScenePatch payload.',
          issues: parsedPatch.error.issues,
        },
        { status: 502 },
      );
    }

    const agentNote =
      typeof resultObj.agentNote === 'string' && resultObj.agentNote.trim()
        ? resultObj.agentNote.trim()
        : parsedPatch.data.summary;

    const tokenEstimate = {
      input: estimateTokens(`${systemPrompt}\n${userText}`),
      output: estimateTokens(JSON.stringify({ patch: parsedPatch.data, agentNote })),
    };

    const payload = DirectorResponseSchema.parse({
      patch: parsedPatch.data,
      agentNote,
      provider,
      model: resolvedModel,
      tokenEstimate,
    });

    return NextResponse.json(payload, { status: 200 });
  } catch (err) {
    if (err instanceof CodexUnavailableError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    const message = err instanceof Error ? err.message : 'Director agent request failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
