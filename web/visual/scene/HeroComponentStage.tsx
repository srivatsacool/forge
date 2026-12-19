import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import gsap from "gsap";
import type { Material } from "../../../contracts";
import { useVisualStore } from "../store";
import { TorrentPump } from "./TorrentPump";
import { createContactShadowTexture } from "./materials";

export interface ComponentAnchorMap {
  paint: { x: number; y: number };
  gasket: { x: number; y: number };
  bearingA: { x: number; y: number };
  bearingB: { x: number; y: number };
  steel: { x: number; y: number };
  film: { x: number; y: number };
}

interface HeroComponentStageProps {
  selectedMaterial: Material;
  explodeTarget: number;
  reducedMotion: boolean;
  isAnimating: boolean;
  snapshotVersion: number;
  onSelectMaterial: (material: Material) => void;
  anchorsRef: React.MutableRefObject<ComponentAnchorMap>;
  onAnchorsFrame?: () => void;
}

const BG_SCALE = 0.42;

// This scene is rendered explicitly with its own camera. Keep its JSX under
// the existing Fiber root without adding it to the factory scene or creating
// a mirrored portal store (whose root subscription survives unmount).
function attachForeground() {
  return () => {};
}

/**
 * Generates subtle wrapped stretch-film sheen & horizontal wind-layer ridges texture.
 */
function createFilmWrapTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, "#eceef2");
  grad.addColorStop(0.25, "#fafbfd");
  grad.addColorStop(0.55, "#e6e9ef");
  grad.addColorStop(0.8, "#f8f9fc");
  grad.addColorStop(1, "#eceef2");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? "rgba(255,255,255,0.36)" : "rgba(175,184,198,0.16)";
    ctx.fillRect(0, y, w, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Warm golden Fresnel rim glow shader for the packaging film roll matching 02-component.png.
 */
function createFilmRimMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color("#ffc454") },
      uPower: { value: 2.8 },
      uIntensity: { value: 1.35 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), uPower);
        gl_FragColor = vec4(uColor, fresnel * uIntensity);
      }
    `,
  });
}

/**
 * 9-tap separable Gaussian blur shader + warm soft atmospheric grade for the reduced-resolution factory pass.
 */
function createSeparableBlurMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uTex: { value: null as THREE.Texture | null },
      uDir: { value: new THREE.Vector2(0, 0) },
      uApplyGrade: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uTex;
      uniform vec2 uDir;
      uniform float uApplyGrade;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(uTex, vUv) * 0.227027;
        c += texture2D(uTex, vUv + uDir * 1.384615) * 0.316216;
        c += texture2D(uTex, vUv - uDir * 1.384615) * 0.316216;
        c += texture2D(uTex, vUv + uDir * 3.230769) * 0.070270;
        c += texture2D(uTex, vUv - uDir * 3.230769) * 0.070270;
        if (uApplyGrade > 0.5) {
          // Convert linear render-target color through ACES filmic tone map + sRGB encoding
          // so the blurred real warehouse reads bright, sunlit and warm (never crushed dark!)
          vec3 col = max(c.rgb, 0.0) * 1.48 * vec3(1.06, 1.01, 0.92);
          col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
          col = clamp(col, 0.0, 1.0);
          col = pow(col, vec3(1.0 / 2.2));
          // Gentle warm sunlit lift + subtle edge vignette keeping foreground pump razor-crisp
          vec2 d = vUv - vec2(0.45, 0.5);
          float vig = clamp(1.0 - dot(d, d) * 0.22, 0.85, 1.0);
          vec3 lift = mix(vec3(0.08, 0.075, 0.065), vec3(1.0), col);
          gl_FragColor = vec4(clamp(lift * vig, 0.0, 1.0), 1.0);
        } else {
          gl_FragColor = c;
        }
      }
    `,
  });
}

/**
 * Generates a lightweight 1-shot PMREM studio environment render target so metals gleam without external HDRIs.
 * Caller owns the returned WebGLRenderTarget and must call rt.dispose() on cleanup.
 */
function buildStudioEnvMap(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(gl);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color("#2b2926");

  const addPanel = (
    color: string,
    pos: [number, number, number],
    scale: [number, number, number],
    lookAtZero = true,
  ) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
    );
    m.position.set(...pos);
    m.scale.set(...scale);
    if (lookAtZero) m.lookAt(0, 0, 0);
    envScene.add(m);
  };

  addPanel("#fff7ea", [-6, 7, 7], [14, 9, 1]);
  addPanel("#ffd085", [7, 5, -5], [12, 8, 1]);
  addPanel("#eef4ff", [0, 9, 2], [12, 12, 1]);
  addPanel("#b09a7e", [0, -6, 3], [16, 12, 1]);

  const rt = pmrem.fromScene(envScene, 0.04);
  envScene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return rt;
}

/**
 * Detailed wooden EUR pallet + glossy pearl-white industrial stretch-film roll (~+20% enlarged)
 * centered near x≈1000, y≈690 at 1672x941.
 */
function HeroFilmPallet({
  selected,
  shadowTex,
}: {
  selected: boolean;
  shadowTex: THREE.CanvasTexture;
}) {
  const filmTex = useMemo(() => createFilmWrapTexture(), []);
  const rimMat = useMemo(() => createFilmRimMaterial(), []);

  useEffect(() => {
    return () => {
      filmTex.dispose();
      rimMat.dispose();
    };
  }, [filmTex, rimMat]);

  useEffect(() => {
    rimMat.uniforms.uIntensity.value = selected ? 1.48 : 0.42;
  }, [selected, rimMat]);

  return (
    <group
      name="hero-film-pallet"
      userData={{ partMaterial: "film" }}
      position={[1.02, -1.38, 0.72]}
      rotation={[0.06, 0.56, -0.01]}
      scale={1.04}
    >
      {/* Grounded contact shadow under pallet */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[2.55, 2.25]} />
        <meshBasicMaterial map={shadowTex} transparent opacity={0.78} depthWrite={false} />
      </mesh>

      {/* Timber EUR Pallet */}
      {[-0.64, 0, 0.64].map((z, i) => (
        <mesh key={`skid-${i}`} position={[0, 0.03, z]} userData={{ partMaterial: "film" }}>
          <boxGeometry args={[1.66, 0.06, 0.16]} />
          <meshStandardMaterial color="#b9864e" roughness={0.8} />
        </mesh>
      ))}
      {[-0.72, 0, 0.72].flatMap((x) =>
        [-0.64, 0, 0.64].map((z) => (
          <mesh
            key={`blk-${x}-${z}`}
            position={[x, 0.12, z]}
            userData={{ partMaterial: "film" }}
          >
            <boxGeometry args={[0.18, 0.14, 0.16]} />
            <meshStandardMaterial color="#ca965b" roughness={0.78} />
          </mesh>
        )),
      )}
      {[-0.72, -0.48, -0.24, 0, 0.24, 0.48, 0.72].map((x, i) => (
        <mesh key={`deck-${i}`} position={[x, 0.22, 0]} userData={{ partMaterial: "film" }}>
          <boxGeometry args={[0.19, 0.055, 1.46]} />
          <meshStandardMaterial color="#dea96c" roughness={0.74} />
        </mesh>
      ))}

      {/* Contact shadow under roll */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.252, 0]}>
        <planeGeometry args={[1.4, 1.4]} />
        <meshBasicMaterial map={shadowTex} transparent opacity={0.65} depthWrite={false} />
      </mesh>

      {/* Large glossy pearl-white industrial stretch film roll */}
      <group position={[0, 0.79, 0]} rotation={[0, 0, Math.PI / 2]}>
        <mesh userData={{ partMaterial: "film" }}>
          <cylinderGeometry args={[0.54, 0.54, 1.08, 44]} />
          <meshPhysicalMaterial
            map={filmTex}
            color="#f7f8fa"
            roughness={0.16}
            metalness={0.04}
            clearcoat={0.85}
            clearcoatRoughness={0.14}
            emissive={selected ? "#ffbe55" : "#000000"}
            emissiveIntensity={selected ? 0.14 : 0}
          />
        </mesh>
        <mesh material={rimMat} scale={[1.036, 1.022, 1.036]}>
          <cylinderGeometry args={[0.54, 0.54, 1.08, 44]} />
        </mesh>
        <mesh userData={{ partMaterial: "film" }}>
          <cylinderGeometry args={[0.188, 0.188, 1.11, 28]} />
          <meshStandardMaterial color="#9e764c" roughness={0.84} />
        </mesh>
        <mesh userData={{ partMaterial: "film" }}>
          <cylinderGeometry args={[0.142, 0.142, 1.13, 24]} />
          <meshStandardMaterial color="#423222" roughness={0.94} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Single-renderer 2-pass reduced-res WebGLRenderTarget separable Gaussian blur background
 * + razor-sharp foreground TORRENT P100 & Film Pallet with exclusive foreground raycasting & zoom.
 */
export function HeroComponentStage({
  selectedMaterial,
  explodeTarget,
  reducedMotion,
  isAnimating,
  snapshotVersion,
  onSelectMaterial,
  anchorsRef,
  onAnchorsFrame,
}: HeroComponentStageProps) {
  const { gl, size } = useThree();
  const showRoof = useVisualStore((s) => s.showRoof);
  const showAisles = useVisualStore((s) => s.showAisles);
  const lowQuality = useVisualStore((s) => s.lowQuality);
  const cameraRequest = useVisualStore((s) => s.cameraRequest);
  const clearCameraRequest = useVisualStore((s) => s.clearCameraRequest);
  const updatePerf = useVisualStore((s) => s.updatePerf);

  // Dedicated foreground scene, perspective camera, and fullscreen separable blur quad scene
  const heroScene = useMemo(() => new THREE.Scene(), []);
  const heroCamera = useMemo(() => {
    const cam = new THREE.PerspectiveCamera(31, 16 / 9, 0.1, 80);
    cam.position.set(0.28, 1.48, 8.75);
    cam.lookAt(0.18, -0.08, 0);
    return cam;
  }, []);

  const blurScene = useMemo(() => new THREE.Scene(), []);
  const blurCamera = useMemo(
    () => new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    [],
  );
  const blurMat = useMemo(() => createSeparableBlurMaterial(), []);
  const blurQuad = useMemo(() => {
    const g = new THREE.PlaneGeometry(2, 2);
    const m = new THREE.Mesh(g, blurMat);
    m.frustumCulled = false;
    return m;
  }, [blurMat]);

  useEffect(() => {
    blurScene.add(blurQuad);
    return () => {
      blurScene.remove(blurQuad);
      blurMat.uniforms.uTex.value = null;
      blurQuad.geometry.dispose();
      blurMat.dispose();
    };
  }, [blurScene, blurQuad, blurMat]);

  // 1-shot PMREM studio environment attached to heroScene; retain and dispose full WebGLRenderTarget
  useEffect(() => {
    const envRt = buildStudioEnvMap(gl);
    heroScene.environment = envRt.texture;
    return () => {
      heroScene.environment = null;
      envRt.dispose();
    };
  }, [gl, heroScene]);

  const shadowTex = useMemo(() => createContactShadowTexture(), []);
  useEffect(() => () => shadowTex.dispose(), [shadowTex]);

  // Reusable reduced-resolution WebGLRenderTargets for real separable Gaussian bokeh blur
  const targetsRef = useRef<{
    bg: THREE.WebGLRenderTarget;
    blur: THREE.WebGLRenderTarget;
    w: number;
    h: number;
  } | null>(null);

  const bgDirtyRef = useRef(true);
  const lastBgRenderMsRef = useRef(0);
  const bgMetricsRef = useRef({ draws: 0, triangles: 0 });
  const frameCountRef = useRef(0);
  const lastPerfSampleRef = useRef(performance.now());
  const zoomTweenRef = useRef<gsap.core.Tween | null>(null);

  // Compute aspect-safe base distance so narrow screens (1024px / 390px phone) never clip the hero pump or film roll
  const baseZ = useMemo(() => {
    const aspect = size.width / Math.max(1, size.height);
    if (aspect < 0.78) {
      return Math.max(20.5, 13.4 / Math.max(0.42, aspect));
    }
    if (aspect < 1.0) return 16.4;
    if (aspect < 1.42) return 11.9;
    if (aspect < 1.62) return 9.8;
    return 8.95;
  }, [size.width, size.height]);

  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    heroCamera.aspect = aspect;
    if (aspect < 0.78) {
      heroCamera.position.set(0.14, 1.42, baseZ);
      heroCamera.lookAt(0.08, -1.78, 0);
    } else {
      heroCamera.position.set(0.24, 1.56, baseZ);
      heroCamera.lookAt(0.14, -0.14, 0);
    }
    heroCamera.updateProjectionMatrix();

    const rw = Math.max(160, Math.round(size.width * BG_SCALE));
    const rh = Math.max(90, Math.round(size.height * BG_SCALE));
    if (targetsRef.current) {
      targetsRef.current.bg.setSize(rw, rh);
      targetsRef.current.blur.setSize(rw, rh);
      targetsRef.current.w = rw;
      targetsRef.current.h = rh;
    } else {
      const opts: THREE.RenderTargetOptions = {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
      };
      targetsRef.current = {
        bg: new THREE.WebGLRenderTarget(rw, rh, { ...opts, depthBuffer: true }),
        blur: new THREE.WebGLRenderTarget(rw, rh, { ...opts, depthBuffer: false }),
        w: rw,
        h: rh,
      };
    }
    bgDirtyRef.current = true;
  }, [size.width, size.height, baseZ, heroCamera]);

  useEffect(() => {
    return () => {
      targetsRef.current?.bg.dispose();
      targetsRef.current?.blur.dispose();
      targetsRef.current = null;
      zoomTweenRef.current?.kill();
    };
  }, []);

  // Mark background dirty when snapshot, layers, or quality change
  useEffect(() => {
    bgDirtyRef.current = true;
  }, [snapshotVersion, showRoof, showAisles, lowQuality]);

  // Handle foreground zoom (+ / - / Home) cleanly on heroCamera (never background factory)
  useEffect(() => {
    if (!cameraRequest) return;
    if (
      cameraRequest.kind !== "zoom-in" &&
      cameraRequest.kind !== "zoom-out" &&
      cameraRequest.kind !== "home"
    ) {
      return;
    }
    zoomTweenRef.current?.kill();
    const curZ = heroCamera.position.z;
    const nextZ =
      cameraRequest.kind === "home"
        ? baseZ
        : cameraRequest.kind === "zoom-in"
          ? THREE.MathUtils.clamp(curZ * 0.84, baseZ * 0.68, baseZ * 1.45)
          : THREE.MathUtils.clamp(curZ * 1.18, baseZ * 0.68, baseZ * 1.45);
    if (reducedMotion) {
      heroCamera.position.z = nextZ;
      heroCamera.lookAt(0.16, -0.06, 0);
    } else {
      zoomTweenRef.current = gsap.to(heroCamera.position, {
        z: nextZ,
        duration: 0.45,
        ease: "power2.out",
        onUpdate: () => heroCamera.lookAt(0.16, -0.06, 0),
      });
    }
    clearCameraRequest();
  }, [cameraRequest, baseZ, heroCamera, reducedMotion, clearCameraRequest]);

  // Exclusive foreground raycasting (mesh click & hover) + wheel zoom on heroCamera
  useEffect(() => {
    const dom = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const pickMaterial = (clientX: number, clientY: number): Material | null => {
      const rect = dom.getBoundingClientRect();
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, heroCamera);
      const hits = raycaster.intersectObjects(heroScene.children, true);
      for (const hit of hits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj) {
          const mat = obj.userData?.partMaterial as Material | undefined;
          if (mat) return mat;
          obj = obj.parent;
        }
      }
      return null;
    };

    const onClick = (e: MouseEvent) => {
      const mat = pickMaterial(e.clientX, e.clientY);
      if (mat) onSelectMaterial(mat);
    };

    const onMove = (e: PointerEvent) => {
      const mat = pickMaterial(e.clientX, e.clientY);
      dom.style.cursor = mat ? "pointer" : "default";
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const nextZ = THREE.MathUtils.clamp(
        heroCamera.position.z * (e.deltaY > 0 ? 1.07 : 0.93),
        baseZ * 0.68,
        baseZ * 1.45,
      );
      heroCamera.position.z = nextZ;
      heroCamera.lookAt(0.16, -0.06, 0);
    };

    dom.addEventListener("click", onClick);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      dom.style.cursor = "default";
      dom.removeEventListener("click", onClick);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("wheel", onWheel);
    };
  }, [gl, heroScene, heroCamera, baseZ, onSelectMaterial]);

  const pumpRootRef = useRef<THREE.Group>(null);
  const currentExplodeRef = useRef(explodeTarget);
  const projVec = useMemo(() => new THREE.Vector3(), []);
  const tmpWorld = useMemo(() => new THREE.Vector3(), []);
  const filmAnchorWorld = useMemo(() => new THREE.Vector3(1.25, -0.62, 1.05), []);
  const prevAnchorsRef = useRef<string>("");

  // Priority-1 custom single-renderer pipeline:
  // Eliminates R3F's hidden full-res factory render pass!
  useFrame(({ gl: renderer, scene: factoryScene, camera: factoryCam }) => {
    const targs = targetsRef.current;
    if (!targs) return;

    // 1. Animate hero sub-parts smoothly along coaxial/vertical assembly axes
    const e = reducedMotion
      ? explodeTarget
      : THREE.MathUtils.lerp(currentExplodeRef.current, explodeTarget, 0.22);
    currentExplodeRef.current =
      Math.abs(e - explodeTarget) < 0.001 ? explodeTarget : e;

    const root = pumpRootRef.current;
    if (root) {
      const setPos = (name: string, x: number, y: number, z: number) => {
        const obj = root.getObjectByName(name);
        if (obj) obj.position.set(x, y, z);
      };
      const ev = currentExplodeRef.current;
      setPos("base", 0.0, 0.0 - ev * 0.58, 0);
      setPos("volute", -0.46 - ev * 0.96, 0.54, 0);
      setPos("gasket", -0.33 - ev * 0.64, 0.54, 0);
      setPos("impeller", -0.26 - ev * 0.28, 0.54, 0);
      setPos("shaft", 0.02 + ev * 0.14, 0.54, 0);
      setPos("bearingA", -0.08 + ev * 0.08, 0.54, 0);
      setPos("bearingB", 0.04 + ev * 0.34, 0.54, 0);
      setPos("motor", 0.42 + ev * 0.68, 0.54, 0);

      root.updateMatrixWorld(true);

      const projectWorld = (world: THREE.Vector3) => {
        projVec.copy(world).project(heroCamera);
        return {
          x: Number((((projVec.x + 1) / 2) * 100).toFixed(2)),
          y: Number((((1 - projVec.y) / 2) * 100).toFixed(2)),
        };
      };

      const getChildAnchor = (name: string, ox: number, oy: number, oz: number) => {
        const obj = root.getObjectByName(name);
        if (!obj) return { x: 35, y: 50 };
        tmpWorld.set(ox, oy, oz);
        obj.localToWorld(tmpWorld);
        return projectWorld(tmpWorld);
      };

      const nextAnchors: ComponentAnchorMap = {
        paint: getChildAnchor("volute", -0.05, 0.28, 0.16),
        gasket: getChildAnchor("gasket", 0, 0.34, 0.04),
        bearingA: getChildAnchor("bearingA", 0, 0.19, 0.02),
        bearingB: getChildAnchor("bearingB", 0, 0.19, 0.02),
        steel: getChildAnchor("base", 0.08, 0.04, 0.34),
        film: projectWorld(filmAnchorWorld),
      };

      // Avoid rewriting DOM leader coordinates while stationary!
      const sig = `${nextAnchors.paint.x},${nextAnchors.paint.y}|${nextAnchors.gasket.x},${nextAnchors.gasket.y}|${nextAnchors.bearingA.x},${nextAnchors.bearingA.y}|${nextAnchors.bearingB.x},${nextAnchors.bearingB.y}|${nextAnchors.steel.x},${nextAnchors.steel.y}|${nextAnchors.film.x},${nextAnchors.film.y}`;
      if (sig !== prevAnchorsRef.current) {
        prevAnchorsRef.current = sig;
        anchorsRef.current = nextAnchors;
        onAnchorsFrame?.();
      }
    }

    // 2. Throttled reduced-resolution background factory + horizontal Gaussian blur pass
    const now = performance.now();
    const shouldUpdateBg =
      bgDirtyRef.current ||
      (isAnimating && !reducedMotion && now - lastBgRenderMsRef.current >= 120);

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    if (shouldUpdateBg) {
      bgDirtyRef.current = false;
      lastBgRenderMsRef.current = now;

      renderer.info.reset();
      renderer.setRenderTarget(targs.bg);
      renderer.clear(true, true, true);
      renderer.render(factoryScene, factoryCam);
      bgMetricsRef.current = {
        draws: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      };

      // Horizontal 9-tap Gaussian blur pass (bg -> blur)
      blurMat.uniforms.uTex.value = targs.bg.texture;
      blurMat.uniforms.uDir.value.set(1.85 / targs.w, 0);
      blurMat.uniforms.uApplyGrade.value = 0;
      renderer.setRenderTarget(targs.blur);
      renderer.clear(true, false, false);
      renderer.render(blurScene, blurCamera);
    }

    // 3. Final composite onto screen: vertical Gaussian blur + warm grade, then sharp heroScene!
    renderer.setRenderTarget(null);
    renderer.clear(true, true, true);

    blurMat.uniforms.uTex.value = targs.blur.texture;
    blurMat.uniforms.uDir.value.set(0, 1.85 / targs.h);
    blurMat.uniforms.uApplyGrade.value = 1;
    renderer.render(blurScene, blurCamera);

    renderer.clearDepth();
    renderer.info.reset();
    renderer.render(heroScene, heroCamera);
    const fgDraws = renderer.info.render.calls;
    const fgTris = renderer.info.render.triangles;

    renderer.autoClear = prevAutoClear;

    // 4. Sample honest steady FPS + separate foreground & background metrics
    frameCountRef.current += 1;
    const elapsed = now - lastPerfSampleRef.current;
    if (elapsed >= 500) {
      const fps = Math.round((frameCountRef.current * 1000) / elapsed);
      frameCountRef.current = 0;
      lastPerfSampleRef.current = now;
      const metrics = {
        fps,
        drawCalls: fgDraws + 1,
        triangles: fgTris,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
      updatePerf(metrics);
      const ctx = renderer.getContext();
      const dbg = ctx.getExtension("WEBGL_debug_renderer_info");
      window.__FORGE_PERF__ = {
        ...metrics,
        foregroundDrawCalls: fgDraws,
        foregroundTriangles: fgTris,
        backgroundDrawCalls: bgMetricsRef.current.draws,
        backgroundTriangles: bgMetricsRef.current.triangles,
        bgTargetSize: `${targs.w}x${targs.h}`,
        cameraZoom: Number(heroCamera.position.z.toFixed(2)),
        cameraPos: [
          Number(heroCamera.position.x.toFixed(2)),
          Number(heroCamera.position.y.toFixed(2)),
          Number(heroCamera.position.z.toFixed(2)),
        ],
        target: [0.16, -0.06, 0],
        webglRenderer: dbg
          ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
          : String(ctx.getParameter(ctx.RENDERER)),
        webglVendor: dbg
          ? String(ctx.getParameter(dbg.UNMASKED_VENDOR_WEBGL))
          : String(ctx.getParameter(ctx.VENDOR)),
      };
    }
  }, 1);

  return (
    <primitive object={heroScene} attach={attachForeground}>
      {/* Studio 3-point warm product lighting + PMREM reflections */}
      <hemisphereLight args={["#eef4ff", "#7a6953", 1.25]} />
      <ambientLight intensity={0.28} color="#fff7ec" />
      <directionalLight position={[-5.5, 8.5, 7.5]} intensity={2.45} color="#fff6e6" />
      <directionalLight position={[6.5, 5.2, -4.5]} intensity={2.15} color="#ffd08a" />
      <directionalLight position={[2.2, -2.5, 5.0]} intensity={0.72} color="#ffe3bd" />

      {/* Monumental foreground explodable TORRENT P100 angled to reveal suction inlet & 8 bolt holes */}
      <group
        ref={pumpRootRef}
        position={[-0.98, -0.05, 0.0]}
        rotation={[0.09, 0.72, -0.015]}
        scale={1.44}
      >
        <TorrentPump
          detail="hero"
          explode={explodeTarget}
          castShadow={false}
          highlightPart={selectedMaterial === "film" ? null : selectedMaterial}
        />
      </group>

      {/* Separate foreground consumable: glowing stretch film roll on wooden EUR pallet */}
      <HeroFilmPallet
        selected={selectedMaterial === "film"}
        shadowTex={shadowTex}
      />
    </primitive>
  );
}
