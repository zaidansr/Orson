# Launching Orson

Run commands from the Orson checkout containing `package.json`, `src/app/page.tsx` and `scripts/setup-blender.ps1`. The package name is `orson`. The main app is at `/`. The routes `/emerald` and `/studio` open older demos.

## When asked to launch

1. Check for a running Next.js server for this checkout. Reuse it if the home page and setup endpoint respond. Running two servers against the same project can duplicate render jobs.
2. Check `node --version` and `npm --version`. On a fresh checkout or after a lockfile change, run `npm ci`. Keep dependency install scripts enabled for FFmpeg. Skip installation if the dependencies are already current.
3. Run `codex login status`. If sign-in is missing, tell the user how to run `codex login`. The interface and saved footage remain available without sign-in.
4. For rendering on Windows x64, check `BLENDER_BIN` and `production/cache/blender-4.3.2-windows-x64/blender.exe`. If neither points to Blender, run `.\scripts\setup-blender.ps1` in PowerShell. The installer verifies the portable archive. Existing installations can use absolute paths in `.env.local` for `BLENDER_BIN` and `CODEX_BIN`. Restart after changing them.
5. Run `npm run dev` in a persistent terminal. Keep the localhost binding. If another app owns port 3000, use `npm run dev -- -p 3217` or another free port. Leave unrelated servers running.
6. Verify the printed Local URL and give the user that URL. Leave the server running when the user asked to launch it.

## Verify readiness

Use the actual port from the terminal.

```powershell
$base = 'http://localhost:3000'
(Invoke-WebRequest -UseBasicParsing -Uri "$base/").StatusCode
Invoke-RestMethod -Uri "$base/api/create?setup=1"
```

Expect HTTP 200 and **Describe your film** on the home page. For full generation, check that `cli`, `codex`, `blender` and `ffmpeg` are true. Report missing prerequisites separately from launch success. `device` identifies the render backend, including CPU fallback. `freeMB` reports writable disk space. These checks do not submit a brief or start a render.

## Working safely

- Keep `.orson/` intact. It holds projects, jobs, references and exports. Reopening a project can resume queued jobs.
- Keep credentials, `.env.local`, generated media and `production/cache/` out of commits. Reference images and sampled video frames can be sent to Codex during generation.
- For code changes, run `npm run typecheck`, `npm test` and `npm run test:verify`. Stop the dev server before `npm run build` because both use `.next`. For production, run `npm start` after a successful build.
