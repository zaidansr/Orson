# Orson Create · Product specification v1.0

**Final proposal for approval · 26 December 2026 · Local desktop web app**

**Master prompt + optional references → editable scene timeline → render and revise individual scenes → export one video.**

A creator can start from an empty project, describe any product and finish a commercial without opening Blender, editing code, preparing a model or asking a developer to add support for that product. This is the release contract. It supersedes the product-family limits and mandatory approval steps in the earlier draft. It describes the proposed build, not current capabilities.

## 1. The product decision

Orson has two standout capabilities. It turns one creative brief into a timeline the user can direct, and it lets the user regenerate a scene or component while preserving the rest of the film.

- **Any product category.** No category picker, whitelist, mandatory template, or substitution with a prepared asset. A user can describe a real product or invent one. A new silhouette must be possible from the brief itself. Existing watch and bottle projects are optional examples.
- **Consistent identity.** Build the product once per design and reuse it across scenes. A commercial can include accessories, packaging, multiple variants or several named products. Reuse the right identity whenever it reappears.
- **Honest fidelity.** A reference guides appearance. It cannot establish invisible details, exact dimensions or physically accurate mechanisms. Make the best supported reconstruction, flag uncertain details in context and let the creator correct them. Never call an approximation an exact replica.
- **No forced checkpoints.** No separate product approval, individual sign-offs or mandatory full draft. A user can render scene 3 first, change it, then export. Export finishes any remaining work explicitly.
- **Video first.** The user directs intent, not software settings. No visible 3D viewport, geometry controls, agent logs, raw scene data or permanent side inspector.

## 2. The four user actions

### 01 · Describe the film

The opening screen has a large master prompt, an attachment button, optional duration and aspect ratio, and **Create timeline**. Recent projects are available below. The master prompt can specify the product, story, brand copy, shot order, timing, lighting, mood, movement and ending. Plain language is sufficient.

- Images and videos are optional. Support multiple files together, drag and drop, previews, removal, replacement and video in/out points. Start with JPEG, PNG, WebP, MP4, MOV and WebM. Check actual decodability and explain a failed import per file without losing the brief.
- Infer the role of each reference. A creator can correct it to **Product**, **Style** or **Motion**. Product governs shape, materials and branding. Style guides palette, set and lighting. Motion guides camera movement, product action, cuts and pacing. Allow more than one role.
- References apply to the whole project unless assigned to specific scenes. Scene references can be added later. Store originals locally with the project. Analyze image details and sample video across time, including cuts, movement and selected ranges. Preserve timestamps. A single poster frame is insufficient.
- Use visual references as guidance. Do not silently insert footage, copy reference audio or use a style reference as the featured product. Tell the user which images, sampled frames and text will reach the configured model before the first transfer. Removing a reference does not delete its original file.
- Honor explicit instructions over inferred style. Preserve quoted text exactly. If sources disagree on product identity, ask one focused question. Otherwise plan immediately. Show any material assumptions in the relevant scene, not a questionnaire.
- If unspecified, propose a 15-second landscape film. Respect duration and format in the prompt unless explicit controls override them. Support landscape 16:9, portrait 9:16 and square 1:1. No fixed three-shot structure or arbitrary five-scene cap. Estimate resource requirements for large projects.

### 02 · Get an editable timeline

**Create timeline** analyzes the brief and references, identifies distinct scenes and places them in order. It does not start rendering the entire commercial. A scene is the smallest independently renderable clip, typically one continuous shot.

- Respect explicit scene counts, timecodes and order. Otherwise infer cuts from story beats, product actions and reference pacing. Continuous action can stay in one scene. Split only when the direction benefits from a cut.
- Show the timeline as soon as the plan is ready. Each proportional clip has a thumbnail, short name, duration and small state indicator. Show total runtime and a playhead. Selecting a clip opens its full editable prompt beside the player or in a compact drawer. Show the origin of reference guidance on demand.
- Generate inexpensive composition stills in the background, selected scene first. Use a labeled placeholder until a real still exists. Stills are never passed off as rendered footage.
- Each scene prompt is a complete, readable direction covering subject, action, setting, lighting, framing, camera movement and intended ending where relevant. The user edits one text field. No form per parameter.
- Add, remove, duplicate, drag to reorder, split at the playhead and change duration. A split preserves the source motion and timing at the cut. Changing duration retimes that scene and shifts later start times. Do not silently rewrite neighboring scenes. Show any mismatch with a requested total and offer an explicit fit-to-duration action.
- Master prompt changes save as a draft. **Update timeline** proposes a change list showing added, changed, removed and preserved scenes. Let the user keep manual edits, protect a scene or cancel. Never rebuild the whole project on a keystroke.
- Shared design corrections are available from the product still or name. Show affected scenes before changing the shared design. A scene-specific variant can differ without mutating the shared original.

### 03 · Render and revise any scene

The selected scene has a single primary action, **Render scene**. Render only its dependencies and that clip, even when earlier scenes are unfinished. **Render remaining** is an optional secondary action. The user can continue editing elsewhere while jobs run.

| User action | What changes | What stays intact |
| --- | --- | --- |
| Change scene 2 to a slower orbit | Scene 2 camera and motion | Product, other scenes and their renders |
| Change scene 2 to six seconds | Scene 2 timing and subsequent start offsets | Other clips and their local timing |
| Reorder clips | Sequence order and cut positions | Existing scene outputs |
| Attach a lighting reference to one clip | Lighting guidance for that clip | Global product and other scenes |
| Change a material in this scene | Local part override | Shared design and all other appearances |
| Change a shared part across the film | Only scenes using that part, after scope review | Unrelated products, shots and overrides |
| Change output aspect | Framing previews and affected renders | Brief, objects, versions and scene direction |

**Editing loop.** Changes autosave without consuming AI calls. The previous good take stays playable and is marked out of date. Render creates a candidate. Compare at a synchronized playhead, drag the before/after divider, then **Keep** or **Discard**. A first successful render becomes the active take automatically. If durations differ, compare at matching elapsed time through the shorter take and inspect the longer tail separately. No silent replacement of a good take.

**Click-to-edit.** A click pauses the player, resolves the scene and frame, highlights the visible part and opens a prompt. Editable part names come from the generated product. Select a small, reflective or transparent part through a compact picker when a pixel is ambiguous. Background clicks clear selection. Material edits support color, finish, metalness and roughness. Shape changes go through the scene or shared product prompt with the affected scope shown.

**Scope.** Default to this scene. Offer **All appearances** for a shared part. Show affected scenes and conflicts with any protected scene or local override before rendering. Keep those exceptions unless the user explicitly includes them. Lighting and reflections may change naturally even when every unrelated source instruction stays identical.

**Playback.** Play a single clip or the sequence, seek, pause, step a frame and jump between scenes. Space toggles playback outside inputs. On unfinished clips show timed, clearly marked stills in storyboard playback. Full video playback uses the chosen takes. Unrendered gaps can never appear in a final file.

**Quality.** Inspect inexpensive beginning, middle and end frames plus important action beats. Check product continuity, prompt alignment, requested brand text, unintended cropping, collisions and discontinuities. Respect deliberate macro crops. Try one bounded correction on a draft. Flag unresolved problems without rewriting a kept take. Provide a way to correct the prompt and retry.

### 04 · Export

**Export** opens a compact summary of duration, aspect ratio, resolution, pending work and output destination. Default to silent H.264 MP4 at 24 fps, 720p. Offer 1080p by rendering at native output resolution. Use 1280×720 or 1920×1080 for landscape, swap dimensions for portrait and use 720×720 or 1080×1080 for square. Use straight cuts. Audio production is out of scope for v1.

- If all clips are current, reuse matching renders and assemble immediately. If work remains, show exactly which scenes need rendering, then offer **Render missing & export**.
- For a changed prompt with an existing take, let the user export the kept take or explicitly render the new direction. Resolve unaccepted candidates before assembly. Never export a discarded candidate or a still placeholder.
- Freeze a versioned export plan. Later edits cannot change an in-progress export. Normalize frame rate, dimensions and color handling. Derive cut times from integer frame counts. Validate the final file by decoding, checking total frames and testing cut boundaries.
- Offer download and reveal the saved file location. Preserve previous exports. On failure, keep good clips and resume only unfinished work.

## 3. Design standard

Two surfaces are sufficient. **Create** contains the brief and reference tray. **Studio** contains a large player, compact transport, scene timeline and contextual prompt. Export is a small dialog. The master prompt remains accessible from Studio. History, project switching and secondary actions live behind discreet controls.

The timeline is always reachable. The selected scene, pending work and effect of the primary action must be obvious. Use real thumbnails, readable timecodes, short verbs and a single accent. Never cover the product with persistent controls. Collapse optional details on small screens. All controls need keyboard access, accessible labels and states distinguishable without color. No marketing dashboard or sample film as the only entry point.

## 4. Implementation contract

| Layer | Responsibility |
| --- | --- |
| Project | Stable project ID, brief revisions, reference files and roles, output settings, scene order, jobs, versions and exports. Persist on local disk. |
| Product | Stable identity, design revision, proportions, geometry, material slots, exact lettering, named components and reference provenance. Component IDs survive revisions where the component still exists. |
| Scene | Stable ID independent of timeline order, local prompt, duration in frames, linked products and references, motion, camera, lighting, set, overrides, protection and active take. |
| Take | Immutable input snapshot, rendered clip, aligned part map, timing, quality notes and parent version. A take belongs to one scene revision. |
| Job | Queued, running, completed, failed or canceled. Record real frame progress and dependencies. A stale result may be recovered as a version but cannot replace newer work. |

### Open-ended generation

1. Use the signed-in local Codex workflow to analyze the brief and relevant visual references. Produce a compact project plan with stable product and scene IDs. Stage a new project independently of every sample.
2. Build geometry from a general set of modeling operations, including profile turning, sweeps, lofts, curves, subdivision, bevels, cutouts, instancing, text and materials. Support custom mesh data and assemblies. A catalog of fixed objects or a handful of primitives cannot satisfy this requirement.
3. For shapes beyond those operations, allow new project-specific modeling modules only in an isolated worker with restricted files, no credentials or network, and time, memory and output limits. Import validated geometry and materials back into the trusted renderer. Never execute arbitrary generated Python in the web server. If isolation is unavailable, use validated geometry data and report fidelity limitations.
4. Assemble the shared product with independent scene modules. Render through local headless Blender. Derive per-frame part IDs from actual visible geometry and the same camera, crop and frame timing as the video. Handle occlusion. Refresh masks for geometry, camera, visibility or timing changes. Reuse them for opaque finish edits when coverage is unchanged.
5. Cache by resolved dependencies, including versioned product data, relevant references, scene direction, seed, render settings and renderer version. Reuse unchanged footage. Regenerate parts of the source selectively, then render the full affected clip so reflections remain credible. No AI call for playback, reordering, restoring or joining current clips.

### Reliability and setup

- Provide one documented local launch and verify Codex sign-in, Blender, media decoding and encoding, storage and GPU availability. Explain missing dependencies in the app while keeping planning, saved work and playable footage accessible where possible.
- Allow one GPU render at a time by default. Queue requests, show real progress, allow cancel and retry, and recover completed clips after interruption. A browser refresh or server restart must not lose a project. Recover autosaved drafts independently of accepted takes.
- Keep durable project data separate from disposable cache. Deleting a project requires confirmation and never removes original reference files. Validate paths and upload types, limit resource use and restrict local model and render endpoints to authorized local requests.
- Sample only relevant video intervals and cache analysis. Reuse asset descriptions. Send only changed scene instructions, relevant frames and required dependencies to the model. Show when AI or rendering is active without exposing a technical console.
- A missing part map disables click selection for that take while playback and prompt editing remain available. A failed scene must not block work on another scene. Explain the failed step and provide a direct recovery action.

## 5. Release test

**No code changes, prebuilt project, manual Blender work or prepared product film may be needed for these tests.**

> Make a 15-second commercial for ARC over-ear headphones. Use my photos for the headphones and the attached video for camera pacing. Start tight on the textured ear cushion, show the hinge folding, then reveal the entire graphite headset against warm stone. End on the exact word ARC.

| Time | Scene | Editable prompt generated from the brief |
| --- | --- | --- |
| 00–04 s | Texture | Glide along the stitched cushion. A soft side light reveals the texture. Keep the frame tight. |
| 04–09 s | Mechanism | Follow the hinge as the earcup folds inward. Hold briefly on the joint. |
| 09–15 s | Reveal | Pull back to the complete headset on warm stone. Settle on the ARC wordmark. |

**Acceptance checklist**

- [ ] Start blank, attach multiple product photos and a motion video, and receive a coherent timeline. Verify the photos guide the product and the video influences pacing beyond its first frame.
- [ ] Render the middle clip first. Verify the hinge moves, the other two clips have no animation renders and the timeline stays editable.
- [ ] Change its prompt to an overhead view. Re-render, compare, discard, repeat and keep. Confirm the neighboring scenes' source and cached outputs remain unchanged.
- [ ] Render the sequence. Check that the same product appears across cuts. Click the cushion in two different frames, revise its finish in one scene, then apply across appearances. Confirm protected scenes and unrelated components stay intact.
- [ ] Change the master prompt, preserve a manual edit, reorder and restore a scene. Cancel a render, restart the app and resume without losing accepted work.
- [ ] Export the original 15-second order as a 360-frame MP4. Verify cuts at frames 96 and 216, counting from zero. Replay the export outside Orson. Verify a repeat export reuses existing clips.
- [ ] Repeat from text alone with a previously unprepared product such as a desk lamp in portrait. Try another category with organic geometry, such as a backpack. Record visual failures honestly. No hidden product-specific branch, watch mask or sample substitution is allowed.

## 6. Delivery order

1. **Blank project to playable new clip.** Master prompt, image and video analysis, shared custom product, editable timeline and independent render. Prove it with the headphone brief.
2. **A complete film.** Multi-scene continuity, prompt revision, persistence, retry and validated MP4 assembly. The user can finish a commercial at this point.
3. **Selective revision and release checks.** Dynamic masks, scoped part edits, synchronized comparison, history, recovery and the full cross-category test. Ship only when the workflow works outside the examples.

This release excludes a general NLE, visible 3D modeling, editing unrelated uploaded footage, audio mixing, cloud rendering and collaboration. It does not exclude product categories.
