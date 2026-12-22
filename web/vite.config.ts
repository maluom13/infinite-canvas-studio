import { relayAccountBridge } from "./local/relay-account";
import { magpieBridge } from "./local/magpie-bridge";
import { creatorAccounts } from "./local/creator-accounts";
import { publicationAccountBridge } from "./local/publication-account-bridge";
import { publicationCopyBridge } from "./local/publication-copy-bridge";
import { doubaoBridge } from "./local/doubao-bridge";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { parseChangelog } from "./src/lib/release";
import { museBridge } from "./local/muse-bridge";
import { muse2apiBridge } from "./local/muse2api-bridge";
import { localAgentConnection } from "./local/agent-connection";
import { codexLogin } from "./local/codex-login";
import { depthBridge } from "./local/depth-bridge";
import { flowBridge } from "./local/flow-bridge";
import { flowMusicBridge } from "./local/flow-music-bridge";
import { bgmBridge } from "./local/bgm-bridge";
import { grokBridge } from "./local/grok-bridge";
import { asrBridge } from "./local/asr-bridge";
import { ttsBridge } from "./local/tts-bridge";
import { guanmoBridge } from "./local/guanmo-bridge";
import { videoStoryBridge } from "./local/video-story-bridge";
import { canvasClassifyBridge } from "./local/canvas-classify-bridge";
import { remakeBridge } from "./local/remake-bridge";
import { stitchBridge } from "./local/stitch-bridge";
import { subtitleBridge } from "./local/subtitle-bridge";
import { usageBridge } from "./local/usage-bridge";
import { updateBridge } from "./local/update-bridge";

const webDir = dirname(fileURLToPath(import.meta.url));
const localVersion = readFileSync(resolve(webDir, "../VERSION"), "utf8").trim() || "dev";
const localChangelog = readFileSync(resolve(webDir, "../CHANGELOG.md"), "utf8");

// Expose /plugins/index.json with local plugin files from public/plugins.
// The frontend can discover and list them when enabled; development reads the directory live, while builds emit a static registry.
function localPluginsManifest(): Plugin {
    const pluginsDir = resolve(webDir, "public/plugins");
    const listLocalPlugins = () => {
        try {
            return readdirSync(pluginsDir)
                .filter((file) => file.endsWith(".js"))
                .sort()
                .map((file) => `/plugins/${file}`);
        } catch {
            return [];
        }
    };
    return {
        name: "local-plugins-manifest",
        configureServer(server) {
            server.middlewares.use("/plugins/index.json", (_req, res) => {
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(listLocalPlugins()));
            });
        },
        generateBundle() {
            this.emitFile({ type: "asset", fileName: "plugins/index.json", source: JSON.stringify(listLocalPlugins()) });
        },
    };
}

export default defineConfig({
    base: process.env.VITE_BASE || "/",
    plugins: [react(), localPluginsManifest(), museBridge(), muse2apiBridge(), localAgentConnection(), magpieBridge(), relayAccountBridge(), codexLogin(), depthBridge(), flowBridge(), grokBridge(), asrBridge(), ttsBridge(), guanmoBridge(), videoStoryBridge(), canvasClassifyBridge(), remakeBridge(), stitchBridge(), subtitleBridge(), publicationCopyBridge(), creatorAccounts(), publicationAccountBridge(), doubaoBridge(), usageBridge(), updateBridge(), flowMusicBridge(), bgmBridge()],
    resolve: {
        alias: {
            "@": resolve(webDir, "src"),
        },
    },
    define: {
        __APP_VERSION__: JSON.stringify(localVersion),
        __APP_RELEASES__: JSON.stringify(parseChangelog(localChangelog)),
    },
});
