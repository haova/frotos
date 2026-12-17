import {
    WCAG_CONTRAST,
    color,
    colorMix,
    content,
    contrastColor,
    dimension,
    inherit,
    leading,
    opacity,
    ratio,
    rulable,
    scale,
    surface
} from "https://cdn.jsdelivr.net/npm/rulable@1.2.1/dist/index.js";

const css = rulable(
    {
        light: {
            color: {
                bg: surface("light", "hex"),
                surface: colorMix("$.color.bg", "$.color.ink", 0.06, "hex"),
                "surface-hover": colorMix("$.color.bg", "$.color.ink", 0.12, "hex"),
                ink: content("light", "hex"),
                muted: colorMix("$.color.ink", "$.color.bg", 0.42, "hex"),
                border: colorMix("$.color.bg", "$.color.ink", 0.22, "hex"),
                "border-strong": colorMix("$.color.bg", "$.color.ink", 0.4, "hex"),
                accent: "$.color.ink",
                "accent-ink": "$.color.bg",
                danger: color("#991b1b", "hex"),
                "danger-ink": contrastColor("#ffffff", "$.color.danger", WCAG_CONTRAST.AA, "hex"),
                overlay: opacity("#000000", 0.72, "rgba"),
                "overlay-ink": "#ffffff",
                "hist-bg": surface("dark", "hex")
            },
            spacing: scale("4px", 4, ["1", "2", "3", "4", "5", "6"]),
            font: {
                family: "system-ui, -apple-system, sans-serif",
                size: ratio("11px", 1.125, ["xs", "sm", "md", "lg", "xl"]),
                leading: leading("$.font.size", { baseSize: "$.font.size.sm" })
            },
            radius: {
                sm: dimension("3px"),
                md: dimension("4px"),
                full: "9999px"
            },
            size: {
                border: dimension("1px"),
                "border-selected": dimension("2px"),
                "accent-border": dimension("3px"),
                topbar: dimension("56px"),
                hist: dimension("84px"),
                "thumb-h": dimension("90px"),
                "thumb-w": dimension("120px"),
                filmstrip: dimension("165px"),
                sidebar: dimension("280px")
            }
        },
        dark: inherit("$light", {
            color: {
                bg: surface("dark", "hex"),
                surface: colorMix("$.color.bg", "$.color.ink", 0.08, "hex"),
                "surface-hover": colorMix("$.color.bg", "$.color.ink", 0.16, "hex"),
                ink: content("dark", "hex"),
                muted: colorMix("$.color.ink", "$.color.bg", 0.38, "hex"),
                border: colorMix("$.color.bg", "$.color.ink", 0.22, "hex"),
                "border-strong": colorMix("$.color.bg", "$.color.ink", 0.4, "hex"),
                accent: "$.color.ink",
                "accent-ink": "$.color.bg"
            }
        })
    },
    { reset: true, defaultTheme: "light", snap: ["1px"] }
);

const styleEl = document.createElement("style");
styleEl.textContent = css;
document.head.appendChild(styleEl);

const fileInput = document.createElement("input");
fileInput.type = "file";
fileInput.multiple = true;
fileInput.accept = "image/*";
fileInput.hidden = true;
document.body.appendChild(fileInput);

const openBtn = document.querySelector("#open-btn");
const exportBtn = document.querySelector("#export-btn");
const effectButtons = Array.from(document.querySelectorAll("[data-effect]"));
const wideSection = document.querySelector(".wide-section");
const mainArea = document.querySelector(".main-area");
const sidebar = document.querySelector(".sidebar");

openBtn?.addEventListener("click", () => {
    fileInput.click();
});

const DB_NAME = "frotos-db";
const STORE_NAME = "photos";

const EFFECT_SPECS = {
    crop: {
        label: "Crop",
        defaults: { x: 0, y: 0, width: 100, height: 100, ratio: "" },
        controls: [
            { key: "x", label: "X", min: 0, max: 99, default: 0, unit: "%" },
            { key: "y", label: "Y", min: 0, max: 99, default: 0, unit: "%" },
            { key: "width", label: "Width", min: 1, max: 100, default: 100, unit: "%" },
            { key: "height", label: "Height", min: 1, max: 100, default: 100, unit: "%" }
        ],
        ratioPresets: ["", "16/9", "4/3", "3/2", "1/1", "9/16"]
    },
    scale: {
        label: "Scale",
        defaults: { value: 100 },
        controls: [
            { key: "value", label: "Scale", min: 10, max: 200, default: 100, unit: "%" }
        ]
    },
    rotate: {
        label: "Rotate",
        defaults: { angle: 0 },
        controls: [
            { key: "angle", label: "Angle", min: -180, max: 180, default: 0, unit: "deg" }
        ],
        presets: [
            { label: "-90°", key: "angle", value: -90 },
            { label: "0°", key: "angle", value: 0 },
            { label: "+90°", key: "angle", value: 90 },
            { label: "180°", key: "angle", value: 180 }
        ]
    },
    auto: {
        label: "Auto",
        defaults: { strength: 100 },
        controls: [
            { key: "strength", label: "Strength", min: 0, max: 100, default: 100, unit: "%" }
        ]
    },
    adjust: {
        label: "Adjust",
        defaults: {
            exp: 100,
            con: 100,
            sat: 100,
            temp: 0,
            tint: 0,
            hl: 0,
            sh: 0,
            wh: 0,
            bl: 0,
            vib: 0
        },
        controls: [
            { key: "exp", label: "Exposure", min: 0, max: 200, default: 100, unit: "%" },
            { key: "con", label: "Contrast", min: 0, max: 200, default: 100, unit: "%" },
            { key: "sat", label: "Saturation", min: 0, max: 200, default: 100, unit: "%" },
            { key: "temp", label: "Temperature", min: -100, max: 100, default: 0, unit: "%" },
            { key: "tint", label: "Tint", min: -100, max: 100, default: 0, unit: "%" },
            { key: "hl", label: "Highlights", min: -100, max: 100, default: 0, unit: "%" },
            { key: "sh", label: "Shadows", min: -100, max: 100, default: 0, unit: "%" },
            { key: "wh", label: "Whites", min: -100, max: 100, default: 0, unit: "%" },
            { key: "bl", label: "Blacks", min: -100, max: 100, default: 0, unit: "%" },
            { key: "vib", label: "Vibrance", min: -100, max: 100, default: 0, unit: "%" }
        ]
    },
    detail: {
        label: "Detail",
        defaults: { tex: 0, clar: 0 },
        controls: [
            { key: "tex", label: "Texture", min: -100, max: 100, default: 0, unit: "" },
            { key: "clar", label: "Clarity", min: -100, max: 100, default: 0, unit: "" }
        ]
    },
    blur: {
        label: "Blur",
        defaults: { radius: 5 },
        controls: [
            { key: "radius", label: "Radius", min: 0, max: 50, default: 5, unit: "px" }
        ]
    }
};

const loadedFiles = [];
let selectedId = null;
let activeTool = null;
let activeLayerIndex = -1;
let isShowingOriginal = false;
let isAutoInsertedLayer = false;

// Singleton Web Worker queue: keeps at most one in-flight job and coalesces burst slider updates.
const engineWorker = new Worker(new URL("./engine.js", import.meta.url), { type: "module" });
let activeJob = null;
let queuedJob = null;

function dispatchNextWorkerJob() {
    if (activeJob || !queuedJob) return;
    activeJob = queuedJob;
    queuedJob = null;

    const { image, effects } = activeJob;
    const copy = new Uint8ClampedArray(image.data);
    activeJob.startedAt = performance.now();
    engineWorker.postMessage(
        { image: { width: image.width, height: image.height, data: copy }, effects },
        [copy.buffer]
    );
}

engineWorker.onmessage = (e) => {
    const job = activeJob;
    activeJob = null;
    if (job) {
        const elapsedMs = performance.now() - job.startedAt;
        job.resolve({ result: e.data, elapsedMs, persist: job.persist });
    }
    dispatchNextWorkerJob();
};

engineWorker.onerror = (err) => {
    const job = activeJob;
    activeJob = null;
    if (job) job.reject(err);
    dispatchNextWorkerJob();
};

function runInWorker(image, effects, persist = false) {
    return new Promise((resolve, reject) => {
        let mergedPersist = persist;
        if (queuedJob) {
            mergedPersist = queuedJob.persist || persist;
            queuedJob.resolve(null);
        }
        queuedJob = { image, effects, persist: mergedPersist, resolve, reject };
        dispatchNextWorkerJob();
    });
}

function openDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function savePhoto(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const req = tx.objectStore(STORE_NAME).add(record);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function updatePhoto(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const req = tx.objectStore(STORE_NAME).put(record);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function deletePhoto(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const req = tx.objectStore(STORE_NAME).delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
}

async function getAllPhotos() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function createLayer(type, overrides = {}) {
    const spec = EFFECT_SPECS[type];
    return { type, ...spec.defaults, ...overrides };
}

function parseEffects(raw) {
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(parsed)) return [];
    return parsed
        .filter((ef) => ef && EFFECT_SPECS[ef.type])
        .map((ef) => createLayer(ef.type, ef));
}

function isLayerNoop(layer) {
    const spec = EFFECT_SPECS[layer.type];
    if (!spec) return true;
    if (layer.type === "crop") {
        return (
            layer.x === 0 &&
            layer.y === 0 &&
            layer.width === 100 &&
            layer.height === 100 &&
            !layer.ratio
        );
    }
    if (layer.type === "auto") return layer.strength === 0;
    if (layer.type === "blur") return layer.radius === 0;
    return Object.entries(spec.defaults).every(([k, v]) => layer[k] === v);
}

function parseRatioValue(ratio) {
    if (typeof ratio === "number") return ratio;
    if (typeof ratio === "string") {
        const parts = ratio.trim().split(/[:/]/);
        if (parts.length === 2) {
            const w = Number(parts[0]);
            const h = Number(parts[1]);
            if (w > 0 && h > 0) return w / h;
        }
        const num = Number(ratio);
        return Number.isNaN(num) ? 0 : num;
    }
    return 0;
}

function formatLayerSummary(layer) {
    const spec = EFFECT_SPECS[layer.type];
    if (!spec) return "";
    if (layer.type === "crop") {
        const base = `x:${layer.x}% y:${layer.y}% w:${layer.width}% h:${layer.height}%`;
        return layer.ratio ? `${base} (${layer.ratio})` : base;
    }
    const changed = spec.controls
        .filter((c) => layer[c.key] !== c.default)
        .map((c) => `${c.key}: ${layer[c.key]}${c.unit}`);
    if (changed.length > 0) return changed.join(", ");
    const first = spec.controls[0];
    return `${first.key}: ${layer[first.key]}${first.unit}`;
}

async function decodeBlobToImage(blob) {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: imgData.width, height: imgData.height, data: imgData.data };
}

async function ensureOrigImage(item) {
    if (item.origImage) return item.origImage;
    if (!item.origPromise) {
        item.origPromise = decodeBlobToImage(item.blob).then((img) => {
            item.origImage = img;
            delete item.origPromise;
            return img;
        });
    }
    return item.origPromise;
}

function imageToCanvas(image) {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    return canvas;
}

function canvasToBlob(canvas, type) {
    return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), type || "image/png");
    });
}

function drawHistogram(canvas, image) {
    if (!canvas || !image) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    const histBg = getComputedStyle(document.documentElement).getPropertyValue("--color-hist-bg").trim() || "#121212";
    ctx.fillStyle = histBg;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
        const gx = (i / 4) * width;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
        ctx.stroke();
    }

    const histR = new Uint32Array(256);
    const histG = new Uint32Array(256);
    const histB = new Uint32Array(256);
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        histR[data[i]]++;
        histG[data[i + 1]]++;
        histB[data[i + 2]]++;
    }

    let max = 1;
    for (let i = 1; i < 255; i++) {
        if (histR[i] > max) max = histR[i];
        if (histG[i] > max) max = histG[i];
        if (histB[i] > max) max = histB[i];
    }

    const pad = 4 * dpr;
    const plotH = height - pad * 2;
    const channels = [
        [histR, "#ff4d4d"],
        [histG, "#4dff4d"],
        [histB, "#4d88ff"]
    ];

    ctx.lineWidth = 1.5 * dpr;
    for (const [hist, color] of channels) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (let i = 0; i < 256; i++) {
            const x = (i / 255) * width;
            const norm = Math.min(1, hist[i] / max);
            const y = height - pad - norm * plotH;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    }
}

function getSelectedItem() {
    return loadedFiles.find((f) => f.id === selectedId) || null;
}

function updateTopbarState() {
    const item = getSelectedItem();
    if (exportBtn) exportBtn.disabled = !item;
    for (const btn of effectButtons) {
        const ef = btn.dataset.effect;
        btn.disabled = !item;
        btn.classList.toggle("active", Boolean(item && activeTool === ef));
    }
}

function updateStatusBadge(text) {
    const badge = mainArea?.querySelector(".status-badge");
    if (badge) badge.textContent = text;
}

function mountImageCanvas(item, image, elapsedMs) {
    if (!mainArea || selectedId !== item.id) return;
    const canvas = imageToCanvas(image);
    mainArea.innerHTML = "";
    mainArea.appendChild(canvas);

    const actions = document.createElement("div");
    actions.className = "canvas-actions";

    const compareBtn = document.createElement("button");
    compareBtn.className = "icon-btn";
    compareBtn.type = "button";
    compareBtn.title = "Hold to compare original";
    compareBtn.innerHTML = '<i class="ti ti-eye"></i>';
    const showOrig = () => {
        if (!item.origImage || isShowingOriginal) return;
        isShowingOriginal = true;
        const c = mainArea?.querySelector("canvas");
        if (!c) return;
        c.width = item.origImage.width;
        c.height = item.origImage.height;
        c.getContext("2d").putImageData(
            new ImageData(item.origImage.data, item.origImage.width, item.origImage.height),
            0,
            0
        );
        updateStatusBadge(`Original · ${item.origImage.width}x${item.origImage.height}`);
    };
    const showEdited = () => {
        if (!isShowingOriginal) return;
        isShowingOriginal = false;
        const edited = item.renderedImage || item.origImage;
        const c = mainArea?.querySelector("canvas");
        if (!c || !edited) return;
        c.width = edited.width;
        c.height = edited.height;
        c.getContext("2d").putImageData(
            new ImageData(edited.data, edited.width, edited.height),
            0,
            0
        );
        const timing = item.lastElapsedMs != null ? ` · ${item.lastElapsedMs.toFixed(1)} ms` : "";
        updateStatusBadge(`${edited.width}x${edited.height}${timing}`);
    };
    compareBtn.addEventListener("pointerdown", showOrig);
    compareBtn.addEventListener("pointerup", showEdited);
    compareBtn.addEventListener("pointerleave", showEdited);
    compareBtn.addEventListener("pointercancel", showEdited);

    const previewBtn = document.createElement("button");
    previewBtn.className = "icon-btn";
    previewBtn.type = "button";
    previewBtn.title = "Open in new tab";
    previewBtn.innerHTML = '<i class="ti ti-external-link"></i>';
    previewBtn.addEventListener("click", async () => {
        const blob = await ensureCurrentBlob(item);
        if (!blob) return;
        window.open(item.url, "_blank");
    });

    actions.append(compareBtn, previewBtn);
    mainArea.appendChild(actions);

    const badge = document.createElement("div");
    badge.className = "status-badge";
    const timing = elapsedMs != null ? ` · ${elapsedMs.toFixed(1)} ms` : "";
    badge.textContent = `${image.width}x${image.height}${timing}`;
    mainArea.appendChild(badge);
}

async function ensureCurrentBlob(item) {
    if (item.effectsList.length === 0) return item.blob;
    const image = item.renderedImage || (await ensureOrigImage(item));
    const canvas = imageToCanvas(image);
    const newBlob = await canvasToBlob(canvas, item.type || "image/png");
    if (!newBlob) return null;
    if (item.url && item.url !== item.origUrl) URL.revokeObjectURL(item.url);
    item.editedBlob = newBlob;
    item.url = URL.createObjectURL(newBlob);
    return newBlob;
}

async function persistPhotoEffects(item) {
    const newBlob = item.effectsList.length === 0 ? null : await ensureCurrentBlob(item);
    if (item.effectsList.length === 0) {
        if (item.url && item.url !== item.origUrl) URL.revokeObjectURL(item.url);
        delete item.editedBlob;
        item.url = item.origUrl;
    }
    item.effects = JSON.stringify(item.effectsList);
    const { url, origUrl, origImage, origPromise, renderedImage, lastElapsedMs, effectsList, ...record } = item;
    if (!newBlob) delete record.editedBlob;
    await updatePhoto(record);
}

async function applyPipeline(item, { persist = false, skipMainMount = false } = {}) {
    const orig = await ensureOrigImage(item);
    if (selectedId !== item.id) return null;

    updateStatusBadge("Processing...");
    const effectsPayload = item.effectsList.map((ef) => ({ ...ef }));
    const res = await runInWorker(orig, effectsPayload, persist);
    if (!res || selectedId !== item.id) return null;

    item.renderedImage = res.result;
    item.lastElapsedMs = res.elapsedMs;

    if (!skipMainMount && activeTool !== "crop") {
        mountImageCanvas(item, res.result, res.elapsedMs);
    }
    const histCanvas = sidebar?.querySelector(".hist-box");
    if (histCanvas) drawHistogram(histCanvas, res.result);

    if (res.persist) {
        await persistPhotoEffects(item);
    }
    return res.result;
}

async function drawCropStage(item) {
    if (!mainArea) return;
    const orig = await ensureOrigImage(item);
    const priorEffects = activeLayerIndex >= 0
        ? item.effectsList.slice(0, activeLayerIndex).map((ef) => ({ ...ef }))
        : item.effectsList.map((ef) => ({ ...ef }));

    updateStatusBadge("Preparing crop...");
    const res = priorEffects.length > 0
        ? await runInWorker(orig, priorEffects)
        : { result: orig, elapsedMs: 0 };
    if (!res || selectedId !== item.id || activeTool !== "crop") return;

    const baseImage = res.result;
    const canvas = imageToCanvas(baseImage);
    canvas.style.cursor = "crosshair";
    const ctx = canvas.getContext("2d");
    const offscreen = imageToCanvas(baseImage);

    const layer = item.effectsList[activeLayerIndex];
    let dragging = false;
    let startX = 0;
    let startY = 0;

    function getRectFromLayer() {
        const x = Math.max(0, Math.round((layer.x / 100) * canvas.width));
        const y = Math.max(0, Math.round((layer.y / 100) * canvas.height));
        const maxW = canvas.width - x;
        const maxH = canvas.height - y;
        let w = Math.max(1, Math.min(maxW, Math.round((layer.width / 100) * canvas.width)));
        let h = Math.max(1, Math.min(maxH, Math.round((layer.height / 100) * canvas.height)));
        const r = parseRatioValue(layer.ratio);
        if (r > 0) {
            h = Math.round(w / r);
            if (h > maxH) {
                h = maxH;
                w = Math.round(h * r);
            }
            w = Math.max(1, Math.min(maxW, w));
            h = Math.max(1, Math.min(maxH, h));
        }
        return { x, y, w, h };
    }

    function redraw() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(offscreen, 0, 0);
        const rect = getRectFromLayer();
        if (rect.w > 0 && rect.h > 0) {
            ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(offscreen, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = Math.max(2, canvas.width / 300);
            ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        }
    }

    function getPos(e) {
        const bounds = canvas.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(canvas.width, ((e.clientX - bounds.left) / bounds.width) * canvas.width)),
            y: Math.max(0, Math.min(canvas.height, ((e.clientY - bounds.top) / bounds.height) * canvas.height))
        };
    }

    canvas.addEventListener("pointerdown", (e) => {
        dragging = true;
        canvas.setPointerCapture(e.pointerId);
        const pos = getPos(e);
        startX = pos.x;
        startY = pos.y;
    });

    canvas.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const pos = getPos(e);
        const r = parseRatioValue(layer.ratio);
        const dx = pos.x - startX;
        const dy = pos.y - startY;
        const maxW = dx >= 0 ? canvas.width - startX : startX;
        const maxH = dy >= 0 ? canvas.height - startY : startY;

        let w = Math.min(Math.abs(dx), maxW);
        let h = Math.min(Math.abs(dy), maxH);
        if (r > 0) {
            w = Math.min(Math.max(w, h * r), maxW, maxH * r);
            h = w / r;
        }
        const rx = dx >= 0 ? startX : startX - w;
        const ry = dy >= 0 ? startY : startY - h;

        layer.x = Math.max(0, Math.min(99, Math.round((rx / canvas.width) * 100)));
        layer.y = Math.max(0, Math.min(99, Math.round((ry / canvas.height) * 100)));
        layer.width = Math.max(1, Math.min(100 - layer.x, Math.round((w / canvas.width) * 100)));
        layer.height = Math.max(1, Math.min(100 - layer.y, Math.round((h / canvas.height) * 100)));
        syncCropInputs(layer);
        redraw();
    });

    canvas.addEventListener("pointerup", async () => {
        if (!dragging) return;
        dragging = false;
        redraw();
        isAutoInsertedLayer = false;
        await applyPipeline(item, { persist: true, skipMainMount: true });
    });

    mainArea.innerHTML = "";
    mainArea.appendChild(canvas);
    const badge = document.createElement("div");
    badge.className = "status-badge";
    badge.textContent = `Crop · ${baseImage.width}x${baseImage.height}`;
    mainArea.appendChild(badge);
    redraw();
    canvas._redrawCrop = redraw;
}

function syncCropInputs(layer) {
    if (!sidebar) return;
    for (const key of ["x", "y", "width", "height"]) {
        const input = sidebar.querySelector(`[data-control-key="${key}"]`);
        const valSpan = sidebar.querySelector(`[data-control-val="${key}"]`);
        if (input) input.value = layer[key];
        if (valSpan) valSpan.textContent = `${layer[key]}%`;
    }
}

function cleanupNoopDraft(item) {
    if (!isAutoInsertedLayer || !item || activeLayerIndex < 0) {
        isAutoInsertedLayer = false;
        return false;
    }
    const layer = item.effectsList[activeLayerIndex];
    isAutoInsertedLayer = false;
    if (layer && isLayerNoop(layer)) {
        item.effectsList.splice(activeLayerIndex, 1);
        activeLayerIndex = -1;
        return true;
    }
    return false;
}

async function openTool(type, layerIndex = -1) {
    const item = getSelectedItem();
    if (!item) return;

    const removed = cleanupNoopDraft(item);
    if (removed) {
        await applyPipeline(item, { persist: true });
    }

    if (layerIndex === -1 && activeTool === type) {
        activeTool = null;
        activeLayerIndex = -1;
        renderSelection();
        return;
    }

    let idx = layerIndex;
    let addedDefault = false;
    if (idx === -1) {
        idx = item.effectsList.findLastIndex((ef) => ef.type === type);
    }
    if (idx === -1) {
        item.effectsList.push(createLayer(type));
        idx = item.effectsList.length - 1;
        addedDefault = true;
        // Auto and blur have visible non-zero defaults, keep and render immediately
        isAutoInsertedLayer = type !== "auto" && type !== "blur";
    } else {
        isAutoInsertedLayer = false;
    }

    activeTool = type;
    activeLayerIndex = idx;
    renderSelection();

    if (addedDefault && (type === "auto" || type === "blur")) {
        await applyPipeline(item, { persist: true });
    }
}

async function addNewLayerOfActiveTool() {
    const item = getSelectedItem();
    if (!item || !activeTool) return;
    isAutoInsertedLayer = false;
    item.effectsList.push(createLayer(activeTool));
    activeLayerIndex = item.effectsList.length - 1;
    renderSelection();
    if (activeTool === "auto" || activeTool === "blur") {
        await applyPipeline(item, { persist: true });
    }
}

function renderInspector(item) {
    if (!sidebar || !item) return;
    sidebar.innerHTML = "";

    const histCanvas = document.createElement("canvas");
    histCanvas.className = "hist-box";
    sidebar.appendChild(histCanvas);
    const histImg = item.renderedImage || item.origImage;
    if (histImg) {
        requestAnimationFrame(() => drawHistogram(histCanvas, histImg));
    }

    const list = document.createElement("dl");
    list.className = "info-list";
    const imgSize = histImg ? `${histImg.width}x${histImg.height}` : "-";
    const fields = [
        ["Name", item.name],
        ["Dimensions", imgSize],
        ["Type", item.type || "unknown"],
        ["Size", `${(item.size / 1024).toFixed(1)} KB`]
    ];
    for (const [k, v] of fields) {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        list.append(dt, dd);
    }
    sidebar.appendChild(list);

    const secHead = document.createElement("div");
    secHead.className = "section-header";
    const secTitle = document.createElement("span");
    secTitle.textContent = `Effects (${item.effectsList.length})`;
    secHead.appendChild(secTitle);

    if (item.effectsList.length > 0) {
        const clearBtn = document.createElement("button");
        clearBtn.className = "btn btn-danger";
        clearBtn.type = "button";
        clearBtn.textContent = "Clear all";
        clearBtn.addEventListener("click", async () => {
            item.effectsList = [];
            activeLayerIndex = -1;
            renderInspector(item);
            await applyPipeline(item, { persist: true });
        });
        secHead.appendChild(clearBtn);
    }
    sidebar.appendChild(secHead);

    const layersWrap = document.createElement("div");
    layersWrap.className = "effect-layers";

    if (item.effectsList.length === 0) {
        const empty = document.createElement("span");
        empty.className = "empty-hint";
        empty.textContent = "None. Pick a tool above to add a layer.";
        layersWrap.appendChild(empty);
    } else {
        item.effectsList.forEach((layer, idx) => {
            const card = document.createElement("div");
            card.className = "effect-layer";
            card.addEventListener("click", () => {
                openTool(layer.type, idx);
            });

            const head = document.createElement("div");
            head.className = "effect-layer-head";

            const title = document.createElement("strong");
            title.textContent = `${idx + 1}. ${EFFECT_SPECS[layer.type].label}`;

            const btns = document.createElement("div");
            btns.className = "layer-btns";

            const upBtn = document.createElement("button");
            upBtn.type = "button";
            upBtn.title = "Move up";
            upBtn.innerHTML = '<i class="ti ti-arrow-up"></i>';
            upBtn.disabled = idx === 0;
            upBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                [item.effectsList[idx - 1], item.effectsList[idx]] = [item.effectsList[idx], item.effectsList[idx - 1]];
                renderInspector(item);
                await applyPipeline(item, { persist: true });
            });

            const downBtn = document.createElement("button");
            downBtn.type = "button";
            downBtn.title = "Move down";
            downBtn.innerHTML = '<i class="ti ti-arrow-down"></i>';
            downBtn.disabled = idx === item.effectsList.length - 1;
            downBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                [item.effectsList[idx + 1], item.effectsList[idx]] = [item.effectsList[idx], item.effectsList[idx + 1]];
                renderInspector(item);
                await applyPipeline(item, { persist: true });
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.title = "Remove layer";
            delBtn.innerHTML = '<i class="ti ti-x"></i>';
            delBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                item.effectsList.splice(idx, 1);
                renderInspector(item);
                await applyPipeline(item, { persist: true });
            });

            btns.append(upBtn, downBtn, delBtn);
            head.append(title, btns);

            const detail = document.createElement("span");
            detail.className = "effect-layer-detail";
            detail.textContent = formatLayerSummary(layer);

            card.append(head, detail);
            layersWrap.appendChild(card);
        });
    }

    sidebar.appendChild(layersWrap);
}

function renderToolPanel(item) {
    if (!sidebar || !item || !activeTool) return;
    const spec = EFFECT_SPECS[activeTool];
    const layer = item.effectsList[activeLayerIndex];
    if (!spec || !layer) {
        activeTool = null;
        renderInspector(item);
        return;
    }

    sidebar.innerHTML = "";

    const header = document.createElement("div");
    header.className = "panel-header";
    const title = document.createElement("h3");
    title.textContent = `${spec.label} #${activeLayerIndex + 1}`;
    const actions = document.createElement("div");
    actions.className = "panel-actions";

    const addBtn = document.createElement("button");
    addBtn.className = "btn";
    addBtn.type = "button";
    addBtn.textContent = "+ New";
    addBtn.title = `Add another ${spec.label} layer`;
    addBtn.addEventListener("click", addNewLayerOfActiveTool);

    const doneBtn = document.createElement("button");
    doneBtn.className = "btn active";
    doneBtn.type = "button";
    doneBtn.textContent = "Done";
    doneBtn.addEventListener("click", async () => {
        cleanupNoopDraft(item);
        activeTool = null;
        activeLayerIndex = -1;
        renderSelection();
        await applyPipeline(item, { persist: true });
    });

    actions.append(addBtn, doneBtn);
    header.append(title, actions);
    sidebar.appendChild(header);

    const panel = document.createElement("div");
    panel.className = "adjust-panel";

    if (spec.presets) {
        const presetRow = document.createElement("div");
        presetRow.className = "preset-row";
        for (const preset of spec.presets) {
            const pBtn = document.createElement("button");
            pBtn.className = "btn" + (layer[preset.key] === preset.value ? " active" : "");
            pBtn.type = "button";
            pBtn.textContent = preset.label;
            pBtn.addEventListener("click", async () => {
                layer[preset.key] = preset.value;
                isAutoInsertedLayer = false;
                renderToolPanel(item);
                await applyPipeline(item, { persist: true });
            });
            presetRow.appendChild(pBtn);
        }
        panel.appendChild(presetRow);
    }

    if (activeTool === "crop") {
        const ratioRow = document.createElement("div");
        ratioRow.className = "adjust-row";
        const ratioLabel = document.createElement("label");
        ratioLabel.textContent = "Aspect Ratio";
        const presetRow = document.createElement("div");
        presetRow.className = "preset-row";

        const ratioInput = document.createElement("input");
        ratioInput.type = "text";
        ratioInput.className = "text-input";
        ratioInput.placeholder = "e.g. 16/9, 16:9, or 1.6";
        ratioInput.value = layer.ratio || "";

        const updateRatio = async (val) => {
            layer.ratio = val;
            isAutoInsertedLayer = false;
            mainArea?.querySelector("canvas")?._redrawCrop?.();
            await applyPipeline(item, { persist: true, skipMainMount: true });
        };

        for (const rVal of spec.ratioPresets) {
            const rBtn = document.createElement("button");
            rBtn.className = "btn" + ((layer.ratio || "") === rVal ? " active" : "");
            rBtn.type = "button";
            rBtn.textContent = rVal || "Free";
            rBtn.addEventListener("click", async () => {
                ratioInput.value = rVal;
                presetRow.querySelectorAll(".btn").forEach((b) => b.classList.toggle("active", b === rBtn));
                await updateRatio(rVal);
            });
            presetRow.appendChild(rBtn);
        }

        ratioInput.addEventListener("change", () => {
            presetRow.querySelectorAll(".btn").forEach((b) => {
                b.classList.toggle("active", (b.textContent === "Free" ? "" : b.textContent) === ratioInput.value.trim());
            });
            updateRatio(ratioInput.value.trim());
        });

        ratioRow.append(ratioLabel, presetRow, ratioInput);
        panel.appendChild(ratioRow);
    }

    for (const ctrl of spec.controls) {
        const row = document.createElement("div");
        row.className = "adjust-row";

        const val = layer[ctrl.key] ?? ctrl.default;
        const label = document.createElement("label");
        const nameSpan = document.createElement("span");
        nameSpan.textContent = ctrl.label;
        const valSpan = document.createElement("span");
        valSpan.dataset.controlVal = ctrl.key;
        valSpan.title = "Click to reset";
        valSpan.textContent = `${val}${ctrl.unit}`;

        const input = document.createElement("input");
        input.type = "range";
        input.min = ctrl.min;
        input.max = ctrl.max;
        input.value = val;
        input.dataset.controlKey = ctrl.key;

        valSpan.addEventListener("click", async () => {
            layer[ctrl.key] = ctrl.default;
            input.value = ctrl.default;
            valSpan.textContent = `${ctrl.default}${ctrl.unit}`;
            if (activeTool === "crop") {
                mainArea?.querySelector("canvas")?._redrawCrop?.();
                await applyPipeline(item, { persist: true, skipMainMount: true });
            } else {
                await applyPipeline(item, { persist: true });
            }
        });

        input.addEventListener("input", () => {
            const nextVal = Number(input.value);
            layer[ctrl.key] = nextVal;
            valSpan.textContent = `${nextVal}${ctrl.unit}`;
            isAutoInsertedLayer = false;
            if (activeTool === "crop") {
                mainArea?.querySelector("canvas")?._redrawCrop?.();
            } else {
                applyPipeline(item, { persist: false });
            }
        });

        input.addEventListener("change", () => {
            isAutoInsertedLayer = false;
            applyPipeline(item, { persist: true, skipMainMount: activeTool === "crop" });
        });

        label.append(nameSpan, valSpan);
        row.append(label, input);
        panel.appendChild(row);
    }

    const footer = document.createElement("div");
    footer.className = "preset-row";

    const resetBtn = document.createElement("button");
    resetBtn.className = "btn";
    resetBtn.type = "button";
    resetBtn.textContent = "Reset layer";
    resetBtn.addEventListener("click", async () => {
        Object.assign(layer, spec.defaults);
        renderToolPanel(item);
        if (activeTool === "crop") {
            mainArea?.querySelector("canvas")?._redrawCrop?.();
            await applyPipeline(item, { persist: true, skipMainMount: true });
        } else {
            await applyPipeline(item, { persist: true });
        }
    });

    const removeBtn = document.createElement("button");
    removeBtn.className = "btn btn-danger";
    removeBtn.type = "button";
    removeBtn.textContent = "Remove layer";
    removeBtn.addEventListener("click", async () => {
        item.effectsList.splice(activeLayerIndex, 1);
        isAutoInsertedLayer = false;
        activeTool = null;
        activeLayerIndex = -1;
        renderSelection();
        await applyPipeline(item, { persist: true });
    });

    footer.append(resetBtn, removeBtn);
    panel.appendChild(footer);
    sidebar.appendChild(panel);
}

async function renderSelection() {
    updateTopbarState();
    const item = getSelectedItem();

    if (!item) {
        if (mainArea) mainArea.textContent = "No image selected";
        if (sidebar) sidebar.textContent = "Effects & Info";
        return;
    }

    if (activeTool === "crop") {
        renderToolPanel(item);
        await drawCropStage(item);
        return;
    }

    if (activeTool) {
        renderToolPanel(item);
    } else {
        renderInspector(item);
    }

    if (item.renderedImage) {
        mountImageCanvas(item, item.renderedImage, item.lastElapsedMs);
    } else if (item.effectsList.length > 0 && item.editedBlob) {
        const [edited] = await Promise.all([decodeBlobToImage(item.editedBlob), ensureOrigImage(item)]);
        if (selectedId !== item.id) return;
        item.renderedImage = edited;
        mountImageCanvas(item, edited);
        if (!activeTool) renderInspector(item);
    } else {
        await applyPipeline(item, { persist: false });
        if (!activeTool && selectedId === item.id) {
            renderInspector(item);
        }
    }
}

for (const btn of effectButtons) {
    btn.addEventListener("click", () => {
        const ef = btn.dataset.effect;
        if (ef) openTool(ef);
    });
}

const EXT_BY_MIME = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/avif": ".avif"
};

exportBtn?.addEventListener("click", async () => {
    const item = getSelectedItem();
    if (!item) return;
    const blob = await ensureCurrentBlob(item);
    if (!blob) return;

    const dotIdx = item.name.lastIndexOf(".");
    const base = dotIdx > 0 ? item.name.slice(0, dotIdx) : item.name;
    const ext = EXT_BY_MIME[blob.type] || (dotIdx > 0 ? item.name.slice(dotIdx) : ".png");
    const link = document.createElement("a");
    link.href = item.url;
    link.download = `${base}-edited${ext}`;
    link.click();
});

function renderWideSection() {
    if (!wideSection) return;
    wideSection.innerHTML = "";

    if (loadedFiles.length === 0) {
        wideSection.textContent = "No photos loaded";
        return;
    }

    for (const item of loadedFiles) {
        const card = document.createElement("div");
        card.className = "thumb-item" + (item.id === selectedId ? " selected" : "");
        card.addEventListener("click", () => {
            if (selectedId === item.id) return;
            const prev = getSelectedItem();
            if (prev && cleanupNoopDraft(prev)) {
                persistPhotoEffects(prev);
            }
            selectedId = item.id;
            activeTool = null;
            activeLayerIndex = -1;
            isShowingOriginal = false;
            renderWideSection();
            renderSelection();
        });

        const removeBtn = document.createElement("button");
        removeBtn.className = "remove-btn";
        removeBtn.type = "button";
        removeBtn.title = "Remove";
        removeBtn.innerHTML = '<i class="ti ti-x"></i>';
        removeBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            await deletePhoto(item.id);
            if (item.url && item.url !== item.origUrl) URL.revokeObjectURL(item.url);
            if (item.origUrl) URL.revokeObjectURL(item.origUrl);
            const idx = loadedFiles.findIndex((f) => f.id === item.id);
            if (idx !== -1) loadedFiles.splice(idx, 1);
            if (selectedId === item.id) {
                selectedId = null;
                activeTool = null;
                activeLayerIndex = -1;
                renderSelection();
            }
            renderWideSection();
        });

        const img = document.createElement("img");
        img.src = item.origUrl;
        img.alt = item.name;

        const label = document.createElement("span");
        label.textContent = item.name;

        card.append(removeBtn, img, label);
        wideSection.appendChild(card);
    }
}

async function initPhotos() {
    const photos = await getAllPhotos();
    for (const photo of photos) {
        const origUrl = URL.createObjectURL(photo.blob);
        const effectsList = parseEffects(photo.effects);
        loadedFiles.push({
            ...photo,
            effectsList,
            effects: JSON.stringify(effectsList),
            origUrl,
            url: photo.editedBlob ? URL.createObjectURL(photo.editedBlob) : origUrl
        });
    }
    updateTopbarState();
    renderWideSection();
}

fileInput.addEventListener("change", async () => {
    const files = Array.from(fileInput.files || []);
    for (const file of files) {
        const buffer = await file.arrayBuffer();
        const blob = new Blob([buffer], { type: file.type });
        const record = {
            name: file.name,
            type: file.type,
            size: file.size,
            at: Date.now(),
            effects: JSON.stringify([]),
            blob
        };
        const id = await savePhoto(record);
        const origUrl = URL.createObjectURL(blob);
        loadedFiles.push({
            id,
            ...record,
            effectsList: [],
            origUrl,
            url: origUrl
        });
        selectedId = id;
    }
    fileInput.value = "";
    activeTool = null;
    activeLayerIndex = -1;
    renderWideSection();
    renderSelection();
});

initPhotos();
