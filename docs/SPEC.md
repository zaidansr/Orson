# Orson — Technical Specification (IR v1)

> **Storyboard -> Lock -> Critique -> Export.**
> Visual storyboard and scene-spec studio that sits in front of frontier 3D video agents (**GPT-6.3 Astra**, **GPT-Ada**, **Codex**) and headless **Blender EEVEE**.

## 1. Hackathon Positioning (ForgeHacks December 2026)

- **Track:** `Open Innovation`
- **Bonus Prizes:**
  - **Vixentio Prize ($100):** Visible 4-step two-agent handoff (**Visual Critic Agent** -> structured fix brief -> **Director Agent** -> Lock-Guarded `ScenePatch`).
  - **Best Prelint Catch ($100 + credits):** Optional PR hookup on GitHub.
- **Why Orson beats pure prompting:** Instead of burning thousands of tokens regenerating 500-line Blender scripts on every tweak, AI agents read/patch a compact JSON IR (~500 tokens/shot -> ~150-token diff). Local TypeScript compilers deterministically emit Blender `.py` (EEVEE), Codex/Astra `AGENT_SPEC.md`, and `.webm` animatic video for **0 AI tokens**.

## 2. Core Contracts (`src/lib/scene/schema.ts`)

- **`SceneGraphSchema` (`schemaVersion: "1.0"`):**
  - `meta`: `{ title, fps, duration, aspect, shotGoal?, styleSpec?, audioCue?, transition? }`
  - `locks`: `{ camera, environment, lights: { all, ids }, objects: { all, ids }, overlays: { all, ids } }`
  - `environment`, `beats[]`, `camera` (`fov`, `pathMode: "spline" | "linear"`, `keyframes[]`), `lights[]`, `objects[]` (with `assetSpec?`, `motionNotes?`, degrees `rot`), `overlays[]`.
- **`StoryboardProjectSchema`:** Ordered `shots[]` (`{ id, name, scene }`) + `title`, `tagline`, `styleBrief`.
- **Two-Agent Loop (`/api/agents/director`, `/api/agents/critic`):**
  - Providers: `demo` (default keyless deterministic analysis & keyword-aware patches), `openai`, `gemini`, `anthropic`, `openrouter`.
  - Session-only UI API key passed via `x-provider-api-key` header (never persisted server-side).
  - Visual Critic inspects compact `512x288` JPEG beat stills from `captureBridge.ts`.
  - Director outputs semantic `ScenePatch` with per-op approve/reject checkboxes + deterministic Lock Guard enforcement.

## 3. Zero-Token Deterministic Exporters (`src/lib/export/`)

- **`webmRecorder.ts`:** Offscreen 2D canvas compositor baking WebGL frames + 2D motion titles/lower-thirds into `.webm` (single shot or full sequence).
- **`blenderExporter.ts`:** Headless **Blender 4.x EEVEE** script converting Three.js Y-up `(x, y, z)` to Blender Z-up `(x, -z, y)`, creating `CameraTarget` empties + `TRACK_TO` constraints, timeline camera markers across shots, PBR materials, and `# ORSON ASSET SPEC` comments.
- **`specExporter.ts`:** Generates `AGENT_SPEC.md` and `storyboard.json` for **Codex / GPT-6.3 Astra / GPT-Ada** including exact coordinates, 35mm-equivalent lenses, beat sheet, `[DO NOT MODIFY]` lock constraints, and per-object asset specs.
