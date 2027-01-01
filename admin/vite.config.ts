import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const configDir = path.dirname(fileURLToPath(import.meta.url));

function getCommitSha(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "unknown";
  }
}

function generateBuildId(commitSha: string): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const hh = String(now.getUTCHours()).padStart(2, "0");
  const min = String(now.getUTCMinutes()).padStart(2, "0");
  const shortSha = commitSha && commitSha !== "unknown" ? commitSha.slice(0, 7) : "dev";
  return `${yyyy}${mm}${dd}-${hh}${min}-${shortSha}`;
}

let appVersion = "1.0.0";
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(configDir, "package.json"), "utf-8"));
  if (pkg.version) appVersion = pkg.version;
} catch {
  // ignore
}

const commitSha = getCommitSha();
const buildInfo = {
  buildId: generateBuildId(commitSha),
  commit: commitSha,
  appVersion,
  protocolVersion: 1,
  deploymentTime: new Date().toISOString(),
};

function versionManifestPlugin(): Plugin {
  return {
    name: "admin-version-manifest",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify(buildInfo, null, 2),
      });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url && (req.url === "/version.json" || req.url.startsWith("/version.json?"))) {
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          res.setHeader("Pragma", "no-cache");
          res.setHeader("Expires", "0");
          res.end(JSON.stringify(buildInfo, null, 2));
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  define: {
    __APP_BUILD_INFO__: JSON.stringify(buildInfo),
  },
  plugins: [react(), versionManifestPlugin()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    allowedHosts: ["localhost", "127.0.0.1"],
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
