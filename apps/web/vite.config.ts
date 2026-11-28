import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, "../.."), "TALENTOR_DEV_WEB_");
  const hosted = URL.parse(env.TALENTOR_DEV_WEB_BACKEND_ORIGIN ?? "");
  const backend = hosted?.protocol === "https:" && hosted.hostname.endsWith(".langgraph.app")
    ? hosted.origin : "http://127.0.0.1:" + (process.env.VITE_API_PORT || 4100);
  return {
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: { "/api": { target: backend, changeOrigin: true } },
  },
  preview: { port: 5173 },
  };
});
