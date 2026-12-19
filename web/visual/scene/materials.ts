import * as THREE from "three";

/**
 * Generates a refined cool-warm satin factory concrete floor texture with expansion joints.
 */
export function createConcreteFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#c0beb9";
  ctx.fillRect(0, 0, size, size);

  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1 + rand() * 3.5;
    const v = Math.floor(182 + (rand() - 0.5) * 22);
    ctx.fillStyle = `rgba(${v}, ${v - 1}, ${v - 4}, 0.14)`;
    ctx.fillRect(x, y, r, r);
  }

  ctx.strokeStyle = "rgba(80, 82, 86, 0.25)";
  ctx.lineWidth = 2;
  const step = size / 4;
  for (let i = 0; i <= 4; i++) {
    const p = i * step;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates crisp architectural /// FORGE facade wall sign texture.
 */
export function createForgeWallSignTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = "#ff7900";
  const barW = 34;
  const slant = 42;
  const baseX = 72;
  const topY = 54;
  const botY = 200;
  for (let i = 0; i < 3; i++) {
    const x = baseX + i * 52;
    ctx.beginPath();
    ctx.moveTo(x + slant, topY);
    ctx.lineTo(x + slant + barW, topY);
    ctx.lineTo(x + barW, botY);
    ctx.lineTo(x, botY);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = "#22252b";
  ctx.font = '800 146px "Inter Variable", "Inter", system-ui, sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText("FORGE", 282, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates radial warm amber glow ring texture for the Packaging beacon floor highlight.
 */
export function createBeaconRingTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const c = size / 2;
  const grad = ctx.createRadialGradient(c, c, c * 0.42, c, c, c * 0.98);
  grad.addColorStop(0, "rgba(255, 182, 41, 0.0)");
  grad.addColorStop(0.58, "rgba(255, 182, 41, 0.14)");
  grad.addColorStop(0.76, "rgba(255, 198, 72, 0.92)");
  grad.addColorStop(0.84, "rgba(255, 224, 130, 1.0)");
  grad.addColorStop(0.92, "rgba(255, 168, 30, 0.45)");
  grad.addColorStop(1, "rgba(255, 168, 30, 0.0)");

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates soft grounded contact shadow blob texture for vehicles, racks, workers, and trees.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;
  const grad = ctx.createRadialGradient(c, c, c * 0.12, c, c, c * 0.95);
  grad.addColorStop(0, "rgba(20, 22, 26, 0.42)");
  grad.addColorStop(0.55, "rgba(20, 22, 26, 0.2)");
  grad.addColorStop(1, "rgba(20, 22, 26, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

/**
 * Generates yellow-and-black diagonal industrial hazard warning stripe texture.
 */
export function createHazardStripeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f2be1a";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#22252b";
  for (let i = -size; i < size * 2; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 15, 0);
    ctx.lineTo(i + 15 - size, size);
    ctx.lineTo(i - size, size);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates warm dappled meadow grass texture for the diorama exterior.
 */
export function createGrassTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#8aa542";
  ctx.fillRect(0, 0, size, size);

  let seed = 7331;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 8 + rand() * 28;
    const warm = rand() > 0.5;
    ctx.fillStyle = warm
      ? "rgba(166, 189, 76, 0.14)"
      : "rgba(96, 126, 38, 0.12)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates warm charcoal asphalt road texture.
 */
export function createRoadAsphaltTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#484b52";
  ctx.fillRect(0, 0, size, size);

  let seed = 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 2400; i++) {
    const v = Math.floor(66 + (rand() - 0.5) * 18);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 6},0.28)`;
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
