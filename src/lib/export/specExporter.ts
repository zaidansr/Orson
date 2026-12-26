import type { StoryboardProject, StoryboardShot, Vec3 } from '@/lib/scene/schema';
import {
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
} from '@/lib/scene/schema';
import { fovToFocalLengthMm } from './blenderExporter';

function fmtVec3(v: Vec3): string {
  return `[${v.map((n) => Number(n.toFixed(2))).join(', ')}]`;
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/**
 * Serializes the full multi-shot storyboard project into pretty-printed JSON.
 */
export function generateStoryboardJson(project: StoryboardProject): string {
  return JSON.stringify(project, null, 2);
}

function buildLockBullets(shot: StoryboardShot): string[] {
  const { locks, lights, objects, overlays } = shot.scene;
  const bullets: string[] = [];

  bullets.push(
    `- **Camera**: ${isCameraLocked(locks) ? '`[DO NOT MODIFY]` Locked' : 'Editable'}`,
  );
  bullets.push(
    `- **Environment**: ${isEnvironmentLocked(locks) ? '`[DO NOT MODIFY]` Locked' : 'Editable'}`,
  );

  const lockedLights = lights.filter((l) => isLightLocked(locks, l.id));
  if (locks.lights.all) {
    bullets.push(`- **Lights**: \`[DO NOT MODIFY]\` All lights locked`);
  } else if (lockedLights.length > 0) {
    bullets.push(
      `- **Lights**: \`[DO NOT MODIFY]\` ${lockedLights.map((l) => `${l.name} (\`${l.id}\`)`).join(', ')}`,
    );
  } else {
    bullets.push(`- **Lights**: Editable`);
  }

  const lockedObjects = objects.filter((o) => isObjectLocked(locks, o.id));
  if (locks.objects.all) {
    bullets.push(`- **Objects**: \`[DO NOT MODIFY]\` All objects locked`);
  } else if (lockedObjects.length > 0) {
    bullets.push(
      `- **Objects**: \`[DO NOT MODIFY]\` ${lockedObjects.map((o) => `${o.name} (\`${o.id}\`)`).join(', ')}`,
    );
  } else {
    bullets.push(`- **Objects**: Editable`);
  }

  const lockedOverlays = overlays.filter((ov) => isOverlayLocked(locks, ov.id));
  if (locks.overlays.all) {
    bullets.push(`- **Overlays**: \`[DO NOT MODIFY]\` All overlays locked`);
  } else if (lockedOverlays.length > 0) {
    bullets.push(
      `- **Overlays**: \`[DO NOT MODIFY]\` ${lockedOverlays.map((ov) => `"${ov.text}" (\`${ov.id}\`)`).join(', ')}`,
    );
  } else {
    bullets.push(`- **Overlays**: Editable`);
  }

  return bullets;
}

/**
 * Generates a concise, deterministic build brief ready for Codex / GPT-6.3 Astra / GPT-Ada.
 */
export function generateAgentSpecMarkdown(project: StoryboardProject): string {
  const totalDuration = project.shots.reduce((acc, s) => acc + s.scene.meta.duration, 0);
  const lines: string[] = [
    `# Orson Agent Build Spec — ${project.title}`,
    ``,
  ];

  if (project.tagline) {
    lines.push(`> ${project.tagline}`, ``);
  }

  lines.push(
    `- **Shots**: ${project.shots.length}`,
    `- **Total Duration**: ${Number(totalDuration.toFixed(2))}s`,
    `- **Style Brief**: ${project.styleBrief || 'Not specified'}`,
    `- **Token-Saving Handoff**: Use headless Blender EEVEE or Orson's companion \`blender_storyboard.py\` (zero extra LLM scene-building tokens required; all geometry proxies, camera splines, lighting rigs, and frame ranges are already solved below).`,
    ``,
  );

  let frameCursor = 1;

  project.shots.forEach((shot, idx) => {
    const scene = shot.scene;
    const { meta, camera, beats, objects, lights, overlays, environment } = scene;
    const frameCount = Math.max(1, Math.round(meta.duration * meta.fps));
    const startFrame = frameCursor;
    const endFrame = startFrame + frameCount - 1;
    frameCursor = endFrame + 1;

    const sortedCam = [...camera.keyframes].sort((a, b) => a.t - b.t);
    const startCam = sortedCam[0];
    const endCam = sortedCam[sortedCam.length - 1];
    const primaryFov = startCam?.fov ?? camera.fov;
    const primaryLensMm = fovToFocalLengthMm(primaryFov);

    lines.push(
      `---`,
      ``,
      `## Shot ${idx + 1}: ${shot.name} (\`${shot.id}\`)`,
      ``,
      `- **Frame Range**: \`${startFrame}–${endFrame}\` (${frameCount} frames)`,
      `- **Duration / FPS / Aspect**: ${meta.duration}s · ${meta.fps} fps · ${meta.aspect}`,
      `- **Transition**: ${meta.transition ?? 'cut'}`,
      `- **Shot Goal**: ${meta.shotGoal || '—'}`,
      `- **Style Spec**: ${meta.styleSpec || project.styleBrief || '—'}`,
      `- **Audio / VO Cue**: ${meta.audioCue || '—'}`,
      `- **Environment**: bg \`${environment.background}\`, ambient \`${environment.ambientColor}\` (${environment.ambientIntensity}), floor ${environment.floor.enabled ? `enabled (\`${environment.floor.color}\`, r=${environment.floor.roughness})` : 'disabled'}, fog ${environment.fog.enabled ? `enabled (${environment.fog.near}–${environment.fog.far}m)` : 'disabled'}`,
      ``,
      `### Lock Constraints`,
      ``,
      ...buildLockBullets(shot),
      ``,
      `### Camera Rig`,
      ``,
      `- **Lens / FOV**: ${primaryLensMm}mm (36mm eq.) · ${primaryFov}° FOV · pathMode: \`${camera.pathMode}\`${isCameraLocked(scene.locks) ? ' · `[DO NOT MODIFY]`' : ''}`,
    );

    if (startCam) {
      lines.push(
        `- **Start (t=${startCam.t}s)**: pos ${fmtVec3(startCam.pos)} -> target ${fmtVec3(startCam.target)} (${startCam.ease})`,
      );
    }
    if (endCam && sortedCam.length > 1) {
      lines.push(
        `- **End (t=${endCam.t}s)**: pos ${fmtVec3(endCam.pos)} -> target ${fmtVec3(endCam.target)} (${endCam.ease})`,
      );
    }
    if (sortedCam.length > 2) {
      lines.push(
        `- **Keyframes (${sortedCam.length})**: ${sortedCam
          .map(
            (kf) =>
              `t=${kf.t}s ${fmtVec3(kf.pos)}->${fmtVec3(kf.target)} (${kf.fov ?? camera.fov}°)`,
          )
          .join(' | ')}`,
      );
    }
    lines.push('');

    lines.push(`### Beat Sheet`, ``);
    if (beats.length === 0) {
      lines.push(`_No beat markers defined._`, ``);
    } else {
      lines.push(`| t (s) | Label | Notes |`, `| ---: | --- | --- |`);
      for (const beat of [...beats].sort((a, b) => a.t - b.t)) {
        lines.push(
          `| ${beat.t} | ${escapeCell(beat.label)} | ${escapeCell(beat.notes ?? '—')} |`,
        );
      }
      lines.push('');
    }

    lines.push(`### Asset Spec Proxy Table`, ``);
    if (objects.length === 0) {
      lines.push(`_No scene objects defined._`, ``);
    } else {
      lines.push(
        `| ID | Name | Geometry | Color / PBR | Asset Spec | Motion Notes | Lock |`,
        `| --- | --- | --- | --- | --- | --- | --- |`,
      );
      for (const obj of objects) {
        const locked = isObjectLocked(scene.locks, obj.id);
        const pbr = `${obj.color} (m=${obj.metalness}, r=${obj.roughness}${obj.emissiveIntensity > 0 ? `, em=${obj.emissive}@${obj.emissiveIntensity}` : ''})`;
        lines.push(
          `| \`${escapeCell(obj.id)}\` | ${escapeCell(obj.name)} | \`${obj.geometry}\` | ${escapeCell(pbr)} | ${escapeCell(obj.assetSpec ?? '—')} | ${escapeCell(obj.motionNotes ?? '—')} | ${locked ? '`[DO NOT MODIFY]`' : 'Editable'} |`,
        );
      }
      lines.push('');
    }

    lines.push(`### Lighting Rig`, ``);
    if (lights.length === 0) {
      lines.push(`_No lights defined._`, ``);
    } else {
      for (const light of lights) {
        const locked = isLightLocked(scene.locks, light.id);
        lines.push(
          `- **${light.name}** (\`${light.id}\`, \`${light.type}\`) @ ${fmtVec3(light.pos)}${light.target ? ` -> ${fmtVec3(light.target)}` : ''}, color \`${light.color}\`, intensity ${light.intensity}${locked ? ' — `[DO NOT MODIFY]`' : ''}`,
        );
      }
      lines.push('');
    }

    lines.push(`### Motion Overlays`, ``);
    if (overlays.length === 0) {
      lines.push(`_No motion overlays defined._`, ``);
    } else {
      for (const ov of overlays) {
        const locked = isOverlayLocked(scene.locks, ov.id);
        lines.push(
          `- **${ov.variant}** (\`${ov.id}\`, ${ov.start}s–${ov.end}s, ${ov.position}, ${ov.transition}): "${ov.text}"${ov.subtitle ? ` — _${ov.subtitle}_` : ''}${locked ? ' — `[DO NOT MODIFY]`' : ''}`,
        );
      }
      lines.push('');
    }
  });

  lines.push(
    `---`,
    ``,
    `## Implementation Instructions for Codex / Astra / Ada`,
    ``,
    `1. **Respect every \`[DO NOT MODIFY]\` lock** listed above; never alter locked camera rigs, coordinates, lighting intensities, or hero proxy transforms.`,
    `2. **Use \`blender_storyboard.py\` as the deterministic base**: run \`blender --background --python orson_storyboard.py --render-anim\` for instant animatics, or upgrade proxy meshes in-place by matching each \`ID\` and \`ORSON ASSET SPEC\`.`,
    `3. **Preserve exact timing**: keep all beat markers, keyframe timestamps, frame ranges, and 2D motion overlay in/out windows aligned to the shot durations above.`,
    ``,
  );

  return lines.join('\n');
}
