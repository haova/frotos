import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

const ORT_DIST_DIR = resolve(process.cwd(), "node_modules/onnxruntime-web/dist");
const LOCAL_MODELS_DIR = resolve(process.cwd(), "models");
const YUNET_FILENAME = "face_detection_yunet_2023mar.onnx";

function serveStaticDir(middlewares, prefix, dir, defaultMime) {
    middlewares.use((req, res, next) => {
        const rawUrl = req.url || "";
        const urlPath = rawUrl.split("?")[0];
        if (!urlPath.startsWith(prefix)) return next();

        const rel = decodeURIComponent(urlPath.slice(prefix.length));
        if (!rel || rel.includes("..") || rel.includes("/") || rel.includes("\\")) {
            res.statusCode = 404;
            res.end("Not found");
            return;
        }

        const filePath = join(dir, rel);
        if (!existsSync(filePath)) {
            res.statusCode = 404;
            res.end("Not found");
            return;
        }

        const stat = statSync(filePath);
        if (!stat.isFile()) {
            res.statusCode = 404;
            res.end("Not found");
            return;
        }

        const ext = extname(filePath).toLowerCase();
        const contentType =
            ext === ".wasm" ? "application/wasm"
                : ext === ".mjs" || ext === ".js" ? "text/javascript"
                    : defaultMime;
        res.setHeader("Content-Type", contentType);
        res.setHeader("Content-Length", String(stat.size));
        res.setHeader("Cache-Control", "public, max-age=86400");
        createReadStream(filePath).pipe(res);
    });
}

function ortAssetsPlugin() {
    return {
        name: "frotos-ort-assets",
        configureServer(server) {
            serveStaticDir(server.middlewares, "/ort/", ORT_DIST_DIR, "application/octet-stream");
        },
        writeBundle(options) {
            const outDir = options.dir ? resolve(options.dir) : resolve(process.cwd(), "dist");
            const targetDir = join(outDir, "ort");
            if (!existsSync(ORT_DIST_DIR)) return;
            mkdirSync(targetDir, { recursive: true });
            for (const entry of readdirSync(ORT_DIST_DIR)) {
                if (/^ort-wasm.*\.(wasm|mjs)$/.test(entry)) {
                    copyFileSync(join(ORT_DIST_DIR, entry), join(targetDir, entry));
                }
            }
        }
    };
}

function localModelsPlugin() {
    return {
        name: "frotos-local-models",
        configureServer(server) {
            serveStaticDir(server.middlewares, "/models/", LOCAL_MODELS_DIR, "application/octet-stream");
        },
        writeBundle(options) {
            const src = join(LOCAL_MODELS_DIR, YUNET_FILENAME);
            if (!existsSync(src)) return;
            const outDir = options.dir ? resolve(options.dir) : resolve(process.cwd(), "dist");
            const targetDir = join(outDir, "models");
            mkdirSync(targetDir, { recursive: true });
            copyFileSync(src, join(targetDir, YUNET_FILENAME));
        }
    };
}

export default defineConfig({
    plugins: [vue(), ortAssetsPlugin(), localModelsPlugin()],
    optimizeDeps: {
        exclude: ["onnxruntime-web"]
    },
    worker: {
        format: "es"
    },
    server: {
        port: 5173
    },
    preview: {
        port: 4173
    }
});
