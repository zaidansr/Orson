import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ReasoningEffort } from '../scene/schema';
import { extractJsonObject } from './providers';

export interface CodexStatus {
  available: boolean;
  loggedIn: boolean;
  binaryPath: string | null;
  version: string | null;
  authMessage: string | null;
  error?: string;
}

export interface BuildCodexExecArgsOptions {
  model: string;
  effort: ReasoningEffort;
  outputFile: string;
  cwd: string;
  imagePaths?: string[];
}

export interface CallCodexCliJsonArgs {
  model: string;
  effort?: ReasoningEffort;
  systemPrompt: string;
  userText: string;
  images?: Array<{ dataUrl: string; label?: string }>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export class CodexUnavailableError extends Error {
  public readonly statusCode: 401 | 503;

  constructor(message: string, statusCode: 401 | 503 = 503) {
    super(message);
    this.name = 'CodexUnavailableError';
    this.statusCode = statusCode;
  }
}

function isFileOnDisk(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolves the local OpenAI Codex CLI binary path without invoking a shell.
 */
export function resolveCodexBinary(): string | null {
  const fromEnv = process.env.CODEX_BIN?.trim();
  if (fromEnv) {
    const absEnv = path.resolve(fromEnv);
    if (isFileOnDisk(absEnv)) {
      return absEnv;
    }
  }

  const candidateNames =
    process.platform === 'win32' ? ['codex.exe', 'codex.cmd', 'codex'] : ['codex', 'codex.exe', 'codex.cmd'];

  const rawPath = process.env.PATH ?? process.env.Path ?? '';
  const pathDirs = rawPath
    .split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  for (const dir of pathDirs) {
    for (const name of candidateNames) {
      const candidate = path.resolve(dir, name);
      if (isFileOnDisk(candidate)) {
        return candidate;
      }
    }
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA?.trim();
    if (localAppData) {
      const winDefault = path.resolve(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
      if (isFileOnDisk(winDefault)) {
        return winDefault;
      }
    }
  }

  return null;
}

/**
 * Builds locked-down, ephemeral, token-sipping `codex exec` CLI arguments.
 */
export function buildCodexExecArgs(opts: BuildCodexExecArgsOptions): string[] {
  const args: string[] = [
    'exec',
    '--ephemeral',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--web-search',
    'disabled',
    '--no-read-memories',
    '--no-subagents',
    '--color',
    'never',
    '--effort',
    opts.effort,
    '--model',
    opts.model,
    '-C',
    opts.cwd,
    '-o',
    opts.outputFile,
  ];

  if (opts.imagePaths) {
    for (const imgPath of opts.imagePaths) {
      args.push('-i', imgPath);
    }
  }

  args.push('-');
  return args;
}

interface SpawnOutput {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

async function runCodexCommand(
  binaryPath: string,
  args: string[],
  timeoutMs: number,
  options?: { cwd?: string; stdinText?: string; signal?: AbortSignal },
): Promise<SpawnOutput> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    options?.signal?.throwIfAborted();
    const child = spawn(binaryPath, args, {
      cwd: options?.cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const finish = (result: SpawnOutput): void => {
      if (settled) return;
      settled = true;
      options?.signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
      resolve(result);
    };

    const cancel = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore kill failures on already-exited processes.
      }
      const forceTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore kill failures.
        }
      }, 1000);
      forceTimer.unref();
    };
    options?.signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      cancel();
    }, timeoutMs);
    timer.unref();

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-2_000_000);
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8_000);
    });

    child.stdin?.on('error', () => {
      // Prevent unhandled stream error if process terminates early.
    });

    child.on('error', (err) => {
      finish({
        exitCode: null,
        stdout,
        stderr,
        error: err.message,
      });
    });

    child.on('close', (code) => {
      finish({
        exitCode: code,
        stdout,
        stderr,
        error: timedOut ? `Codex CLI timed out after ${timeoutMs}ms.` : undefined,
      });
    });

    if (options?.stdinText !== undefined) {
      child.stdin?.end(options.stdinText, 'utf8');
    } else {
      child.stdin?.end();
    }
  });
}

/**
 * Checks whether the local Codex CLI binary is available and authenticated via ChatGPT Plus/Pro.
 */
export async function checkCodexStatus(): Promise<CodexStatus> {
  const binaryPath = resolveCodexBinary();
  if (!binaryPath) {
    return {
      available: false,
      loggedIn: false,
      binaryPath: null,
      version: null,
      authMessage: null,
      error: 'Codex CLI binary not found. Install OpenAI Codex CLI or set CODEX_BIN.',
    };
  }

  const [versionRes, authRes] = await Promise.all([
    runCodexCommand(binaryPath, ['--version'], 8_000),
    runCodexCommand(binaryPath, ['login', 'status'], 8_000),
  ]);

  const combinedVersion = [versionRes.stdout, versionRes.stderr].filter(Boolean).join('\n').trim();
  const version =
    versionRes.exitCode === 0 && combinedVersion ? combinedVersion.split(/\r?\n/)[0]?.trim() || null : null;

  // `codex login status` writes "Logged in using ChatGPT" to stderr.
  const combinedAuth = [authRes.stdout, authRes.stderr].filter(Boolean).join('\n').trim();
  const loggedIn =
    authRes.exitCode === 0 && /logged in/i.test(combinedAuth) && !/not logged in/i.test(combinedAuth);
  const authMessage = combinedAuth || null;

  const error =
    versionRes.error ??
    authRes.error ??
    (!loggedIn ? (authMessage ?? 'Codex CLI is not logged in. Run "codex login".') : undefined);

  return {
    available: true,
    loggedIn,
    binaryPath,
    version,
    authMessage,
    ...(error ? { error } : {}),
  };
}

function decodeBase64Image(dataUrl: string): { ext: string; buffer: Buffer } {
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!match) {
    throw new Error('Invalid base64 image data URL for Codex attachment.');
  }
  const rawSubtype = match[1].toLowerCase();
  let ext = 'png';
  if (rawSubtype === 'jpeg' || rawSubtype === 'jpg') {
    ext = 'jpg';
  } else if (rawSubtype === 'webp') {
    ext = 'webp';
  } else if (rawSubtype === 'gif') {
    ext = 'gif';
  } else if (rawSubtype === 'png') {
    ext = 'png';
  }

  return {
    ext,
    buffer: Buffer.from(match[2], 'base64'),
  };
}

/**
 * Executes a single isolated, read-only `codex exec` turn and parses its structured JSON output.
 */
export async function callCodexCliJson(args: CallCodexCliJsonArgs): Promise<unknown> {
  args.signal?.throwIfAborted();
  const status = await checkCodexStatus();
  if (!status.available || !status.binaryPath) {
    throw new CodexUnavailableError(
      status.error ?? 'Codex CLI binary is not available on this machine.',
      503,
    );
  }
  if (!status.loggedIn) {
    throw new CodexUnavailableError(
      status.authMessage ?? 'Codex CLI is not logged in. Run "codex login" first.',
      401,
    );
  }

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'orson-codex-'));
  try {
    const emptyCwd = path.join(tempRoot, 'cwd');
    await mkdir(emptyCwd, { recursive: true });
    const outputFile = path.join(tempRoot, 'output.txt');

    const imagePaths: string[] = [];
    const imageLabels: string[] = [];
    const images = args.images ?? [];
    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      const { ext, buffer } = decodeBase64Image(img.dataUrl);
      const imgPath = path.join(tempRoot, `frame-${i + 1}.${ext}`);
      await writeFile(imgPath, buffer);
      imagePaths.push(imgPath);
      if (img.label) {
        imageLabels.push(`Image ${i + 1}: ${img.label}`);
      }
    }

    const execArgs = buildCodexExecArgs({
      model: args.model,
      effort: args.effort ?? 'low',
      outputFile,
      cwd: emptyCwd,
      imagePaths: imagePaths.length > 0 ? imagePaths : undefined,
    });

    const attachmentNote = imageLabels.length > 0 ? `\n\nATTACHED FRAMES:\n${imageLabels.join('\n')}` : '';

    const promptText = [
      'SYSTEM INSTRUCTIONS:',
      args.systemPrompt,
      '',
      'IMPORTANT: Return ONLY one valid JSON object matching the schema. Do not run tools or shell commands.',
      '',
      'USER REQUEST:',
      `${args.userText}${attachmentNote}`,
    ].join('\n');

    const timeoutMs = args.timeoutMs ?? 90_000;
    const result = await runCodexCommand(status.binaryPath, execArgs, timeoutMs, {
      cwd: emptyCwd,
      stdinText: promptText,
      signal: args.signal,
    });

    args.signal?.throwIfAborted();
    if (result.error) {
      throw new Error(result.error);
    }

    const fileOutput = await readFile(outputFile, 'utf8').catch(() => '');
    const rawOutput = fileOutput.trim() ? fileOutput : result.stdout;

    if (result.exitCode !== 0 && !rawOutput.trim()) {
      const errDetail = result.stderr.trim() || `exit code ${String(result.exitCode)}`;
      if (/not logged in|unauthorized|login/i.test(errDetail)) {
        throw new CodexUnavailableError(`Codex CLI authentication error: ${errDetail}`, 401);
      }
      throw new Error(`Codex CLI failed (${String(result.exitCode)}): ${errDetail}`);
    }

    if (!rawOutput.trim()) {
      throw new Error('Codex CLI returned an empty response.');
    }

    return extractJsonObject(rawOutput);
  } finally {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}
