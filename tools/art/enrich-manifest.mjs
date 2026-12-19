import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const MANIFEST_PATH = path.join(ROOT, "web/public/credits/manifest.json");
const CREDITS_MD = path.join(ROOT, "web/public/credits/CREDITS.md");
const REPORT_MANIFEST = path.join(ROOT, "reports/frontend/art/asset-manifest.json");

async function main() {
  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, "utf8"));
  for (const entry of manifest.assets) {
    if (entry.status !== "acquired") continue;
    const res = await fetch(`https://polyfork.dev/api/assets/${entry.assetId}`, {
      headers: { Accept: "application/json", "User-Agent": "FORGE-Asset-Pipeline/1.0" },
    });
    if (!res.ok) continue;
    const meta = await res.json();
    entry.name = meta.name || meta.title || entry.name;
    entry.credit = meta.credit || entry.attribution;
    entry.attribution = meta.credit || entry.attribution;
    entry.licenseShort = "CC BY 4.0 (Polyfork Low-Poly GLB)";
    entry.licenseUrl = "https://polyfork.dev/licensing";
    entry.kit = meta.kit || "warehouse-and-logistics-activity-f7e79d";
    entry.edition = meta.edition || "free-low-poly";
    delete entry.rawMetaKeys;
  }

  // Document original procedural hero assemblies alongside Polyfork GLBs
  manifest.proceduralAssets = [
    {
      assetId: "proc-torrent-p100-pump",
      name: "TORRENT P100 Centrifugal Water Pump (Named Explodable Assembly)",
      purpose: "Hero pump on assembly conveyor and exploded component inspection (01, 02, 05)",
      author: "FORGE Visual Worker (Procedural Three.js)",
      license: "Project original (MIT / FORGE workspace)",
      hierarchy: ["root", "base", "volute", "gasket", "impeller", "shaft", "bearingA", "bearingB", "motor", "motorCover"],
      units: "metres (scaled 1.55m length on conveyor, 1:1 exploded in component view)",
      notes: "Exact lathe/extrude orange flanged volute with 8 bolt holes, ribbed graphite motor with terminal box, coaxial bearings, impeller, black steel base.",
    },
    {
      assetId: "proc-factory-shell-cutaway",
      name: "FORGE 36x24m Sawtooth Cutaway Factory Building",
      purpose: "Main factory architecture matching 01-factory.png & reusable in 03/04/05",
      author: "FORGE Visual Worker (Procedural Three.js)",
      license: "Project original",
      dimensionsMetres: [36, 10.5, 24],
      notes: "6-bay white sawtooth northlight roof with glazing, #FF7900 safety-orange roof fascia and dock canopies, front-left loading doors, cutaway front-right walls, crisp /// FORGE architectural wall sign, concrete floor with safety aisle markings.",
    },
    {
      assetId: "proc-six-axis-robot-arm",
      name: "Orange Articulated 6-Axis Assembly Robot Arm",
      purpose: "Dual assembly robots along conveyor line (01, 05)",
      author: "FORGE Visual Worker (Procedural Three.js)",
      license: "Project original",
      pivots: ["baseTurret (Y)", "shoulderJoint (Z)", "elbowJoint (Z)", "wristJoint (Z)", "gripperClaws"],
      notes: "Joint-limited kinematic animation synchronized with conveyor cycles; halts when blocked.",
    },
    {
      assetId: "proc-industrial-film-rolls",
      name: "Industrial Packaging Film Rolls on Timber Pallets",
      purpose: "Visible dwindling film stock next to packaging station (01, 02, 05)",
      author: "FORGE Visual Worker (Procedural Three.js)",
      license: "Project original",
      notes: "Translucent pearl-white wound film cylinders with cardboard cores on pallets; visible roll count reflects live film inventory.",
    },
    {
      assetId: "proc-box-truck-forge",
      name: "Orange Rigid Cargo Box Truck",
      purpose: "Loading dock freight truck (01) and regional route freight (03, 04, 05)",
      author: "FORGE Visual Worker (Procedural Three.js)",
      license: "Project original",
      notes: "Two-axle cab + ribbed orange box trailer with rotating wheel groups, positioned flush with front-left dock bay.",
    },
    {
      assetId: "proc-forklift-counterbalance",
      name: "Yellow Counterbalance Forklift with Pallet Load",
      purpose: "Active foreground warehouse transport (01, 05)",
      author: "FORGE Visual Worker (Procedural Three.js)",
      license: "Project original",
      notes: "Supplements Polyfork reach-truck with classic yellow safety-cage counterbalance forklift carrying shrink-wrapped cartons.",
    },
    {
      assetId: "proc-faceted-site-landscape",
      name: "Low-Poly Faceted Trees, Shrubs, Asphalt Road & Crosswalk",
      purpose: "Warm diorama perimeter around factory yard (01) and regional terrain motif (03, 04)",
      author: "FORGE Visual Worker (Procedural Three.js)",
      license: "Project original",
      notes: "Instanced faceted icosahedron foliage canopies in warm golden-olive greens, asphalt loop with crosswalk stripes and directional arrows.",
    },
  ];

  await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  await fs.writeFile(REPORT_MANIFEST, JSON.stringify(manifest, null, 2));

  const lines = [
    "# FORGE 3D Asset Credits & Licenses",
    "",
    `Generated: ${manifest.generatedAt}`,
    `Paid generation spend: $0.00 USD (zero paid API calls)`,
    "",
    "## Polyfork Low-Poly GLB Assets (CC BY 4.0)",
    "",
    "All external 3D mesh files are free-edition GLB assets retrieved from [Polyfork](https://polyfork.dev/) under the CC BY 4.0 mesh license ([licensing](https://polyfork.dev/licensing)).",
    "",
    "| Asset ID | Role | Triangles | Dimensions (m) | Credit |",
    "|---|---|---:|---|---|",
  ];
  for (const a of manifest.assets) {
    if (a.status !== "acquired") continue;
    lines.push(
      `| \`${a.assetId}\` | ${a.purpose} | ${a.triangleCount} | ${a.bboxSizeMetres.join(" × ")} | ${a.credit} |`,
    );
  }
  lines.push(
    "",
    "## Fonts",
    "- **Inter Variable** (`@fontsource-variable/inter`): SIL Open Font License 1.1 (`/Inter-LICENSE.txt`).",
    "",
    "## Procedural Three.js Assemblies",
    "Original parametric geometries authored in TypeScript/Three.js under `web/visual/scene/` for exact mechanical fits, exploded component axes, and architectural cutaway.",
    "",
  );
  await fs.writeFile(CREDITS_MD, lines.join("\n"));
  console.log("Enriched manifest and wrote CREDITS.md");
  for (const a of manifest.assets) {
    console.log(`- ${a.assetId}: credit="${a.credit}" | tris=${a.triangleCount} | size=${a.bboxSizeMetres?.join("x")}m | anims=${a.animationClips?.length || 0}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
