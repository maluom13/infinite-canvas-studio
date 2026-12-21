import { request } from "node:http";
import type { Plugin } from "vite";

/** 固定本机 Magpie 网关，仅允许画布同源读取模型和发起文字对话。 */
export function magpieBridge(): Plugin {
    return { name: "local-magpie", configureServer(server) {
        server.middlewares.use((req, res, next) => {
            if (!req.url?.startsWith("/local-magpie/")) return next();
            const host = req.headers.host || "";
            if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host) || req.headers["x-canvas-local"] !== "1" ||
                (req.headers.origin && req.headers.origin !== "http://" + host) || req.headers["sec-fetch-site"] === "cross-site") {
                res.writeHead(403).end();
                return;
            }
            const path = req.url.slice("/local-magpie".length);
            if (!(req.method === "GET" && path === "/v1/models") && !(req.method === "POST" && path === "/v1/chat/completions" &&
                req.headers["content-type"] === "application/json")) {
                res.writeHead(404).end();
                return;
            }
            res.setHeader("Cache-Control", "no-store");
            res.setHeader("Content-Type", "application/json");
            const upstream = request({
                hostname: "127.0.0.1", port: 3425, path, method: req.method,
                headers: { authorization: "Bearer magpie", "content-type": "application/json" },
            }, (reply) => {
                res.statusCode = reply.statusCode || 502;
                reply.on("error", () => res.destroy());
                reply.pipe(res);
            });
            upstream.on("error", () => {
                if (!res.headersSent) res.writeHead(502).end(JSON.stringify({ error: "Magpie unavailable" }));
                else res.destroy();
            });
            res.on("close", () => upstream.destroy());
            req.pipe(upstream);
        });
    } };
}
