'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Line, OrbitControls, TransformControls } from '@react-three/drei';
import { ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { TransformControls as TransformControlsImpl } from 'three-stdlib';
import {
  evaluateCameraAtTime,
  evaluateObjectAtTime,
  radToDegVec3,
  sampleCameraPath,
} from '@/lib/scene/interpolate';
import {
  GeometryType,
  SceneLight,
  SceneObject,
  Vec3,
  isCameraLocked,
  isLightLocked,
  isObjectLocked,
} from '@/lib/scene/schema';
import { registerCanvasElement, registerCaptureHandler } from '@/lib/viewport/captureBridge';
import { useSceneStore } from '@/store/useSceneStore';

interface DraggingChangedEvent {
  value: boolean;
}

interface DraggingEventDispatcher {
  addEventListener(
    type: 'dragging-changed',
    listener: (event: DraggingChangedEvent) => void,
  ): void;
  removeEventListener(
    type: 'dragging-changed',
    listener: (event: DraggingChangedEvent) => void,
  ): void;
}

function renderGeometry(geometry: GeometryType) {
  switch (geometry) {
    case 'box':
      return <boxGeometry args={[1, 1, 1]} />;
    case 'sphere':
      return <sphereGeometry args={[0.5, 32, 24]} />;
    case 'cylinder':
      return <cylinderGeometry args={[0.5, 0.5, 1, 32]} />;
    case 'cone':
      return <coneGeometry args={[0.5, 1, 32]} />;
    case 'torus':
      return <torusGeometry args={[0.5, 0.12, 20, 48]} />;
    case 'plane':
      return <planeGeometry args={[1, 1]} />;
    case 'capsule':
      return <capsuleGeometry args={[0.35, 0.5, 12, 24]} />;
  }
}

interface SceneObjectMeshProps {
  obj: SceneObject;
  time: number;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onRegisterMesh: (id: string, mesh: THREE.Group | null) => void;
}

function SceneObjectMesh({
  obj,
  time,
  isSelected,
  onSelect,
  onRegisterMesh,
}: SceneObjectMeshProps) {
  const meshRef = useRef<THREE.Group | null>(null);
  const evaluated = evaluateObjectAtTime(obj, time);

  useEffect(() => {
    onRegisterMesh(obj.id, meshRef.current);
    return () => onRegisterMesh(obj.id, null);
  }, [obj.id, onRegisterMesh]);

  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      onSelect(obj.id);
    },
    [obj.id, onSelect],
  );

  const emissiveColor =
    isSelected && obj.emissive.toLowerCase() === '#000000' ? '#164e63' : obj.emissive;
  const emissiveIntensity = isSelected
    ? Math.max(obj.emissiveIntensity + 0.18, 0.25)
    : obj.emissiveIntensity;

  return (
    <group
      ref={meshRef}
      position={evaluated.pos}
      rotation={evaluated.rotRad}
      scale={evaluated.scale}
      castShadow={obj.castShadow}
      receiveShadow={obj.receiveShadow}
      onClick={handleClick}
    >
      {obj.builtAsset ? obj.builtAsset.parts.map((part, index) => (
        <mesh key={index} position={part.position}
          scale={part.shape === 'torus' ? [part.scale[0], part.scale[1], part.scale[2] * 5] : part.scale}
          rotation={part.rotation.map(THREE.MathUtils.degToRad) as [number, number, number]}
          castShadow={obj.castShadow} receiveShadow={obj.receiveShadow}>
          {part.shape === 'torus' ? <torusGeometry args={[0.4, 0.1, 16, 48]} /> : renderGeometry(part.shape)}
          <meshStandardMaterial color={part.color} metalness={part.metalness} roughness={part.roughness}
            emissive={emissiveColor} emissiveIntensity={emissiveIntensity}
            opacity={obj.opacity} transparent={obj.opacity < 1} />
        </mesh>
      )) : <mesh castShadow={obj.castShadow} receiveShadow={obj.receiveShadow}>
      {renderGeometry(obj.geometry)}
      <meshStandardMaterial
        color={obj.color}
        metalness={obj.metalness}
        roughness={obj.roughness}
        emissive={emissiveColor}
        emissiveIntensity={emissiveIntensity}
        opacity={obj.opacity}
        transparent={obj.opacity < 1}
        side={obj.geometry === 'plane' ? THREE.DoubleSide : THREE.FrontSide}
      />
      </mesh>}
    </group>
  );
}

interface SceneLightNodeProps {
  light: SceneLight;
  onRegisterLight: (id: string, lightObj: THREE.Light | null) => void;
}

function SceneLightNode({ light, onRegisterLight }: SceneLightNodeProps) {
  const targetRef = useRef<THREE.Object3D | null>(null);
  const dirRef = useRef<THREE.DirectionalLight | null>(null);
  const spotRef = useRef<THREE.SpotLight | null>(null);
  const pointRef = useRef<THREE.PointLight | null>(null);
  const hemiRef = useRef<THREE.HemisphereLight | null>(null);

  useEffect(() => {
    const activeLight: THREE.Light | null =
      light.type === 'directional'
        ? dirRef.current
        : light.type === 'spot'
          ? spotRef.current
          : light.type === 'point'
            ? pointRef.current
            : hemiRef.current;

    onRegisterLight(light.id, activeLight);

    if (dirRef.current && targetRef.current) {
      dirRef.current.target = targetRef.current;
      targetRef.current.updateMatrixWorld();
    }
    if (spotRef.current && targetRef.current) {
      spotRef.current.target = targetRef.current;
      targetRef.current.updateMatrixWorld();
    }

    return () => onRegisterLight(light.id, null);
  }, [light.id, light.type, light.pos, light.target, onRegisterLight]);

  const targetPos: Vec3 = light.target ?? [0, 0, 0];

  if (light.type === 'directional') {
    return (
      <>
        <object3D ref={targetRef} position={targetPos} />
        <directionalLight
          ref={dirRef}
          position={light.pos}
          color={light.color}
          intensity={light.intensity}
          castShadow={light.castShadow}
          shadow-mapSize={[1024, 1024]}
          shadow-camera-near={0.5}
          shadow-camera-far={40}
          shadow-camera-left={-10}
          shadow-camera-right={10}
          shadow-camera-top={10}
          shadow-camera-bottom={-10}
          shadow-bias={-0.0005}
        />
      </>
    );
  }

  if (light.type === 'spot') {
    const angleRad = ((light.angle ?? 35) * Math.PI) / 180;
    return (
      <>
        <object3D ref={targetRef} position={targetPos} />
        <spotLight
          ref={spotRef}
          position={light.pos}
          color={light.color}
          intensity={light.intensity}
          angle={angleRad}
          penumbra={light.penumbra ?? 0.5}
          castShadow={light.castShadow}
          shadow-mapSize={[1024, 1024]}
          shadow-bias={-0.0005}
        />
      </>
    );
  }

  if (light.type === 'point') {
    return (
      <pointLight
        ref={pointRef}
        position={light.pos}
        color={light.color}
        intensity={light.intensity}
        castShadow={light.castShadow}
        decay={2}
        distance={0}
      />
    );
  }

  return (
    <hemisphereLight
      ref={hemiRef}
      position={light.pos}
      args={[light.color, light.groundColor ?? '#1e293b', light.intensity]}
    />
  );
}

interface LightHandleProps {
  light: SceneLight;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onRegisterHandle: (id: string, group: THREE.Group | null) => void;
}

function LightHandle({
  light,
  isSelected,
  onSelect,
  onRegisterHandle,
}: LightHandleProps) {
  const groupRef = useRef<THREE.Group | null>(null);

  useEffect(() => {
    onRegisterHandle(light.id, groupRef.current);
    return () => onRegisterHandle(light.id, null);
  }, [light.id, onRegisterHandle]);

  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      onSelect(light.id);
    },
    [light.id, onSelect],
  );

  return (
    <>
      <group ref={groupRef} position={light.pos}>
        <mesh onClick={handleClick}>
          <sphereGeometry args={[0.17, 16, 16]} />
          <meshBasicMaterial color={light.color} />
        </mesh>
        <mesh>
          <sphereGeometry args={[isSelected ? 0.28 : 0.22, 14, 14]} />
          <meshBasicMaterial
            color={isSelected ? '#22d3ee' : '#94a3b8'}
            wireframe
            transparent
            opacity={isSelected ? 0.9 : 0.35}
          />
        </mesh>
      </group>
      {(light.type === 'directional' || light.type === 'spot') && (
        <Line
          points={[light.pos, light.target ?? [0, 0, 0]]}
          color={isSelected ? '#fbbf24' : '#64748b'}
          lineWidth={1}
          dashed
          dashSize={0.2}
          gapSize={0.14}
        />
      )}
    </>
  );
}

export function StageScene() {
  const scene = useSceneStore((s) => s.scene);
  const currentTime = useSceneStore((s) => s.currentTime);
  const selection = useSceneStore((s) => s.selection);
  const viewMode = useSceneStore((s) => s.viewMode);
  const transformMode = useSceneStore((s) => s.transformMode);
  const isDraggingGizmo = useSceneStore((s) => s.isDraggingGizmo);
  const setCurrentTime = useSceneStore((s) => s.setCurrentTime);
  const setSelection = useSceneStore((s) => s.setSelection);
  const setDraggingGizmo = useSceneStore((s) => s.setDraggingGizmo);

  const gl = useThree((s) => s.gl);

  const directorCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const stageHelpersRef = useRef<THREE.Group | null>(null);
  const cameraRigRef = useRef<THREE.Group | null>(null);
  const cameraTargetRef = useRef<THREE.Group | null>(null);
  const transformControlsRef = useRef<TransformControlsImpl | null>(null);

  const objectMeshRefs = useRef<Map<string, THREE.Group>>(new Map());
  const lightHandleRefs = useRef<Map<string, THREE.Group>>(new Map());
  const lightObjectRefs = useRef<Map<string, THREE.Light>>(new Map());

  const [gizmoTarget, setGizmoTarget] = useState<THREE.Object3D | null>(null);

  const registerObjectMesh = useCallback((id: string, mesh: THREE.Group | null) => {
    if (mesh) {
      objectMeshRefs.current.set(id, mesh);
    } else {
      objectMeshRefs.current.delete(id);
    }
  }, []);

  const registerLightHandle = useCallback((id: string, group: THREE.Group | null) => {
    if (group) {
      lightHandleRefs.current.set(id, group);
    } else {
      lightHandleRefs.current.delete(id);
    }
  }, []);

  const registerLightObject = useCallback((id: string, lightObj: THREE.Light | null) => {
    if (lightObj) {
      lightObjectRefs.current.set(id, lightObj);
    } else {
      lightObjectRefs.current.delete(id);
    }
  }, []);

  const handleSelectObject = useCallback(
    (id: string) => setSelection({ kind: 'object', id }),
    [setSelection],
  );

  const handleSelectLight = useCallback(
    (id: string) => setSelection({ kind: 'light', id }),
    [setSelection],
  );

  // Register viewport screenshot capture handler & canvas element
  useEffect(() => {
    registerCanvasElement(gl.domElement);
    registerCaptureHandler((mime = 'image/jpeg', quality = 0.8) =>
      gl.domElement.toDataURL(mime, quality),
    );
    return () => {
      registerCaptureHandler(null);
      registerCanvasElement(null);
    };
  }, [gl]);

  // Resolve active TransformControls target when selection/locks/viewMode change
  useEffect(() => {
    let nextTarget: THREE.Object3D | null = null;

    if (selection?.kind === 'object' && !isObjectLocked(scene.locks, selection.id)) {
      nextTarget = objectMeshRefs.current.get(selection.id) ?? null;
    } else if (
      selection?.kind === 'light' &&
      viewMode === 'stage' &&
      !isLightLocked(scene.locks, selection.id)
    ) {
      nextTarget = lightHandleRefs.current.get(selection.id) ?? null;
    } else if (
      selection?.kind === 'camera' &&
      viewMode === 'stage' &&
      !isCameraLocked(scene.locks)
    ) {
      nextTarget = cameraRigRef.current;
    } else if (
      selection?.kind === 'cameraTarget' &&
      viewMode === 'stage' &&
      !isCameraLocked(scene.locks)
    ) {
      nextTarget = cameraTargetRef.current;
    }

    setGizmoTarget((prev) => (prev === nextTarget ? prev : nextTarget));
    if (!nextTarget) {
      setDraggingGizmo(false);
    }
  }, [
    selection,
    viewMode,
    scene.locks,
    scene.objects,
    scene.lights,
    setDraggingGizmo,
  ]);

  // Wire TransformControls dragging-changed listener cleanly without any
  useEffect(() => {
    const controls = transformControlsRef.current;
    if (!controls || !gizmoTarget) return;

    const dispatcher = controls as unknown as DraggingEventDispatcher;
    const onDraggingChanged = (event: DraggingChangedEvent) => {
      setDraggingGizmo(Boolean(event.value));
    };

    dispatcher.addEventListener('dragging-changed', onDraggingChanged);
    return () => {
      dispatcher.removeEventListener('dragging-changed', onDraggingChanged);
      setDraggingGizmo(false);
    };
  }, [gizmoTarget, setDraggingGizmo]);

  const handleGizmoMouseUp = useCallback(() => {
    const store = useSceneStore.getState();
    const sel = store.selection;
    if (!sel || !gizmoTarget) return;

    const round = (n: number) => Number(n.toFixed(3));
    const p = gizmoTarget.position;
    const pos: Vec3 = [round(p.x), round(p.y), round(p.z)];

    if (sel.kind === 'object') {
      const r = gizmoTarget.rotation;
      const s = gizmoTarget.scale;
      const deg = radToDegVec3([r.x, r.y, r.z]);
      const rot: Vec3 = [round(deg[0]), round(deg[1]), round(deg[2])];
      const scale: Vec3 = [round(s.x), round(s.y), round(s.z)];
      store.upsertObjectKeyframeAt(sel.id, store.currentTime, { pos, rot, scale });
    } else if (sel.kind === 'light') {
      store.updateLight(sel.id, { pos });
    } else if (sel.kind === 'camera') {
      store.upsertCameraKeyframeAt(store.currentTime, { pos });
    } else if (sel.kind === 'cameraTarget') {
      store.upsertCameraKeyframeAt(store.currentTime, { target: pos });
    }
  }, [gizmoTarget]);

  const pathPoints = useMemo(() => sampleCameraPath(scene.camera, 72), [scene.camera]);
  const evaluatedCamera = evaluateCameraAtTime(scene.camera, currentTime);

  const selectedObjEval = useMemo(() => {
    if (selection?.kind !== 'object') return null;
    const obj = scene.objects.find((o) => o.id === selection.id);
    if (!obj || !obj.visible) return null;
    return evaluateObjectAtTime(obj, currentTime);
  }, [selection, scene.objects, currentTime]);

  const resolvedTransformMode =
    selection?.kind === 'object' ? transformMode : 'translate';

  // Single priority-1 render loop handling playback, camera sync, main view, and Director PiP
  useFrame((state, delta) => {
    let store = useSceneStore.getState();
    let activeTime = store.currentTime;

    if (store.isPlaying) {
      const duration = store.scene.meta.duration;
      let nextTime = activeTime + delta;
      if (nextTime >= duration) {
        if (store.playbackScope === 'sequence') {
          const advanced = store.advanceToNextShot();
          if (advanced) {
            store = useSceneStore.getState();
            activeTime = store.currentTime;
          } else {
            store.setCurrentTime(duration);
            activeTime = duration;
          }
        } else if (store.loop) {
          nextTime = duration > 0 ? nextTime % duration : 0;
          store.setCurrentTime(nextTime);
          activeTime = nextTime;
        } else {
          nextTime = duration;
          store.setPlaying(false);
          store.setCurrentTime(nextTime);
          activeTime = nextTime;
        }
      } else {
        store.setCurrentTime(nextTime);
        activeTime = nextTime;
      }
    }

    const { gl: renderer, scene: threeScene, camera, size } = state;
    const w = size.width;
    const h = size.height;
    if (w <= 0 || h <= 0) return;

    // Keep Three.js object meshes synced to activeTime during playback
    if (store.isPlaying) {
      for (const obj of store.scene.objects) {
        const mesh = objectMeshRefs.current.get(obj.id);
        if (!mesh) continue;
        if (
          store.isDraggingGizmo &&
          store.selection?.kind === 'object' &&
          store.selection.id === obj.id
        ) {
          continue;
        }
        const ev = evaluateObjectAtTime(obj, activeTime);
        mesh.position.set(ev.pos[0], ev.pos[1], ev.pos[2]);
        mesh.rotation.set(ev.rotRad[0], ev.rotRad[1], ev.rotRad[2]);
        mesh.scale.set(ev.scale[0], ev.scale[1], ev.scale[2]);
      }
    }

    // Live-sync light object while dragging handle
    if (store.isDraggingGizmo && store.selection?.kind === 'light') {
      const handle = lightHandleRefs.current.get(store.selection.id);
      const lightObj = lightObjectRefs.current.get(store.selection.id);
      if (handle && lightObj) {
        lightObj.position.copy(handle.position);
      }
    }

    const evalCam = evaluateCameraAtTime(store.scene.camera, activeTime);
    const draggingCam = store.isDraggingGizmo && store.selection?.kind === 'camera';
    const draggingCamTarget =
      store.isDraggingGizmo && store.selection?.kind === 'cameraTarget';

    if (cameraTargetRef.current && !draggingCamTarget) {
      cameraTargetRef.current.position.set(
        evalCam.target[0],
        evalCam.target[1],
        evalCam.target[2],
      );
    }

    const liveCamTarget: Vec3 =
      draggingCamTarget && cameraTargetRef.current
        ? [
            cameraTargetRef.current.position.x,
            cameraTargetRef.current.position.y,
            cameraTargetRef.current.position.z,
          ]
        : evalCam.target;

    if (cameraRigRef.current && !draggingCam) {
      cameraRigRef.current.position.set(evalCam.pos[0], evalCam.pos[1], evalCam.pos[2]);
    }
    if (cameraRigRef.current) {
      cameraRigRef.current.lookAt(liveCamTarget[0], liveCamTarget[1], liveCamTarget[2]);
    }

    const liveCamPos: Vec3 =
      draggingCam && cameraRigRef.current
        ? [
            cameraRigRef.current.position.x,
            cameraRigRef.current.position.y,
            cameraRigRef.current.position.z,
          ]
        : evalCam.pos;

    if (directorCamRef.current) {
      directorCamRef.current.position.set(liveCamPos[0], liveCamPos[1], liveCamPos[2]);
      directorCamRef.current.lookAt(
        liveCamTarget[0],
        liveCamTarget[1],
        liveCamTarget[2],
      );
      directorCamRef.current.fov = evalCam.fov;
      directorCamRef.current.aspect = w / h;
      directorCamRef.current.updateProjectionMatrix();
    }

    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);

    if (store.viewMode === 'director') {
      if (stageHelpersRef.current) {
        stageHelpersRef.current.visible = false;
      }
      if (directorCamRef.current) {
        camera.position.copy(directorCamRef.current.position);
        camera.quaternion.copy(directorCamRef.current.quaternion);
        if (camera instanceof THREE.PerspectiveCamera) {
          camera.fov = directorCamRef.current.fov;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        }
      }
    } else if (stageHelpersRef.current) {
      stageHelpersRef.current.visible = true;
    }

    // Main render pass
    renderer.render(threeScene, camera);

    // Bottom-right Director Monitor PiP pass when in Stage view
    if (store.viewMode === 'stage' && directorCamRef.current) {
      const prevHelpersVisible = stageHelpersRef.current?.visible ?? true;
      if (stageHelpersRef.current) {
        stageHelpersRef.current.visible = false;
      }
      const tcObj = transformControlsRef.current as unknown as THREE.Object3D | null;
      const prevTcVisible = tcObj ? tcObj.visible : true;
      if (tcObj) {
        tcObj.visible = false;
      }

      const pipW = Math.max(1, Math.round(w * 0.25));
      const pipH = Math.max(1, Math.round((pipW * 9) / 16));
      const margin = 16;
      const x = Math.max(0, w - pipW - margin);
      const y = margin;

      renderer.setScissorTest(true);
      renderer.setViewport(x, y, pipW, pipH);
      renderer.setScissor(x, y, pipW, pipH);

      directorCamRef.current.aspect = pipW / pipH;
      directorCamRef.current.updateProjectionMatrix();
      renderer.render(threeScene, directorCamRef.current);

      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, w, h);

      if (stageHelpersRef.current) {
        stageHelpersRef.current.visible = prevHelpersVisible;
      }
      if (tcObj) {
        tcObj.visible = prevTcVisible;
      }
    }
  }, 1);

  const env = scene.environment;

  return (
    <>
      <color attach="background" args={[env.background]} />
      {env.fog.enabled && (
        <fog attach="fog" args={[env.fog.color, env.fog.near, env.fog.far]} />
      )}
      <ambientLight color={env.ambientColor} intensity={env.ambientIntensity} />

      <perspectiveCamera
        ref={directorCamRef}
        near={0.1}
        far={120}
        fov={scene.camera.fov}
      />

      {env.gridVisible && (
        <gridHelper args={[24, 24, '#334155', '#1e293b']} position={[0, 0.005, 0]} />
      )}

      {env.floor.enabled && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
          <planeGeometry args={[80, 80]} />
          <meshStandardMaterial
            color={env.floor.color}
            roughness={env.floor.roughness}
            metalness={0.05}
          />
        </mesh>
      )}

      {scene.lights
        .filter((light) => light.visible)
        .map((light) => (
          <SceneLightNode
            key={light.id}
            light={light}
            onRegisterLight={registerLightObject}
          />
        ))}

      {scene.objects
        .filter((obj) => obj.visible)
        .map((obj) => (
          <SceneObjectMesh
            key={obj.id}
            obj={obj}
            time={currentTime}
            isSelected={selection?.kind === 'object' && selection.id === obj.id}
            onSelect={handleSelectObject}
            onRegisterMesh={registerObjectMesh}
          />
        ))}

      {viewMode === 'stage' && (
        <OrbitControls
          makeDefault
          enabled={!isDraggingGizmo}
          enableDamping
          dampingFactor={0.08}
        />
      )}

      <group ref={stageHelpersRef} visible={viewMode === 'stage'}>
        {pathPoints.length >= 2 && (
          <Line points={pathPoints} color="#22d3ee" lineWidth={1.6} />
        )}

        {scene.camera.keyframes.map((kf, idx) => {
          const isCurrentKf = Math.abs(kf.t - currentTime) < 0.08;
          return (
            <mesh
              key={`cam-kf-${kf.t}-${idx}`}
              position={kf.pos}
              onClick={(e) => {
                e.stopPropagation();
                setSelection({ kind: 'camera' });
                setCurrentTime(kf.t);
              }}
            >
              <octahedronGeometry args={[isCurrentKf ? 0.16 : 0.12, 0]} />
              <meshBasicMaterial color={isCurrentKf ? '#67e8f9' : '#0891b2'} />
            </mesh>
          );
        })}

        {/* Camera rig (+Z faces target when group.lookAt() is called) */}
        <group
          ref={cameraRigRef}
          position={evaluatedCamera.pos}
          onClick={(e) => {
            e.stopPropagation();
            setSelection({ kind: 'camera' });
          }}
        >
          <mesh>
            <boxGeometry args={[0.32, 0.22, 0.42]} />
            <meshBasicMaterial
              color={selection?.kind === 'camera' ? '#67e8f9' : '#22d3ee'}
              wireframe
            />
          </mesh>
          <mesh position={[0, 0, 0.45]} rotation={[Math.PI / 2, 0, Math.PI / 4]}>
            <coneGeometry args={[0.32, 0.5, 4, 1, true]} />
            <meshBasicMaterial
              color={selection?.kind === 'camera' ? '#67e8f9' : '#22d3ee'}
              wireframe
            />
          </mesh>
        </group>

        <Line
          points={[evaluatedCamera.pos, evaluatedCamera.target]}
          color="#22d3ee"
          lineWidth={1.1}
          dashed
          dashSize={0.22}
          gapSize={0.14}
        />
        <group ref={cameraTargetRef} position={evaluatedCamera.target}>
          <mesh
            onClick={(e) => {
              e.stopPropagation();
              setSelection({ kind: 'cameraTarget' });
            }}
          >
            <sphereGeometry args={[0.12, 14, 14]} />
            <meshBasicMaterial
              color={selection?.kind === 'cameraTarget' ? '#67e8f9' : '#22d3ee'}
              wireframe
            />
          </mesh>
        </group>

        {scene.lights
          .filter((light) => light.visible)
          .map((light) => (
            <LightHandle
              key={`handle-${light.id}`}
              light={light}
              isSelected={selection?.kind === 'light' && selection.id === light.id}
              onSelect={handleSelectLight}
              onRegisterHandle={registerLightHandle}
            />
          ))}

        {selectedObjEval && (
          <mesh
            position={[
              selectedObjEval.pos[0],
              Math.max(0.015, selectedObjEval.pos[1] - selectedObjEval.scale[1] * 0.5),
              selectedObjEval.pos[2],
            ]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry
              args={[
                Math.max(selectedObjEval.scale[0], selectedObjEval.scale[2]) * 0.65,
                Math.max(selectedObjEval.scale[0], selectedObjEval.scale[2]) * 0.72,
                36,
              ]}
            />
            <meshBasicMaterial
              color="#22d3ee"
              side={THREE.DoubleSide}
              transparent
              opacity={0.7}
            />
          </mesh>
        )}
      </group>

      {gizmoTarget && (
        <TransformControls
          ref={transformControlsRef}
          object={gizmoTarget}
          mode={resolvedTransformMode}
          onMouseUp={handleGizmoMouseUp}
        />
      )}
    </>
  );
}
