import { execFile } from 'node:child_process';
import { access, constants, mkdir, statfs } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { checkCodexStatus } from '../agents/codexCli';
import { blender } from './render';

const run = promisify(execFile);
const options = { windowsHide: true, timeout: 20_000, maxBuffer: 512 * 1024 };
const deviceCheck = `
import bpy
p = bpy.context.preferences.addons["cycles"].preferences
chosen = "CPU"
for backend in ("OPTIX","CUDA","HIP","METAL"):
    try:
        p.compute_device_type = backend
        p.get_devices()
        if any(d.type == backend for d in p.devices):
            chosen=backend
            break
    except (TypeError,RuntimeError):
        pass
print("ORSON_DEVICE",chosen)
`;
let probe: Promise<string | undefined> | undefined;
let checked = 0;

async function hardware() {
  if (!probe || Date.now() - checked > 300_000) {
    checked = Date.now();
    probe = run(
      blender(),
      [
        '-b',
        '--factory-startup',
        '--disable-autoexec',
        '--python-exit-code',
        '1',
        '--python-expr',
        deviceCheck,
      ],
      options,
    )
      .then(({ stdout }) => /ORSON_DEVICE (\w+)/.exec(stdout)?.[1])
      .catch(() => undefined);
  }
  return probe;
}
async function media() {
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const ffmpeg = path.resolve('node_modules', 'ffmpeg-static', 'ffmpeg' + suffix);
  const ffprobe = path.resolve(
    'node_modules',
    'ffprobe-static',
    'bin',
    process.platform,
    process.arch,
    'ffprobe' + suffix,
  );
  try {
    await Promise.all([
      run(ffprobe, ['-version'], options),
      run(
        ffmpeg,
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=16x16:d=0.1',
          '-frames:v',
          '1',
          '-c:v',
          'libx264',
          '-f',
          'null',
          '-',
        ],
        options,
      ),
    ]);
    return true;
  } catch {
    return false;
  }
}
export async function freeSpace() {
  const dir = path.resolve('.orson');
  await mkdir(dir, { recursive: true });
  await access(dir, constants.W_OK);
  const disk = await statfs(dir);
  return Math.floor((disk.bavail * disk.bsize) / 1024 ** 2);
}
export async function checkSetup() {
  const [codex, device, ffmpeg, freeMB] = await Promise.all([
    checkCodexStatus(),
    hardware(),
    media(),
    freeSpace().catch(() => 0),
  ]);
  return { codex: codex.loggedIn, cli: codex.available, blender: !!device, device, ffmpeg, freeMB };
}
