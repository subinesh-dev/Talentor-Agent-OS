import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, "../.."), ["TALENTOR_DEV_WEB_", "GEMINI_"]);
  const hosted = URL.parse(env.TALENTOR_DEV_WEB_BACKEND_ORIGIN ?? "");
  const backend = hosted?.protocol === "https:" && hosted.hostname.endsWith(".langgraph.app")
    ? hosted.origin : "http://127.0.0.1:" + (process.env.VITE_API_PORT || 4100);
  return {
  plugins: [react(), tailwindcss(), {
    name: "talentor-local-pitch-mail",
    async configureServer(server) {
      const credentialFile = env.TALENTOR_DEV_WEB_PITCH_MAIL_CREDENTIAL_FILE;
      const owner = env.TALENTOR_DEV_WEB_PITCH_MAIL_OWNER_EMAIL;
      // The same localhost-only Gmail bridge works with either the hosted
      // development API or the local API. Previously it was mounted only for
      // LangGraph URLs, leaving local Pitch mail permanently read-only.
      const mailBackend = hosted && hosted.hostname.endsWith(".langgraph.app") && hosted.protocol === "https:"
        ? hosted
        : new URL(backend);
      if (!credentialFile || !owner) return;
      server.config.logger.info(`[pitch-mail] local send bridge enabled for ${mailBackend.origin}`);
      if (env.GEMINI_API_KEY) process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
      if (env.GEMINI_MODEL) process.env.GEMINI_MODEL = env.GEMINI_MODEL;
      const { createLocalPitchMail } = await import("../api/src/local-pitch-mail.js");
      const mail = createLocalPitchMail(mailBackend, credentialFile, owner, env.TALENTOR_DEV_WEB_PITCH_MAIL_SEND === "true");
      server.middlewares.use((req, res, next) => {
        if (/^\/api\/pitch\/contacts\/[^/?]+\/mail(?:\/(?:subjects|draft))?(?:\?|$)/.test(req.url ?? "")) mail(req, res);
        else next();
      });
    },
  }],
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
