import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;
const isAdminUiEnabled = process.env.VITE_ADMIN_BUILD === "1";

export default defineConfig({
  plugins: [react()],
  define: {
    __IS_ADMIN_UI_ENABLED__: JSON.stringify(isAdminUiEnabled),
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    target: ["es2022", "chrome105", "safari15"],
    minify: "esbuild",
    sourcemap: false,
  },
});
