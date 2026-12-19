import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF, useProgress } from "@react-three/drei";
import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MODEL_PATHS, type ModelKey } from "../assets/catalog";
import { useVisualStore } from "../store";

interface ModelErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

class ModelErrorBoundary extends Component<
  ModelErrorBoundaryProps,
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

export interface PolyforkModelProps {
  model: ModelKey;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number | [number, number, number];
  animate?: boolean;
  animationSpeed?: number;
  clipIndex?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  groundToZero?: boolean;
  fallback?: ReactNode;
}

/**
 * Merges static non-skinned meshes grouped by material to dramatically cut draw calls
 * while preserving exact Polyfork geometry, UVs, and PBR materials.
 */
function buildMergedStaticGroup(
  source: THREE.Object3D,
  castShadow: boolean,
  receiveShadow: boolean,
): THREE.Group | null {
  source.updateMatrixWorld(true);
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  let hasSkinned = false;
  source.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinned = true;
    }
  });
  if (hasSkinned) return null;

  source.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if (!mesh.geometry || Array.isArray(mesh.material)) return;
    const clonedGeom = mesh.geometry.index
      ? mesh.geometry.toNonIndexed()
      : mesh.geometry.clone();
    clonedGeom.applyMatrix4(mesh.matrixWorld);
    if (!clonedGeom.attributes.normal) {
      clonedGeom.computeVertexNormals();
    }
    // Strip morph targets or extra attributes that could break merge compatibility
    for (const attr of Object.keys(clonedGeom.attributes)) {
      if (
        attr !== "position" &&
        attr !== "normal" &&
        attr !== "uv" &&
        attr !== "color"
      ) {
        clonedGeom.deleteAttribute(attr);
      }
    }
    if (!clonedGeom.attributes.uv) {
      const count = clonedGeom.attributes.position.count;
      clonedGeom.setAttribute(
        "uv",
        new THREE.BufferAttribute(new Float32Array(count * 2), 2),
      );
    }
    const list = buckets.get(mesh.material) ?? [];
    list.push(clonedGeom);
    buckets.set(mesh.material, list);
  });

  if (buckets.size === 0) return null;
  const group = new THREE.Group();
  for (const [mat, geoms] of buckets.entries()) {
    // Ensure consistent vertex color attribute presence across bucket before merge
    const anyColor = geoms.some((g) => Boolean(g.attributes.color));
    if (anyColor) {
      for (const g of geoms) {
        if (!g.attributes.color) {
          const count = g.attributes.position.count;
          const arr = new Float32Array(count * 3).fill(1);
          g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
        }
      }
    }
    const merged = mergeGeometries(geoms, false);
    geoms.forEach((g) => g.dispose());
    if (!merged) return null;
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    group.add(m);
  }
  return group;
}

function LoadedPolyforkModel({
  model,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1,
  animate = false,
  animationSpeed = 1,
  clipIndex = 0,
  castShadow = true,
  receiveShadow = true,
  groundToZero = true,
}: Omit<PolyforkModelProps, "fallback">) {
  const url = MODEL_PATHS[model];
  const gltf = useGLTF(url);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const canMerge = !animate || !gltf.animations || gltf.animations.length === 0;

  const { sceneObj, yOffset, mergedOwned } = useMemo(() => {
    if (canMerge) {
      const merged = buildMergedStaticGroup(gltf.scene, castShadow, receiveShadow);
      if (merged) {
        let offset = 0;
        if (groundToZero) {
          merged.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(merged);
          if (Number.isFinite(box.min.y)) offset = -box.min.y;
        }
        return { sceneObj: merged, yOffset: offset, mergedOwned: true };
      }
    }

    const root = cloneSkinned(gltf.scene);
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = castShadow;
        mesh.receiveShadow = receiveShadow;
      }
    });
    let offset = 0;
    if (groundToZero) {
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      if (Number.isFinite(box.min.y)) {
        offset = -box.min.y;
      }
    }
    return { sceneObj: root, yOffset: offset, mergedOwned: false };
  }, [gltf.scene, canMerge, castShadow, receiveShadow, groundToZero]);

  useEffect(() => {
    return () => {
      if (!mergedOwned) return;
      sceneObj.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
    };
  }, [sceneObj, mergedOwned]);

  useEffect(() => {
    if (canMerge || !gltf.animations || gltf.animations.length === 0) return;
    const mixer = new THREE.AnimationMixer(sceneObj);
    const clip = gltf.animations[Math.min(clipIndex, gltf.animations.length - 1)];
    const action = mixer.clipAction(clip);
    action.play();
    mixerRef.current = mixer;
    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(sceneObj);
      mixerRef.current = null;
    };
  }, [sceneObj, canMerge, gltf.animations, clipIndex]);

  useFrame((_, delta) => {
    if (mixerRef.current && animate && animationSpeed > 0) {
      mixerRef.current.update(Math.min(delta, 0.05) * animationSpeed);
    }
  });

  const scaleVec: [number, number, number] = Array.isArray(scale)
    ? scale
    : [scale, scale, scale];

  return (
    <group position={position} rotation={rotation} scale={scaleVec}>
      <primitive object={sceneObj} position={[0, yOffset, 0]} />
    </group>
  );
}

export function PolyforkModel(props: PolyforkModelProps) {
  const retryVersion = useVisualStore((s) => s.modelRetryVersion);
  const fallbackNode = props.fallback ?? (
    <mesh position={props.position ?? [0, 0.4, 0]} castShadow>
      <boxGeometry args={[0.9, 0.8, 0.9]} />
      <meshStandardMaterial color="#8d96a5" roughness={0.6} />
    </mesh>
  );

  return (
    <ModelErrorBoundary key={`${props.model}-${retryVersion}`} fallback={fallbackNode}>
      <Suspense fallback={fallbackNode}>
        <LoadedPolyforkModel {...props} />
      </Suspense>
    </ModelErrorBoundary>
  );
}

export function preloadFactoryModels() {
  useGLTF.preload(MODEL_PATHS.conveyor);
  useGLTF.preload(MODEL_PATHS.rackingBay);
  useGLTF.preload(MODEL_PATHS.eurPallet);
  useGLTF.preload(MODEL_PATHS.stretchWrapper);
  useGLTF.preload(MODEL_PATHS.packingBench);
  useGLTF.preload(MODEL_PATHS.dockFace);
  useGLTF.preload(MODEL_PATHS.dockLight);
  useGLTF.preload(MODEL_PATHS.amr);
  useGLTF.preload(MODEL_PATHS.reachTruck);
}

/**
 * Clears rejected Drei useGLTF & Three.js cache entries, resets accumulated useProgress errors,
 * re-preloads factory models, and remounts affected ModelErrorBoundary fallbacks cleanly.
 */
export function retryFailedFactoryModels() {
  THREE.Cache.clear();
  const prevErrors = useProgress.getState().errors ?? [];
  for (const url of Object.values(MODEL_PATHS)) {
    useGLTF.clear(url);
  }
  for (const errItem of prevErrors) {
    if (typeof errItem === "string") {
      useGLTF.clear(errItem);
    }
  }
  useProgress.setState({ errors: [], active: false, progress: 0 });
  preloadFactoryModels();
  useVisualStore.getState().retryModels();
}
