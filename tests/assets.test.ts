import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import manifest from "../web/public/credits/manifest.json";
it("ships local attributed free GLB meshes matching the measured manifest", () => {
  const publicDir = resolve("web/public");
  const local = readdirSync(resolve(publicDir, "models"))
    .filter((f) => f.endsWith(".glb"))
    .sort();
  const credits = readFileSync(
    resolve(publicDir, "credits/CREDITS.md"),
    "utf8",
  );
  expect(manifest.paidGenerationSpendUsd).toBe(0);
  expect(manifest.assets.length).toBeGreaterThanOrEqual(13);
  expect(manifest.assets.map((a) => a.assetId + ".glb").sort()).toEqual(local);
  for (const a of manifest.assets) {
    expect(a.localPath).toBe("/models/" + a.assetId + ".glb");
    const data = readFileSync(publicDir + a.localPath);
    expect(data.readUInt32LE(0)).toBe(0x46546c67);
    expect(data.readUInt32LE(4)).toBe(2);
    expect(data.readUInt32LE(8)).toBe(data.byteLength);
    expect(createHash("sha256").update(data).digest("hex")).toBe(a.sha256);
    expect(a.attribution).toContain("CC BY 4.0");
    expect(credits).toContain(a.sourceUrl);
    expect(a.bboxSizeMetres.every((n) => Number.isFinite(n) && n > 0)).toBe(
      true,
    );
    const gltf = JSON.parse(
      data.toString("utf8", 20, 20 + data.readUInt32LE(12)),
    );
    expect(gltf.meshes.length).toBeGreaterThan(0);
    expect(gltf.buffers.every((b: { uri?: string }) => !b.uri)).toBe(true);
    expect(a.triangleCount).toBeGreaterThan(0);
  }
});
