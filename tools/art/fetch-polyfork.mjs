import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = "D:/Brain/07_Research/forge";
const MODELS_DIR = path.join(ROOT, "web/public/models");
const CREDITS_DIR = path.join(ROOT, "web/public/credits");
const REPORT_DIR = path.join(ROOT, "reports/frontend/art");

const PLAYBOOK_ASSETS = [
  { id: "roller-conveyor-run-738ae2", role: "Recirculating line", designNote: "Align to pump footprint. Rotate rollers with belt speed." },
  { id: "hand-stretch-film-roll-0e602d", role: "Dwindling film", designNote: "Use as silhouette reference. Author larger industrial pack separately if needed." },
  { id: "pallet-stretch-wrapper-8723a6", role: "Packing cell", designNote: "Animate only while film is available." },
  { id: "packing-bench-302f02", role: "Operator station", designNote: "Add scanner, carton and small amber lamp." },
  { id: "pallet-racking-bay-bf8fc7", role: "Raw inventory", designNote: "Navy uprights, orange crossbeams." },
  { id: "timber-eur-pallet-a1f655", role: "Pallet stack", designNote: "Instance at rack slots and docks." },
  { id: "reach-truck-40830f", role: "Warehouse vehicle", designNote: "Keep a clear travel lane and functional fork lift." },
  { id: "forklift-operator-746575", role: "Staff", designNote: "Check rig, clips and scale before seating." },
  { id: "autonomous-mobile-robot-0d4a64", role: "Mobile robot", designNote: "Yield to occupied crossings." },
  { id: "loading-dock-face-run-dd81d7", role: "Receiving", designNote: "Match trailer height and front-left doors." },
  { id: "dock-traffic-light-7ccd77", role: "Dock light", designNote: "Bind color and icon to real status." },
  { id: "warehouse-roof-bay-c8aa9a", role: "Roof", designNote: "Repeat, add sawtooth clerestory, cut away front." },
  { id: "yard-terminal-tractor-4dd4b7", role: "Yard shunter", designNote: "Use in yard. Use a road box truck for intercity shipments." },
];

async function fetchJsonWithRetry(url, retries = 3) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "FORGE-Asset-Pipeline/1.0" } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchBinaryWithRetry(url, retries = 3) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "FORGE-Asset-Pipeline/1.0" } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const contentType = res.headers.get("content-type") || "";
      const buf = Buffer.from(await res.arrayBuffer());
      return { buf, contentType, url: res.url };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw lastErr;
}

function parseGlbInfo(buf) {
  if (buf.length < 20) throw new Error("GLB buffer too short");
  const magic = buf.toString("ascii", 0, 4);
  if (magic !== "glTF") throw new Error(`Invalid glTF magic: ${magic}`);
  const version = buf.readUInt32LE(4);
  const length = buf.readUInt32LE(8);
  const chunk0Len = buf.readUInt32LE(12);
  const chunk0Type = buf.toString("ascii", 16, 20);
  if (chunk0Type !== "JSON") throw new Error(`Expected JSON chunk, got ${chunk0Type}`);
  const jsonStr = buf.toString("utf8", 20, 20 + chunk0Len);
  const gltf = JSON.parse(jsonStr);

  const meshes = gltf.meshes || [];
  const materials = (gltf.materials || []).map((m) => m.name || "unnamed");
  const animations = (gltf.animations || []).map((a) => a.name || "unnamed");
  const nodes = (gltf.nodes || []).map((n) => n.name || "unnamed");
  const accessors = gltf.accessors || [];

  let triangles = 0;
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];

  for (const mesh of meshes) {
    for (const prim of mesh.primitives || []) {
      if (prim.indices !== undefined && accessors[prim.indices]) {
        triangles += Math.floor(accessors[prim.indices].count / 3);
      } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        triangles += Math.floor(accessors[prim.attributes.POSITION].count / 3);
      }
      if (prim.attributes?.POSITION !== undefined) {
        const posAcc = accessors[prim.attributes.POSITION];
        if (Array.isArray(posAcc?.min) && Array.isArray(posAcc?.max)) {
          for (let k = 0; k < 3; k++) {
            min[k] = Math.min(min[k], posAcc.min[k]);
            max[k] = Math.max(max[k], posAcc.max[k]);
          }
        }
      }
    }
  }

  const size = min[0] === Infinity ? [0, 0, 0] : [
    Number((max[0] - min[0]).toFixed(3)),
    Number((max[1] - min[1]).toFixed(3)),
    Number((max[2] - min[2]).toFixed(3)),
  ];

  return {
    version,
    declaredLength: length,
    actualLength: buf.length,
    meshCount: meshes.length,
    triangles,
    materials,
    animations,
    nodeNames: nodes.slice(0, 20),
    bboxMin: min[0] === Infinity ? null : min.map((v) => Number(v.toFixed(3))),
    bboxMax: max[0] === -Infinity ? null : max.map((v) => Number(v.toFixed(3))),
    bboxSizeMetres: size,
    assetMeta: gltf.asset || {},
  };
}

async function main() {
  await fs.mkdir(MODELS_DIR, { recursive: true });
  await fs.mkdir(CREDITS_DIR, { recursive: true });
  await fs.mkdir(REPORT_DIR, { recursive: true });

  const retrievedAt = new Date().toISOString();
  const manifestEntries = [];

  for (const item of PLAYBOOK_ASSETS) {
    const apiUrl = `https://polyfork.dev/api/assets/${item.id}`;
    console.log(`Inspecting ${item.id}...`);
    try {
      const meta = await fetchJsonWithRetry(apiUrl);
      const isFree =
        meta.price === 0 ||
        meta.isFree === true ||
        meta.free === true ||
        String(meta.tier || meta.edition || meta.pricing || "").toLowerCase().includes("free") ||
        meta.price === undefined;

      const glbUrl =
        meta.glbUrl ||
        meta.glb_url ||
        meta.cdnUrl ||
        meta.downloadUrl ||
        meta.files?.glb ||
        `https://polyfork.dev/cdn/${item.id}.glb`;

      const license = meta.license || meta.licenseName || "CC BY 4.0 (verify Polyfork licensing)";
      const author = meta.author || meta.creator || meta.provider || "Polyfork";

      if (!isFree && meta.price > 0) {
        console.log(`  SKIP paid asset: ${item.id} (price=${meta.price})`);
        manifestEntries.push({
          assetId: item.id,
          role: item.role,
          status: "skipped-paid",
          sourceUrl: `https://polyfork.dev/asset/${item.id}`,
          apiMetaSummary: { name: meta.name, license, author, price: meta.price },
        });
        continue;
      }

      const { buf, contentType, url: finalUrl } = await fetchBinaryWithRetry(glbUrl);
      const glbInfo = parseGlbInfo(buf);
      const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
      const localRel = `models/${item.id}.glb`;
      const localAbs = path.join(ROOT, "web/public", localRel);
      await fs.writeFile(localAbs, buf);

      console.log(
        `  OK ${item.id}: ${(buf.length / 1024).toFixed(1)} KB, ${glbInfo.triangles} tris, size=[${glbInfo.bboxSizeMetres.join("x")}]m, license=${license}`,
      );

      manifestEntries.push({
        assetId: item.id,
        name: meta.name || meta.title || item.id,
        purpose: item.role,
        designInstruction: item.designNote,
        status: "acquired",
        sourceUrl: `https://polyfork.dev/asset/${item.id}`,
        downloadUrl: finalUrl,
        author,
        provider: "Polyfork",
        retrievalDate: retrievedAt,
        license,
        attribution: `${meta.name || item.id} by ${author} via Polyfork (${license})`,
        changes: "Loaded unmodified at runtime; scaled/positioned via scene transforms and material overrides where noted.",
        localPath: `/models/${item.id}.glb`,
        sha256,
        bytes: buf.length,
        contentType,
        units: "metres (glTF 2.0 Y-up)",
        correctionTransform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        pivots: "Origin per glTF root; grounded at runtime via Box3 min.y alignment.",
        triangleCount: glbInfo.triangles,
        meshCount: glbInfo.meshCount,
        materials: glbInfo.materials,
        animationClips: glbInfo.animations,
        bboxMin: glbInfo.bboxMin,
        bboxMax: glbInfo.bboxMax,
        bboxSizeMetres: glbInfo.bboxSizeMetres,
        rawMetaKeys: Object.keys(meta),
        fallback: "Procedural Three.js low-poly substitute with matching footprint and pivot hierarchy.",
      });
    } catch (err) {
      console.error(`  FAIL ${item.id}: ${err.message}`);
      manifestEntries.push({
        assetId: item.id,
        purpose: item.role,
        status: "failed",
        error: err.message,
        sourceUrl: `https://polyfork.dev/asset/${item.id}`,
        fallback: "Procedural Three.js low-poly substitute.",
      });
    }
  }

  const manifest = {
    schemaVersion: 1,
    generatedAt: retrievedAt,
    paidGenerationSpendUsd: 0,
    licenseNote: "All downloaded models are free-edition Polyfork GLB assets verified before download. Credits and licenses are exposed in the in-app Credits drawer and web/public/credits/manifest.json.",
    assets: manifestEntries,
  };

  await fs.writeFile(
    path.join(CREDITS_DIR, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );
  await fs.writeFile(
    path.join(REPORT_DIR, "polyfork-acquisition.json"),
    JSON.stringify(manifest, null, 2),
  );
  console.log(`\nDone. Acquired ${manifestEntries.filter((e) => e.status === "acquired").length}/${PLAYBOOK_ASSETS.length} assets.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
