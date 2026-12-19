import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { offlineBundle } from "./tools/offline";

const apiProxy = {
  "/api/v1": {
    target: `http://127.0.0.1:${process.env.FORGE_PORT ?? "8000"}`,
    ws: true,
  },
};

export default defineConfig({
  root: "web",
  plugins: [react(), offlineBundle()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
    fs: { allow: [fileURLToPath(new URL(".", import.meta.url))] },
  },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true, proxy: apiProxy },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("node_modules/three/")) return "three";
          if (id.includes("node_modules/@react-three/drei/")) return "drei";
          if (id.includes("node_modules/@react-three/fiber/")) return "fiber";
          if (id.includes("node_modules/gsap/")) return "gsap";
          if (id.includes("node_modules/lucide-react/")) return "lucide";
          if (id.includes("node_modules/zod/")) return "zod";
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "react";
          }
          return undefined;
        },
      },
    },
  },
});
