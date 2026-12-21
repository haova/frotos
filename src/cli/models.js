import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOCAL_MODELS_DIR = resolve(__dirname, "..", "..", "models");

export const MODEL_REGISTRY = {
    yunet: {
        filename: "face_detection_yunet_2023mar.onnx",
        url: "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
        sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    },
};

export function getModelsDir() {
    if (process.env.FROTOS_MODELS_DIR) return process.env.FROTOS_MODELS_DIR;
    if (process.platform === "win32") {
        return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "frotos", "models");
    }
    return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "frotos", "models");
}

function sha256Hex(buffer) {
    return createHash("sha256").update(buffer).digest("hex");
}

export async function ensureModel(name, customPath) {
    if (customPath) {
        if (!existsSync(customPath)) {
            throw new Error(`Model file not found at ${customPath}.`);
        }
        return customPath;
    }

    const entry = MODEL_REGISTRY[name];
    if (!entry) {
        throw new Error(`Unknown model "${name}".`);
    }

    const localPath = join(LOCAL_MODELS_DIR, entry.filename);
    if (existsSync(localPath)) return localPath;

    const cacheDir = getModelsDir();
    const cachedPath = join(cacheDir, entry.filename);
    if (existsSync(cachedPath)) return cachedPath;

    await mkdir(cacheDir, { recursive: true });
    console.error(`Downloading model "${name}" to ${cachedPath}...`);

    const res = await fetch(entry.url);
    if (!res.ok) {
        throw new Error(`Failed to download model "${name}" (${res.status} ${res.statusText}).`);
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    if (entry.sha256) {
        const digest = sha256Hex(buffer);
        if (digest !== entry.sha256) {
            throw new Error(`Checksum mismatch for model "${name}": expected ${entry.sha256}, got ${digest}.`);
        }
    }

    const tmpPath = `${cachedPath}.tmp`;
    await writeFile(tmpPath, buffer);
    await rename(tmpPath, cachedPath);
    return cachedPath;
}
