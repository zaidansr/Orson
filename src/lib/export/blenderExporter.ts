import type {
  EaseType,
  GeometryType,
  LightType,
  SceneGraph,
  SceneLight,
  SceneObject,
  StoryboardProject,
  Vec3,
} from '@/lib/scene/schema';
import {
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
} from '@/lib/scene/schema';

const DEG_TO_RAD = Math.PI / 180;

function cleanZero(n: number): number {
  return Object.is(n, -0) || Math.abs(n) < 1e-12 ? 0 : n;
}

function roundNum(n: number, decimals = 5): number {
  const factor = Math.pow(10, decimals);
  return cleanZero(Math.round(n * factor) / factor);
}

function pyStr(value: string): string {
  return JSON.stringify(value);
}

function pyVec3(v: Vec3, decimals = 5): string {
  return `(${roundNum(v[0], decimals)}, ${roundNum(v[1], decimals)}, ${roundNum(v[2], decimals)})`;
}

function pyIdentifier(raw: string, fallback: string): string {
  const sanitized = raw.replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!sanitized) return fallback;
  return /^[0-9]/.test(sanitized) ? `_${sanitized}` : sanitized;
}

function hexToLinearRgb(hex: string): [number, number, number] {
  const normalized = hex.trim().replace(/^#/, '');
  let r = 0.5;
  let g = 0.5;
  let b = 0.5;

  if (/^[0-9a-fA-F]{6}$/.test(normalized)) {
    r = parseInt(normalized.slice(0, 2), 16) / 255;
    g = parseInt(normalized.slice(2, 4), 16) / 255;
    b = parseInt(normalized.slice(4, 6), 16) / 255;
  } else if (/^[0-9a-fA-F]{3}$/.test(normalized)) {
    r = parseInt(normalized[0] + normalized[0], 16) / 255;
    g = parseInt(normalized[1] + normalized[1], 16) / 255;
    b = parseInt(normalized[2] + normalized[2], 16) / 255;
  }

  const toLinear = (c: number): number =>
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  return [roundNum(toLinear(r), 4), roundNum(toLinear(g), 4), roundNum(toLinear(b), 4)];
}

function pyRgba(hex: string, alpha = 1): string {
  const [r, g, b] = hexToLinearRgb(hex);
  return `(${r}, ${g}, ${b}, ${roundNum(alpha, 4)})`;
}

function pyRgb(hex: string): string {
  const [r, g, b] = hexToLinearRgb(hex);
  return `(${r}, ${g}, ${b})`;
}

/**
 * Converts Three.js Y-up coordinates `(x, y, z)` to Blender Z-up `(x, -z, y)`.
 */
export function toBlenderPos(v: Vec3): Vec3 {
  return [cleanZero(v[0]), cleanZero(-v[2]), cleanZero(v[1])];
}

/**
 * Converts Three.js Euler degrees `(rx, ry, rz)` to Blender Z-up radians.
 */
export function toBlenderRotRad(deg: Vec3): Vec3 {
  return [
    cleanZero(deg[0] * DEG_TO_RAD),
    cleanZero(-deg[2] * DEG_TO_RAD),
    cleanZero(deg[1] * DEG_TO_RAD),
  ];
}

function toBlenderScale(s: Vec3): Vec3 {
  return [cleanZero(s[0]), cleanZero(s[2]), cleanZero(s[1])];
}

/**
 * Computes 36mm full-frame equivalent focal length (mm) from vertical FOV in degrees (16:9).
 */
export function fovToFocalLengthMm(fovDeg: number, sensorWidthMm = 36): number {
  const clampedFov = Math.max(1, Math.min(179, fovDeg));
  const fovRad = clampedFov * DEG_TO_RAD;
  const sensorHeight = (sensorWidthMm * 9) / 16;
  const focalMm = sensorHeight / 2 / Math.tan(fovRad / 2);
  return Math.round(focalMm * 10) / 10;
}

function aspectToResolution(aspect: SceneGraph['meta']['aspect']): [number, number] {
  switch (aspect) {
    case '9:16':
      return [1080, 1920];
    case '1:1':
      return [1080, 1080];
    case '16:9':
    default:
      return [1920, 1080];
  }
}

function lightTypeToBlender(type: LightType): 'SUN' | 'POINT' | 'SPOT' | 'AREA' {
  switch (type) {
    case 'directional':
      return 'SUN';
    case 'point':
      return 'POINT';
    case 'spot':
      return 'SPOT';
    case 'hemisphere':
      return 'AREA';
  }
}

function easeToBlenderInterp(ease: EaseType): 'CONSTANT' | 'LINEAR' | 'BEZIER' {
  if (ease === 'hold') return 'CONSTANT';
  if (ease === 'linear') return 'LINEAR';
  return 'BEZIER';
}

function timeToFrame(
  t: number,
  duration: number,
  startFrame: number,
  endFrame: number,
): number {
  const clamped = Math.max(0, Math.min(duration, t));
  if (duration <= 0 || endFrame <= startFrame) return startFrame;
  const frame = startFrame + Math.round((clamped / duration) * (endFrame - startFrame));
  return Math.max(startFrame, Math.min(endFrame, frame));
}

function emitPrimitiveCreation(
  lines: string[],
  geometry: GeometryType,
  varName: string,
  meshName: string,
): void {
  switch (geometry) {
    case 'box':
      lines.push(`    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))`);
      break;
    case 'sphere':
      lines.push(
        `    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, segments=32, ring_count=16, location=(0.0, 0.0, 0.0))`,
      );
      break;
    case 'cylinder':
      lines.push(
        `    bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=1.0, vertices=32, location=(0.0, 0.0, 0.0))`,
      );
      break;
    case 'cone':
      lines.push(
        `    bpy.ops.mesh.primitive_cone_add(radius1=0.5, radius2=0.0, depth=1.0, vertices=32, location=(0.0, 0.0, 0.0))`,
      );
      break;
    case 'torus':
      lines.push(
        `    bpy.ops.mesh.primitive_torus_add(major_radius=0.5, minor_radius=0.12, major_segments=48, minor_segments=20, location=(0.0, 0.0, 0.0))`,
      );
      break;
    case 'plane':
      lines.push(`    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0.0, 0.0, 0.0))`);
      break;
    case 'capsule':
      lines.push(`    # Capsule proxy cylinder (Blender primitive_capsule_add unavailable natively)`);
      lines.push(
        `    bpy.ops.mesh.primitive_cylinder_add(radius=0.35, depth=1.0, vertices=24, location=(0.0, 0.0, 0.0))`,
      );
      break;
  }
  lines.push(`    ${varName} = bpy.context.active_object`);
  lines.push(`    ${varName}.name = ${pyStr(meshName)}`);
  lines.push(`    link_exclusively(${varName}, shot_col)`);
}

function emitMaterial(lines: string[], obj: SceneObject, varName: string, matName: string) {
  lines.push(`    mat = bpy.data.materials.new(name=${pyStr(matName)})`);
  lines.push(`    mat.use_nodes = True`);
  lines.push(`    bsdf = mat.node_tree.nodes.get("Principled BSDF")`);
  lines.push(`    if bsdf is not None:`);
  lines.push(`        bsdf.inputs["Base Color"].default_value = ${pyRgba(obj.color, 1)}`);
  lines.push(`        bsdf.inputs["Metallic"].default_value = ${roundNum(obj.metalness, 4)}`);
  lines.push(`        bsdf.inputs["Roughness"].default_value = ${roundNum(obj.roughness, 4)}`);
  lines.push(`        if "Emission Color" in bsdf.inputs:`);
  lines.push(`            bsdf.inputs["Emission Color"].default_value = ${pyRgba(obj.emissive, 1)}`);
  lines.push(`        if "Emission Strength" in bsdf.inputs:`);
  lines.push(
    `            bsdf.inputs["Emission Strength"].default_value = ${roundNum(obj.emissiveIntensity, 4)}`,
  );
  lines.push(`        bsdf.inputs["Alpha"].default_value = ${roundNum(obj.opacity, 4)}`);
  if (obj.opacity < 1) {
    lines.push(`    if hasattr(mat, "blend_method"):`);
    lines.push(`        mat.blend_method = 'BLEND'`);
  }
  lines.push(`    ${varName}.data.materials.append(mat)`);
  lines.push(`    ${varName}.visible_shadow = ${obj.castShadow ? 'True' : 'False'}`);
}

function emitObjectBlock(
  lines: string[],
  obj: SceneObject,
  shotIdx: number,
  shotColVar: string,
  duration: number,
  startFrame: number,
  endFrame: number,
  totalFrames: number,
  isMultiShot: boolean,
  locked: boolean,
): void {
  const varName = `obj_${shotIdx}_${pyIdentifier(obj.id, 'mesh')}`;
  const matName = `Mat_S${shotIdx + 1}_${pyIdentifier(obj.id, 'mat')}`;
  const lockTag = locked ? ' # [LOCKED]' : '';

  lines.push(`    # Object: ${obj.name} (${obj.id})${lockTag}`);
  if (obj.assetSpec) {
    lines.push(`    # ORSON ASSET SPEC: ${obj.assetSpec.replace(/\r?\n/g, ' ')}`);
  }
  if (obj.motionNotes) {
    lines.push(`    # MOTION NOTES: ${obj.motionNotes.replace(/\r?\n/g, ' ')}`);
  }

  void shotColVar;
  if (obj.builtAsset) {
    lines.push('    from mathutils import Matrix, Euler');
    lines.push(`    ${varName} = bpy.data.objects.new(${pyStr(obj.name)}, None)`);
    lines.push(`    shot_col.objects.link(${varName})`);
    lines.push("    basis = Matrix.Rotation(1.5707963267948966, 3, 'X')");
    obj.builtAsset.parts.forEach((part, index) => {
      emitPrimitiveCreation(lines, part.shape, 'piece', `${obj.name}_${index}`);
      lines.push(`    piece.parent = ${varName}`);
      lines.push(`    piece.location = ${pyVec3(toBlenderPos(part.position))}`);
      const radians = part.rotation.map(v => v * Math.PI / 180) as Vec3;
      lines.push(`    rot = basis @ Euler(${pyVec3(radians)}, 'ZYX').to_matrix()`);
      if (part.shape === 'cylinder') lines.push('    rot = rot @ basis.inverted()');
      if (part.shape === 'torus') lines.push('    piece.data.transform(Matrix.Diagonal((0.8, 0.8, 4.166667, 1.0)))');
      lines.push('    piece.rotation_euler = rot.to_euler()');
      lines.push(`    piece.scale = ${pyVec3(part.shape === 'cylinder' ? toBlenderScale(part.scale) : part.scale)}`);
      emitMaterial(lines, { ...obj, ...part }, 'piece', matName + index);
      if (!obj.visible) lines.push('    piece.hide_render = piece.hide_viewport = True');
      else if (isMultiShot) lines.push(`    keyframe_visibility(piece, ${startFrame}, ${endFrame}, ${totalFrames})`);
    });
  } else {
    emitPrimitiveCreation(lines, obj.geometry, varName, `S${shotIdx + 1}_${obj.name}`);
    emitMaterial(lines, obj, varName, matName);
  }

  const sortedKf = [...obj.keyframes].sort((a, b) => a.t - b.t);
  for (const kf of sortedKf) {
    const frame = timeToFrame(kf.t, duration, startFrame, endFrame);
    const bPos = toBlenderPos(kf.pos);
    const bRot = toBlenderRotRad(kf.rot);
    const bScale = toBlenderScale(kf.scale);
    lines.push(`    ${varName}.location = ${pyVec3(bPos)}`);
    lines.push(`    ${varName}.rotation_euler = ${pyVec3(bRot)}`);
    lines.push(`    ${varName}.scale = ${pyVec3(bScale)}`);
    lines.push(`    ${varName}.keyframe_insert(data_path="location", frame=${frame})`);
    lines.push(`    ${varName}.keyframe_insert(data_path="rotation_euler", frame=${frame})`);
    lines.push(`    ${varName}.keyframe_insert(data_path="scale", frame=${frame})`);
    const interp = easeToBlenderInterp(kf.ease);
    if (interp !== 'BEZIER') {
      lines.push(`    set_interp_at_frame(${varName}, ${frame}, ${pyStr(interp)})`);
    }
  }

  if (!obj.visible) {
    lines.push(`    ${varName}.hide_viewport = True`);
    lines.push(`    ${varName}.hide_render = True`);
  } else if (isMultiShot) {
    lines.push(`    keyframe_visibility(${varName}, ${startFrame}, ${endFrame}, ${totalFrames})`);
  }

  lines.push('');
}

function emitLightBlock(
  lines: string[],
  light: SceneLight,
  shotIdx: number,
  startFrame: number,
  endFrame: number,
  totalFrames: number,
  isMultiShot: boolean,
  locked: boolean,
): void {
  const bType = lightTypeToBlender(light.type);
  const varName = `light_${shotIdx}_${pyIdentifier(light.id, 'light')}`;
  const lockTag = locked ? ' # [LOCKED]' : '';
  const bPos = toBlenderPos(light.pos);
  const energy =
    light.type === 'directional'
      ? roundNum(light.intensity * 3, 3)
      : roundNum(light.intensity * 100, 3);

  lines.push(`    # Light: ${light.name} (${light.type})${lockTag}`);
  lines.push(`    light_data = bpy.data.lights.new(name=${pyStr(`S${shotIdx + 1}_${light.name}_Data`)}, type=${pyStr(bType)})`);
  lines.push(`    light_data.color = ${pyRgb(light.color)}`);
  lines.push(`    light_data.energy = ${energy}`);
  lines.push(`    light_data.use_shadow = ${light.castShadow ? 'True' : 'False'}`);
  if (light.type === 'spot') {
    const angleRad = ((light.angle ?? 38) * 2) * DEG_TO_RAD;
    lines.push(`    light_data.spot_size = ${roundNum(angleRad, 4)}`);
    lines.push(`    light_data.spot_blend = ${roundNum(light.penumbra ?? 0.35, 4)}`);
  } else if (light.type === 'hemisphere') {
    lines.push(`    light_data.size = 12.0`);
  }
  lines.push(
    `    ${varName} = bpy.data.objects.new(name=${pyStr(`S${shotIdx + 1}_${light.name}`)}, object_data=light_data)`,
  );
  lines.push(`    ${varName}.location = ${pyVec3(bPos)}`);
  lines.push(`    shot_col.objects.link(${varName})`);

  if (light.target && (light.type === 'directional' || light.type === 'spot')) {
    const targetPos = toBlenderPos(light.target);
    const targetVar = `${varName}_target`;
    lines.push(
      `    ${targetVar} = bpy.data.objects.new(${pyStr(`S${shotIdx + 1}_${light.name}_Target`)}, None)`,
    );
    lines.push(`    ${targetVar}.location = ${pyVec3(targetPos)}`);
    lines.push(`    shot_col.objects.link(${targetVar})`);
    lines.push(`    l_track = ${varName}.constraints.new(type='TRACK_TO')`);
    lines.push(`    l_track.target = ${targetVar}`);
    lines.push(`    l_track.track_axis = 'TRACK_NEGATIVE_Z'`);
    lines.push(`    l_track.up_axis = 'UP_Y'`);
  }

  if (!light.visible) {
    lines.push(`    ${varName}.hide_viewport = True`);
    lines.push(`    ${varName}.hide_render = True`);
  } else if (isMultiShot) {
    lines.push(`    keyframe_visibility(${varName}, ${startFrame}, ${endFrame}, ${totalFrames})`);
  }
  lines.push('');
}

/**
 * Generates a self-contained Blender 4.x headless EEVEE Python script for the full storyboard.
 */
export function generateBlenderScript(project: StoryboardProject): string {
  const firstScene = project.shots[0]?.scene;
  const fps = firstScene?.meta.fps ?? 24;
  const aspect = firstScene?.meta.aspect ?? '16:9';
  const [resX, resY] = aspectToResolution(aspect);

  let frameCursor = 1;
  const shotRanges = project.shots.map((shot) => {
    const frameCount = Math.max(1, Math.round(shot.scene.meta.duration * fps));
    const startFrame = frameCursor;
    const endFrame = startFrame + frameCount - 1;
    frameCursor = endFrame + 1;
    return { shot, startFrame, endFrame, frameCount };
  });

  const totalFrames = Math.max(1, frameCursor - 1);
  const isMultiShot = project.shots.length > 1;

  const lines: string[] = [
    `# Orson / DoctorScene Deterministic Blender 4.x EEVEE Export`,
    `# Project: ${project.title.replace(/\r?\n/g, ' ')} (${project.shots.length} shot(s), ${totalFrames} frames @ ${fps} fps)`,
    `# Run headless:`,
    `#   blender --background --python orson_storyboard.py --render-anim`,
    ``,
    `import bpy`,
    ``,
    ``,
    `def clear_scene():`,
    `    bpy.ops.wm.read_factory_settings(use_empty=True)`,
    ``,
    ``,
    `def link_exclusively(obj, target_collection):`,
    `    for col in list(obj.users_collection):`,
    `        col.objects.unlink(obj)`,
    `    target_collection.objects.link(obj)`,
    ``,
    ``,
    `def set_interp_at_frame(obj, frame, interp_type):`,
    `    if not obj.animation_data or not obj.animation_data.action:`,
    `        return`,
    `    for fc in obj.animation_data.action.fcurves:`,
    `        for kp in fc.keyframe_points:`,
    `            if int(round(kp.co[0])) == frame:`,
    `                kp.interpolation = interp_type`,
    ``,
    ``,
    `def keyframe_visibility(obj, start_frame, end_frame, total_frames):`,
    `    if start_frame > 1:`,
    `        obj.hide_viewport = True`,
    `        obj.hide_render = True`,
    `        obj.keyframe_insert(data_path="hide_viewport", frame=1)`,
    `        obj.keyframe_insert(data_path="hide_render", frame=1)`,
    `        obj.keyframe_insert(data_path="hide_viewport", frame=start_frame - 1)`,
    `        obj.keyframe_insert(data_path="hide_render", frame=start_frame - 1)`,
    `    obj.hide_viewport = False`,
    `    obj.hide_render = False`,
    `    obj.keyframe_insert(data_path="hide_viewport", frame=start_frame)`,
    `    obj.keyframe_insert(data_path="hide_render", frame=start_frame)`,
    `    if end_frame < total_frames:`,
    `        obj.keyframe_insert(data_path="hide_viewport", frame=end_frame)`,
    `        obj.keyframe_insert(data_path="hide_render", frame=end_frame)`,
    `        obj.hide_viewport = True`,
    `        obj.hide_render = True`,
    `        obj.keyframe_insert(data_path="hide_viewport", frame=end_frame + 1)`,
    `        obj.keyframe_insert(data_path="hide_render", frame=end_frame + 1)`,
    ``,
    ``,
    `def build_storyboard():`,
    `    clear_scene()`,
    `    scene = bpy.context.scene`,
    ``,
    `    # Render engine: Blender 4.2+ EEVEE Next with fallback to BLENDER_EEVEE`,
    `    try:`,
    `        scene.render.engine = 'BLENDER_EEVEE_NEXT'`,
    `    except Exception:`,
    `        scene.render.engine = 'BLENDER_EEVEE'`,
    ``,
    `    scene.render.fps = ${fps}`,
    `    scene.render.fps_base = 1.0`,
    `    scene.render.resolution_x = ${resX}`,
    `    scene.render.resolution_y = ${resY}`,
    `    scene.render.resolution_percentage = 100`,
    `    scene.frame_start = 1`,
    `    scene.frame_end = ${totalFrames}`,
    `    scene.render.image_settings.file_format = 'FFMPEG'`,
    `    scene.render.ffmpeg.format = 'MPEG4'`,
    `    scene.render.ffmpeg.codec = 'H264'`,
    `    scene.render.filepath = "//orson_render_"`,
    ``,
  ];

  // Configure World from first shot environment
  if (firstScene) {
    const env = firstScene.environment;
    const envLocked = isEnvironmentLocked(firstScene.locks) ? ' # [LOCKED]' : '';
    lines.push(`    # World Environment${envLocked}`);
    lines.push(`    world = bpy.data.worlds.new("OrsonWorld")`);
    lines.push(`    scene.world = world`);
    lines.push(`    world.use_nodes = True`);
    lines.push(`    bg_node = world.node_tree.nodes.get("Background")`);
    lines.push(`    if bg_node is not None:`);
    lines.push(`        bg_node.inputs["Color"].default_value = ${pyRgba(env.background, 1)}`);
    lines.push(
      `        bg_node.inputs["Strength"].default_value = ${roundNum(Math.max(0.2, env.ambientIntensity), 3)}`,
    );
    lines.push('');
  }

  shotRanges.forEach(({ shot, startFrame, endFrame }, shotIdx) => {
    const scene = shot.scene;
    const colName = `Shot_${shotIdx + 1}_${pyIdentifier(shot.name, 'Shot')}`;
    const envLocked = isEnvironmentLocked(scene.locks) ? ' # [LOCKED]' : '';
    const camLocked = isCameraLocked(scene.locks) ? ' # [LOCKED]' : '';

    lines.push(`    # ==========================================================`);
    lines.push(
      `    # SHOT ${shotIdx + 1}: ${shot.name.replace(/\r?\n/g, ' ')} (frames ${startFrame}..${endFrame}, ${scene.meta.duration}s)`,
    );
    lines.push(`    # ==========================================================`);
    lines.push(`    shot_col = bpy.data.collections.new(${pyStr(colName)})`);
    lines.push(`    scene.collection.children.link(shot_col)`);
    lines.push('');

    if (scene.environment.floor.enabled) {
      const floorVar = `floor_s${shotIdx + 1}`;
      const floorMatName = `Mat_Floor_S${shotIdx + 1}`;
      lines.push(`    # Floor Plane${envLocked}`);
      lines.push(`    bpy.ops.mesh.primitive_plane_add(size=60.0, location=(0.0, 0.0, 0.0))`);
      lines.push(`    ${floorVar} = bpy.context.active_object`);
      lines.push(`    ${floorVar}.name = ${pyStr(`S${shotIdx + 1}_Floor`)}`);
      lines.push(`    link_exclusively(${floorVar}, shot_col)`);
      lines.push(`    floor_mat = bpy.data.materials.new(name=${pyStr(floorMatName)})`);
      lines.push(`    floor_mat.use_nodes = True`);
      lines.push(`    floor_bsdf = floor_mat.node_tree.nodes.get("Principled BSDF")`);
      lines.push(`    if floor_bsdf is not None:`);
      lines.push(
        `        floor_bsdf.inputs["Base Color"].default_value = ${pyRgba(scene.environment.floor.color, 1)}`,
      );
      lines.push(
        `        floor_bsdf.inputs["Roughness"].default_value = ${roundNum(scene.environment.floor.roughness, 4)}`,
      );
      lines.push(`    ${floorVar}.data.materials.append(floor_mat)`);
      if (isMultiShot) {
        lines.push(`    keyframe_visibility(${floorVar}, ${startFrame}, ${endFrame}, ${totalFrames})`);
      }
      lines.push('');
    }

    // Objects
    for (const obj of scene.objects) {
      emitObjectBlock(
        lines,
        obj,
        shotIdx,
        'shot_col',
        scene.meta.duration,
        startFrame,
        endFrame,
        totalFrames,
        isMultiShot,
        isObjectLocked(scene.locks, obj.id),
      );
    }

    // Lights
    for (const light of scene.lights) {
      emitLightBlock(
        lines,
        light,
        shotIdx,
        startFrame,
        endFrame,
        totalFrames,
        isMultiShot,
        isLightLocked(scene.locks, light.id),
      );
    }

    // Camera + CameraTarget with TRACK_TO + Timeline Marker binding
    const camVar = `cam_s${shotIdx + 1}`;
    const targetVar = `cam_target_s${shotIdx + 1}`;
    const camName = `Camera_S${shotIdx + 1}_${pyIdentifier(shot.name, 'Shot')}`;
    const targetName = `CameraTarget_S${shotIdx + 1}_${pyIdentifier(shot.name, 'Shot')}`;
    const sortedCamKf = [...scene.camera.keyframes].sort((a, b) => a.t - b.t);
    const initialFov = sortedCamKf[0]?.fov ?? scene.camera.fov;
    const initialFocalMm = fovToFocalLengthMm(initialFov);

    lines.push(`    # Camera Rig + TRACK_TO Target${camLocked}`);
    lines.push(`    ${targetVar} = bpy.data.objects.new(${pyStr(targetName)}, None)`);
    lines.push(`    ${targetVar}.empty_display_type = 'PLAIN_AXES'`);
    lines.push(`    shot_col.objects.link(${targetVar})`);
    lines.push(`    cam_data = bpy.data.cameras.new(name=${pyStr(camName)})`);
    lines.push(`    cam_data.sensor_width = 36.0`);
    lines.push(`    cam_data.lens = ${initialFocalMm}`);
    lines.push(`    ${camVar} = bpy.data.objects.new(name=${pyStr(camName)}, object_data=cam_data)`);
    lines.push(`    shot_col.objects.link(${camVar})`);
    lines.push(`    track = ${camVar}.constraints.new(type='TRACK_TO')`);
    lines.push(`    track.target = ${targetVar}`);
    lines.push(`    track.track_axis = 'TRACK_NEGATIVE_Z'`);
    lines.push(`    track.up_axis = 'UP_Y'`);

    for (const kf of sortedCamKf) {
      const frame = timeToFrame(kf.t, scene.meta.duration, startFrame, endFrame);
      const bCamPos = toBlenderPos(kf.pos);
      const bTargetPos = toBlenderPos(kf.target);
      const focalMm = fovToFocalLengthMm(kf.fov ?? scene.camera.fov);

      lines.push(`    ${camVar}.location = ${pyVec3(bCamPos)}`);
      lines.push(`    ${targetVar}.location = ${pyVec3(bTargetPos)}`);
      lines.push(`    cam_data.lens = ${focalMm}`);
      lines.push(`    ${camVar}.keyframe_insert(data_path="location", frame=${frame})`);
      lines.push(`    ${targetVar}.keyframe_insert(data_path="location", frame=${frame})`);
      lines.push(`    cam_data.keyframe_insert(data_path="lens", frame=${frame})`);

      const interp = easeToBlenderInterp(kf.ease);
      if (interp !== 'BEZIER') {
        lines.push(`    set_interp_at_frame(${camVar}, ${frame}, ${pyStr(interp)})`);
        lines.push(`    set_interp_at_frame(${targetVar}, ${frame}, ${pyStr(interp)})`);
      }
    }

    if (shotIdx === 0) {
      lines.push(`    scene.camera = ${camVar}`);
    }
    lines.push(
      `    marker = scene.timeline_markers.new(name=${pyStr(`Shot_${shotIdx + 1}`)}, frame=${startFrame})`,
    );
    lines.push(`    marker.camera = ${camVar}`);
    lines.push('');
  });

  lines.push(`    scene.frame_set(1)`);
  lines.push(
    `    print("Orson storyboard built:", len(bpy.data.objects), "objects,", scene.frame_end, "frames.")`,
  );
  lines.push('');
  lines.push('');
  lines.push(`if __name__ == "__main__":`);
  lines.push(`    build_storyboard()`);
  lines.push('');

  return lines.join('\n');
}
