export const YUNET_MODEL_INFO = {
    name: "yunet",
    filename: "face_detection_yunet_2023mar.onnx",
    sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    sizeBytes: 232589
};

const MODEL_DB_NAME = "frotos-models-db";
const MODEL_STORE_NAME = "models";

function getBaseUrl() {
    if (typeof import.meta !== "undefined" && import.meta.env?.BASE_URL) {
        return import.meta.env.BASE_URL;
    }
    return "/";
}

export function getModelSources() {
    const base = getBaseUrl().endsWith("/") ? getBaseUrl() : `${getBaseUrl()}/`;
    const file = YUNET_MODEL_INFO.filename;
    return [
        { label: "local", url: `${base}models/${file}` },
        {
            label: "jsdelivr",
            url: `https://cdn.jsdelivr.net/gh/opencv/opencv_zoo@main/models/face_detection_yunet/${file}`
        },
        {
            label: "github",
            url: `https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/${file}`
        }
    ];
}

function openModelsDB() {
    if (typeof indexedDB === "undefined") {
        return Promise.resolve(null);
    }
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(MODEL_DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(MODEL_STORE_NAME)) {
                db.createObjectStore(MODEL_STORE_NAME, { keyPath: "name" });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function getCachedModelBuffer(name = YUNET_MODEL_INFO.name) {
    try {
        const db = await openModelsDB();
        if (!db) return null;
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(MODEL_STORE_NAME, "readonly");
            const req = tx.objectStore(MODEL_STORE_NAME).get(name);
            req.onsuccess = () => {
                const rec = req.result;
                if (rec?.buffer instanceof ArrayBuffer && rec.buffer.byteLength > 50000) {
                    resolve(rec.buffer);
                } else {
                    resolve(null);
                }
            };
            req.onerror = () => reject(req.error);
        });
    } catch {
        return null;
    }
}

export async function saveCachedModelBuffer(name, buffer, meta = {}) {
    try {
        const db = await openModelsDB();
        if (!db) return;
        await new Promise((resolve, reject) => {
            const tx = db.transaction(MODEL_STORE_NAME, "readwrite");
            const req = tx.objectStore(MODEL_STORE_NAME).put({
                name,
                buffer,
                source: meta.source || "unknown",
                sizeBytes: buffer.byteLength,
                savedAt: Date.now()
            });
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    } catch {
        // Ignore IndexedDB quota/private mode errors
    }
}

export async function clearCachedModel(name = YUNET_MODEL_INFO.name) {
    try {
        const db = await openModelsDB();
        if (!db) return;
        await new Promise((resolve, reject) => {
            const tx = db.transaction(MODEL_STORE_NAME, "readwrite");
            const req = tx.objectStore(MODEL_STORE_NAME).delete(name);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    } catch {
        // Ignore
    }
}

function isLikelyHtml(buffer) {
    const view = new Uint8Array(buffer, 0, Math.min(32, buffer.byteLength));
    let i = 0;
    while (i < view.length && (view[i] === 0x20 || view[i] === 0x09 || view[i] === 0x0a || view[i] === 0x0d)) {
        i += 1;
    }
    return i < view.length && view[i] === 0x3c; // '<'
}

export async function verifySha256(buffer, expectedHex) {
    if (!buffer || buffer.byteLength < 50000 || isLikelyHtml(buffer)) {
        return false;
    }
    if (!expectedHex || !globalThis.crypto?.subtle) {
        return true;
    }
    const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
    const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    return hex === expectedHex.toLowerCase();
}

async function fetchWithProgress(url, sourceLabel, onProgress) {
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
    }
    const contentType = res.headers.get("content-type") || "";
    if (contentType.toLowerCase().includes("text/html")) {
        throw new Error("Received HTML instead of ONNX binary");
    }

    const totalHeader = Number(res.headers.get("content-length") || 0);
    const total = totalHeader > 0 ? totalHeader : YUNET_MODEL_INFO.sizeBytes;

    if (!res.body || typeof res.body.getReader !== "function") {
        const buffer = await res.arrayBuffer();
        onProgress?.({ loaded: buffer.byteLength, total: buffer.byteLength, percent: 100, source: sourceLabel });
        return buffer;
    }

    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            const percent = Math.min(99, Math.round((loaded / Math.max(1, total)) * 100));
            onProgress?.({ loaded, total, percent, source: sourceLabel });
        }
    }

    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    onProgress?.({ loaded, total: loaded, percent: 100, source: sourceLabel });
    return out.buffer;
}

export async function loadYuNetModelBuffer({ force = false, onProgress } = {}) {
    if (!force) {
        const cached = await getCachedModelBuffer(YUNET_MODEL_INFO.name);
        if (cached) {
            const valid = await verifySha256(cached, YUNET_MODEL_INFO.sha256);
            if (valid) {
                onProgress?.({ loaded: cached.byteLength, total: cached.byteLength, percent: 100, source: "cache" });
                return { buffer: cached, source: "cache" };
            }
            await clearCachedModel(YUNET_MODEL_INFO.name);
        }
    }

    const sources = getModelSources();
    const errors = [];

    for (const src of sources) {
        try {
            const buffer = await fetchWithProgress(src.url, src.label, onProgress);
            const valid = await verifySha256(buffer, YUNET_MODEL_INFO.sha256);
            if (!valid) {
                throw new Error("SHA-256 verification failed");
            }
            await saveCachedModelBuffer(YUNET_MODEL_INFO.name, buffer, { source: src.label });
            return { buffer, source: src.label };
        } catch (err) {
            errors.push(`${src.label}: ${err?.message || "failed"}`);
        }
    }

    throw new Error(
        `Could not download YuNet face model (${errors.join("; ")}). You can upload face_detection_yunet_2023mar.onnx manually in Info & Analysis.`
    );
}

export async function loadLocalModelFile(file) {
    if (!file) throw new Error("No model file selected");
    const buffer = await file.arrayBuffer();
    if (buffer.byteLength < 50000 || isLikelyHtml(buffer)) {
        throw new Error("Selected file does not look like a valid ONNX model.");
    }
    const checksumOk = await verifySha256(buffer, YUNET_MODEL_INFO.sha256);
    await saveCachedModelBuffer(YUNET_MODEL_INFO.name, buffer, {
        source: checksumOk ? "local-file" : "custom-file"
    });
    return {
        buffer,
        source: checksumOk ? "local-file" : "custom-file",
        checksumOk
    };
}
