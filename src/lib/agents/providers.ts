import type { AgentProviderId } from '../scene/schema';

export type RemoteAgentProviderId = Exclude<AgentProviderId, 'demo' | 'codex'>;

export const DEFAULT_PROVIDER_MODELS: Record<AgentProviderId, string> = {
  demo: 'orson-demo-v1',
  codex: 'gpt-6.3-astra',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-sonnet-latest',
  openrouter: 'openai/gpt-4o-mini',
};

const ENV_KEY_MAP: Record<RemoteAgentProviderId, string> = {
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

/**
 * Resolves a provider API key, preferring a trimmed request header key
 * and falling back to the corresponding environment variable.
 */
export function resolveApiKey(
  provider: RemoteAgentProviderId,
  headerKey?: string | null,
): string | null {
  const fromHeader = headerKey?.trim();
  if (fromHeader) return fromHeader;

  const envName = ENV_KEY_MAP[provider];
  const fromEnv = process.env[envName]?.trim();
  return fromEnv || null;
}

/**
 * Strips optional markdown code fences and parses the first balanced JSON object.
 */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Provider returned an empty response.');
  }

  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const parsed: unknown = JSON.parse(candidate);
    if (parsed !== null && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // Fall through to balanced-brace scanner.
  }

  const startIdx = candidate.indexOf('{');
  if (startIdx === -1) {
    throw new Error('Provider response did not contain a JSON object.');
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIdx; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const slice = candidate.slice(startIdx, i + 1);
        try {
          return JSON.parse(slice) as unknown;
        } catch (err) {
          throw new Error(
            `Failed to parse JSON object from provider response: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
    }
  }

  throw new Error('Provider response contained an unterminated JSON object.');
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) {
    throw new Error('Invalid base64 image data URL.');
  }
  return { mimeType: match[1], data: match[2] };
}

async function readErrorSnippet(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    return text.length > 280 ? `${text.slice(0, 280)}...` : text;
  } catch {
    return res.statusText || 'Unknown error';
  }
}

export interface CallProviderJsonArgs {
  provider: RemoteAgentProviderId;
  model: string;
  apiKey: string;
  systemPrompt: string;
  userText: string;
  images?: Array<{ dataUrl: string; label?: string }>;
}

/**
 * Calls a remote LLM/vision provider with structured JSON output enabled
 * and parses the returned JSON payload.
 */
export async function callProviderJson(args: CallProviderJsonArgs): Promise<unknown> {
  const { provider, model, apiKey, systemPrompt, userText, images = [] } = args;

  if (provider === 'openai' || provider === 'openrouter') {
    const endpoint =
      provider === 'openai'
        ? 'https://api.openai.com/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';

    const userContent:
      | string
      | Array<
          | { type: 'text'; text: string }
          | { type: 'image_url'; image_url: { url: string; detail: 'low' } }
        > =
      images.length === 0
        ? userText
        : [
            { type: 'text', text: userText },
            ...images.flatMap((img) => {
              const parts: Array<
                | { type: 'text'; text: string }
                | { type: 'image_url'; image_url: { url: string; detail: 'low' } }
              > = [];
              if (img.label) parts.push({ type: 'text', text: img.label });
              parts.push({
                type: 'image_url',
                image_url: { url: img.dataUrl, detail: 'low' },
              });
              return parts;
            }),
          ];

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    };
    if (provider === 'openrouter') {
      headers['X-Title'] = 'Orson Director';
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
    });

    if (!res.ok) {
      const snippet = await readErrorSnippet(res);
      throw new Error(`${provider} API error (${res.status}): ${snippet}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>;
        };
      }>;
    };

    const rawContent = data.choices?.[0]?.message?.content;
    const text =
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((p) => p.text ?? '').join('\n')
          : '';

    if (!text.trim()) {
      throw new Error(`${provider} returned no message content.`);
    }

    return extractJsonObject(text);
  }

  if (provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const parts: Array<
      { text: string } | { inline_data: { mime_type: string; data: string } }
    > = [{ text: userText }];

    for (const img of images) {
      if (img.label) parts.push({ text: img.label });
      const { mimeType, data } = parseDataUrl(img.dataUrl);
      parts.push({ inline_data: { mime_type: mimeType, data } });
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!res.ok) {
      const snippet = await readErrorSnippet(res);
      throw new Error(`gemini API error (${res.status}): ${snippet}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const text =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .filter(Boolean)
        .join('\n') ?? '';

    if (!text.trim()) {
      throw new Error('gemini returned no candidate text.');
    }

    return extractJsonObject(text);
  }

  // Anthropic
  const contentBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  > = [{ type: 'text', text: userText }];

  for (const img of images) {
    if (img.label) contentBlocks.push({ type: 'text', text: img.label });
    const { mimeType, data } = parseDataUrl(img.dataUrl);
    contentBlocks.push({
      type: 'image',
      source: { type: 'base64', media_type: mimeType, data },
    });
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      temperature: 0.2,
      system: systemPrompt,
      messages: [{ role: 'user', content: contentBlocks }],
    }),
  });

  if (!res.ok) {
    const snippet = await readErrorSnippet(res);
    throw new Error(`anthropic API error (${res.status}): ${snippet}`);
  }

  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };

  const text =
    data.content
      ?.filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('\n') ?? '';

  if (!text.trim()) {
    throw new Error('anthropic returned no text blocks.');
  }

  return extractJsonObject(text);
}
