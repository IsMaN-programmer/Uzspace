import { defineConfig } from "vite";

export default defineConfig({
  root: "src/web",
  base: "./",
  esbuild: { jsx: "automatic" },
  worker: { format: "es" },
  build: { outDir: "../../dist/web", emptyOutDir: true },
});
