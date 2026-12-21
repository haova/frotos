import { computed, reactive } from "vue";
import {
    canvasToBlob,
    createThumbnailBlob,
    decodeBlobToImage,
    imageToCanvas,
    LRUImageCache
} from "./canvas.js";
import {
    clearAllPhotos as dbClearAllPhotos,
    deletePhoto as dbDeletePhoto,
    getAllPhotos as dbGetAllPhotos,
    savePhoto as dbSavePhoto,
    updatePhoto as dbUpdatePhoto
} from "./db.js";
import {
    clearCachedModel,
    loadLocalModelFile,
    loadYuNetModelBuffer
} from "./face-model.js";
import {
    createPinFromLayer,
    extractLayerParams,
    hasPendingPins,
    loadPinnedEffects,
    savePinnedEffects,
    syncPinnedEffectsForPhoto
} from "./pin-utils.js";
import {
    createLayer,
    EFFECT_SPECS,
    EXT_BY_MIME,
    formatCliCommand,
    parseEffects
} from "./specs.js";
import {
    analyzeInWorker,
    autoCropInWorker,
    autoRotateInWorker,
    detectFacesInWorker,
    initFaceModelInWorker,
    runInWorker
} from "./worker-client.js";
import { buildZipBlob } from "./zip.js";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|avif|gif|bmp|tiff?)$/i;
const THEME_STORAGE_KEY = "frotos:theme";

// Non-reactive storage for large binary blobs and decoded RGBA buffers
// so Vue never proxies Uint8ClampedArrays or fails structured cloning in Workers.
const rawBlobs = new Map(); // id -> { origBlob, editedBlob, thumbBlob }
const imageCache = new LRUImageCache(6);

let layerSeq = 0;
function makeLayerId() {
    layerSeq += 1;
    return `ly_${Date.now().toString(36)}_${layerSeq}`;
}

function loadTheme() {
    if (typeof localStorage === "undefined") return "dark";
    try {
        return localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
    } catch {
        return "dark";
    }
}

function applyThemeDom(theme) {
    if (typeof document !== "undefined") {
        document.documentElement.dataset.theme = theme;
    }
}

function toPlainEffectsPayload(effectsList) {
    return effectsList
        .filter((ef) => ef.enabled !== false)
        .map((ef) => ({
            type: ef.type,
            ...extractLayerParams(ef)
        }));
}

function cloneLayerForStorage(layer) {
    const out = {
        type: layer.type,
        ...extractLayerParams(layer)
    };
    if (layer.id) out.id = layer.id;
    if (layer.enabled !== undefined) out.enabled = layer.enabled;
    if (layer.pinId) out.pinId = layer.pinId;
    if (layer.pinVersion !== undefined) out.pinVersion = layer.pinVersion;
    if (layer.collapsed !== undefined) out.collapsed = layer.collapsed;
    if (layer.autoResolved !== undefined) out.autoResolved = layer.autoResolved;
    return out;
}

function normalizeLayers(list) {
    return list.map((ef) => ({
        ...ef,
        id: ef.id || makeLayerId(),
        enabled: ef.enabled !== false,
        collapsed: Boolean(ef.collapsed)
    }));
}

function naturalCompare(a, b) {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function getOutputFilename(name, mimeType, suffix = "-edited") {
    const dotIdx = name.lastIndexOf(".");
    const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
    const ext = EXT_BY_MIME[mimeType] || (dotIdx > 0 ? name.slice(dotIdx) : ".png");
    return `${base}${suffix}${ext}`;
}

function triggerDownload(url, filename) {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
}

const initialTheme = loadTheme();
applyThemeDom(initialTheme);

export const state = reactive({
    photos: [],
    selectedId: null,
    selectedIds: new Set(),
    pinnedEffects: loadPinnedEffects(),
    copiedEffects: null,
    viewMode: "normal", // "normal" | "split" | "side-by-side"
    compareOriginal: false,
    cropOverlayLayerId: null,
    cropBaseTick: 0,
    activeSidebarTab: "effects", // "effects" | "info"
    theme: initialTheme,
    renderTick: 0,
    analysisLoading: false,
    faceDetectLoading: false,
    showFaceOverlay: false,
    faceModel: {
        status: "idle", // "idle" | "downloading" | "initializing" | "ready" | "error"
        progress: 0,
        source: "",
        error: ""
    },
    importingCount: 0,
    toast: null,
    filter: "all", // "all" | "edited" | "pending" | "blurry"
    sortBy: "order", // "order" | "name" | "score" | "size"
    filmstripMode: "strip", // "strip" | "grid"
    batch: {
        open: false,
        running: false,
        paused: false,
        cancelled: false,
        currentIndex: 0,
        total: 0,
        currentName: "",
        succeeded: 0,
        skipped: 0,
        failed: 0,
        startedAt: 0,
        avgMs: 0,
        lastZipUrl: null,
        lastZipName: "",
        log: []
    }
});

let toastTimer = null;
function showToast(text, kind = "info", duration = 2400) {
    state.toast = { text, kind };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        state.toast = null;
    }, duration);
}

const selectedPhoto = computed(
    () => state.photos.find((p) => p.id === state.selectedId) || null
);

const filteredPhotos = computed(() => {
    let list = state.photos.slice();
    if (state.filter === "edited") {
        list = list.filter((p) => p.effectsList.length > 0);
    } else if (state.filter === "pending") {
        list = list.filter((p) => hasPendingPins(p, state.pinnedEffects));
    } else if (state.filter === "blurry") {
        list = list.filter((p) => p.analysis?.sharpness?.blurry);
    }

    if (state.sortBy === "name") {
        list.sort((a, b) => naturalCompare(a.name, b.name));
    } else if (state.sortBy === "score") {
        list.sort((a, b) => (b.analysis?.score ?? -1) - (a.analysis?.score ?? -1));
    } else if (state.sortBy === "size") {
        list.sort((a, b) => (b.size || 0) - (a.size || 0));
    }
    return list;
});

function getCachedImages(id) {
    return imageCache.get(id);
}

function getDisplayImage(id) {
    const entry = imageCache.get(id);
    if (!entry) return null;
    return entry.renderedImage || entry.origImage || null;
}

function getOriginalImage(id) {
    return imageCache.get(id)?.origImage || null;
}

function getCropBaseImage(id) {
    return imageCache.get(id)?.cropBaseImage || getOriginalImage(id);
}

async function ensureOrigImage(photo) {
    const entry = imageCache.ensure(photo.id);
    if (entry.origImage) return entry.origImage;
    const blobs = rawBlobs.get(photo.id);
    if (!blobs?.origBlob) return null;
    if (!entry.origPromise) {
        entry.origPromise = decodeBlobToImage(blobs.origBlob).then((img) => {
            entry.origImage = img;
            entry.origPromise = null;
            if (!photo.width || !photo.height) {
                photo.width = img.width;
                photo.height = img.height;
            }
            imageCache.evict(state.selectedId);
            return img;
        });
    }
    return entry.origPromise;
}

function revokePhotoUrls(photo) {
    if (photo.editedUrl && photo.editedUrl !== photo.origUrl) URL.revokeObjectURL(photo.editedUrl);
    if (photo.thumbUrl && photo.thumbUrl !== photo.origUrl && photo.thumbUrl !== photo.editedUrl) {
        URL.revokeObjectURL(photo.thumbUrl);
    }
    if (photo.origUrl) URL.revokeObjectURL(photo.origUrl);
}

function buildRecord(photo, blobs) {
    const rec = {
        id: photo.id,
        name: photo.name,
        type: photo.type,
        size: photo.size,
        at: photo.at,
        width: photo.width || 0,
        height: photo.height || 0,
        outWidth: photo.outWidth || photo.width || 0,
        outHeight: photo.outHeight || photo.height || 0,
        effects: JSON.stringify(photo.effectsList.map(cloneLayerForStorage)),
        dismissedPinIds: Array.isArray(photo.dismissedPinIds) ? [...photo.dismissedPinIds] : [],
        analysis: photo.analysis ? JSON.parse(JSON.stringify(photo.analysis)) : null,
        analysisKey: photo.analysisKey || null,
        blob: blobs.origBlob
    };
    if (blobs.editedBlob) rec.editedBlob = blobs.editedBlob;
    if (blobs.thumbBlob) rec.thumbBlob = blobs.thumbBlob;
    return rec;
}

async function persistPhoto(photo, { includeBlobs = true } = {}) {
    if (photo.deleted) return;
    const blobs = rawBlobs.get(photo.id);
    if (!blobs) return;

    if (includeBlobs) {
        const activeLayers = photo.effectsList.filter((ef) => ef.enabled !== false);
        if (activeLayers.length === 0) {
            if (photo.editedUrl && photo.editedUrl !== photo.origUrl) URL.revokeObjectURL(photo.editedUrl);
            delete blobs.editedBlob;
            photo.editedUrl = null;
            photo.outWidth = photo.width;
            photo.outHeight = photo.height;
            const origThumb = await createThumbnailBlob(blobs.origBlob, 240);
            if (origThumb?.blob) {
                blobs.thumbBlob = origThumb.blob;
                if (photo.thumbUrl && photo.thumbUrl !== photo.origUrl) URL.revokeObjectURL(photo.thumbUrl);
                photo.thumbUrl = URL.createObjectURL(origThumb.blob);
            }
        } else {
            const rendered = imageCache.get(photo.id)?.renderedImage;
            if (rendered) {
                const canvas = imageToCanvas(rendered);
                const editedBlob = await canvasToBlob(canvas, photo.type || "image/png");
                if (photo.deleted) return;
                if (editedBlob) {
                    blobs.editedBlob = editedBlob;
                    if (photo.editedUrl && photo.editedUrl !== photo.origUrl) URL.revokeObjectURL(photo.editedUrl);
                    photo.editedUrl = URL.createObjectURL(editedBlob);
                }
                const thumb = await createThumbnailBlob(rendered, 240);
                if (thumb?.blob) {
                    blobs.thumbBlob = thumb.blob;
                    if (photo.thumbUrl && photo.thumbUrl !== photo.origUrl) URL.revokeObjectURL(photo.thumbUrl);
                    photo.thumbUrl = URL.createObjectURL(thumb.blob);
                }
            }
        }
    }

    if (photo.deleted) return;
    photo.effects = JSON.stringify(photo.effectsList.map(cloneLayerForStorage));
    await dbUpdatePhoto(buildRecord(photo, blobs));
}

async function computeCropBaseImage(photo, layerId) {
    const orig = await ensureOrigImage(photo);
    if (!orig) return null;
    const idx = photo.effectsList.findIndex((ef) => ef.id === layerId);
    const prior = idx > 0 ? photo.effectsList.slice(0, idx) : [];
    const payload = toPlainEffectsPayload(prior);
    if (payload.length === 0) return orig;
    const res = await runInWorker(orig, payload, { persist: false, key: `cropbase:${photo.id}` });
    return res?.result || orig;
}

let modelLoadPromise = null;

function getOrtWasmPaths() {
    const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL
        ? import.meta.env.BASE_URL
        : "/";
    return `${base.endsWith("/") ? base : `${base}/`}ort/`;
}

async function initWorkerWithModelBuffer(buffer, source, { silent = false } = {}) {
    state.faceModel.status = "initializing";
    state.faceModel.progress = 100;
    state.faceModel.source = source;
    state.faceModel.error = "";
    const copy = buffer.slice(0);
    await initFaceModelInWorker(copy, getOrtWasmPaths());
    state.faceModel.status = "ready";
    if (!silent) {
        showToast(`YuNet face model ready (${source})`, "success");
    }
    return true;
}

async function ensureFaceModel({ force = false, silent = false } = {}) {
    if (state.faceModel.status === "ready" && !force) return true;
    if (modelLoadPromise && !force) return modelLoadPromise;

    modelLoadPromise = (async () => {
        try {
            state.faceModel.status = "downloading";
            state.faceModel.progress = 0;
            state.faceModel.error = "";
            const { buffer, source } = await loadYuNetModelBuffer({
                force,
                onProgress: ({ percent, source: src }) => {
                    state.faceModel.progress = percent;
                    state.faceModel.source = src;
                }
            });
            return await initWorkerWithModelBuffer(buffer, source, { silent });
        } catch (err) {
            state.faceModel.status = "error";
            state.faceModel.error = err?.message || "Failed to load YuNet face model.";
            if (!silent) {
                showToast(state.faceModel.error, "warn", 4200);
            }
            return false;
        } finally {
            modelLoadPromise = null;
        }
    })();

    return modelLoadPromise;
}

async function importCustomFaceModel(file) {
    try {
        state.faceModel.status = "initializing";
        state.faceModel.error = "";
        const { buffer, source, checksumOk } = await loadLocalModelFile(file);
        await initWorkerWithModelBuffer(buffer, source, { silent: true });
        showToast(
            checksumOk
                ? "Loaded & verified local YuNet model"
                : "Loaded custom ONNX model (checksum skipped)",
            checksumOk ? "success" : "pin"
        );
        return true;
    } catch (err) {
        state.faceModel.status = "error";
        state.faceModel.error = err?.message || "Failed to load model file.";
        showToast(state.faceModel.error, "warn", 4000);
        return false;
    }
}

async function clearFaceModelCache() {
    await clearCachedModel();
    state.faceModel.status = "idle";
    state.faceModel.progress = 0;
    state.faceModel.source = "";
    state.faceModel.error = "";
    showToast("Cleared cached face model", "info");
}

async function resolveAutoRotateLayer(photo, layer, layerIdx) {
    const modelReady = await ensureFaceModel();
    if (!modelReady) return false;
    const orig = await ensureOrigImage(photo);
    if (!orig) return false;
    const prior = layerIdx > 0 ? photo.effectsList.slice(0, layerIdx) : [];
    const payload = toPlainEffectsPayload(prior);
    let baseImage = orig;
    if (payload.length > 0) {
        const priorRes = await runInWorker(orig, payload, {
            persist: false,
            key: `autorotate-prep:${photo.id}`
        });
        if (!priorRes) return false;
        baseImage = priorRes.result;
    }

    const res = await autoRotateInWorker(
        baseImage,
        {},
        { key: `autorotate:${photo.id}:${layer.id}` }
    );
    if (!res?.result || photo.deleted) return false;
    layer.angle = res.result.angle;
    layer.autoResolved = true;
    return res.result;
}

async function resolveAutoCropLayer(photo, layer, layerIdx) {
    const orig = await ensureOrigImage(photo);
    if (!orig) return false;
    const prior = layerIdx > 0 ? photo.effectsList.slice(0, layerIdx) : [];
    const payload = toPlainEffectsPayload(prior);
    let baseImage = orig;
    if (payload.length > 0) {
        const priorRes = await runInWorker(orig, payload, {
            persist: false,
            key: `autocrop-prep:${photo.id}`
        });
        if (!priorRes) return false;
        baseImage = priorRes.result;
    }

    const res = await autoCropInWorker(
        baseImage,
        { ratio: layer.ratio || undefined, useFace: state.faceModel.status === "ready" },
        { key: `autocrop:${photo.id}:${layer.id}` }
    );
    if (!res?.result || photo.deleted) return false;
    const ac = res.result;
    layer.x = Math.max(0, Math.min(99, Math.round(ac.x)));
    layer.y = Math.max(0, Math.min(99, Math.round(ac.y)));
    layer.width = Math.max(1, Math.min(100 - layer.x, Math.round(ac.width)));
    layer.height = Math.max(1, Math.min(100 - layer.y, Math.round(ac.height)));
    layer.autoResolved = true;
    return ac;
}

async function applyPipeline(
    photo,
    {
        persist = false,
        allowBackground = false,
        forceAutoCrop = false,
        forceAutoRotate = false,
        skipEvict = false
    } = {}
) {
    if (!photo || photo.deleted) return null;
    if (!persist && !allowBackground && state.selectedId !== photo.id) return null;

    const orig = await ensureOrigImage(photo);
    if (!orig || photo.deleted) return null;
    if (!persist && !allowBackground && state.selectedId !== photo.id) return null;

    photo.processing = true;
    try {
        // Lazily resolve any enabled rotate/crop layers marked auto per photo
        for (let i = 0; i < photo.effectsList.length; i++) {
            const layer = photo.effectsList[i];
            if (layer.enabled === false) continue;
            if (layer.type === "rotate" && layer.auto === true && (forceAutoRotate || !layer.autoResolved)) {
                await resolveAutoRotateLayer(photo, layer, i);
                if (photo.deleted) return null;
            }
            if (layer.type === "crop" && layer.auto === true && (forceAutoCrop || !layer.autoResolved)) {
                await ensureFaceModel({ silent: true });
                await resolveAutoCropLayer(photo, layer, i);
                if (photo.deleted) return null;
            }
        }

        const payload = toPlainEffectsPayload(photo.effectsList);
        let result;
        let elapsedMs = 0;
        if (payload.length === 0) {
            result = orig;
        } else {
            const res = await runInWorker(orig, payload, { persist, key: photo.id });
            if (!res || photo.deleted) return null;
            result = res.result;
            elapsedMs = res.elapsedMs;
        }

        const entry = imageCache.ensure(photo.id);
        entry.renderedImage = result;
        photo.outWidth = result.width;
        photo.outHeight = result.height;
        photo.lastElapsedMs = elapsedMs;
        photo.faces = null;

        if (state.selectedId === photo.id) {
            state.renderTick += 1;
        }

        if (persist) {
            await persistPhoto(photo, { includeBlobs: true });
            if (state.selectedId === photo.id && state.activeSidebarTab === "info") {
                requestAnalysis(photo);
            }
        }

        if (!skipEvict) {
            imageCache.evict(state.selectedId);
        }
        return result;
    } finally {
        photo.processing = false;
    }
}

async function requestAnalysis(photo, { force = false } = {}) {
    if (!photo || photo.deleted) return null;
    const key = JSON.stringify(toPlainEffectsPayload(photo.effectsList));
    if (!force && photo.analysis && photo.analysisKey === key) {
        return photo.analysis;
    }

    let img = getDisplayImage(photo.id);
    if (!img) {
        img = await ensureOrigImage(photo);
    }
    if (!img || photo.deleted) return null;

    const isCurrent = state.selectedId === photo.id;
    if (isCurrent) state.analysisLoading = true;
    try {
        const res = await analyzeInWorker(img, {}, { key: `analyze:${photo.id}` });
        if (!res?.result || photo.deleted) return null;
        photo.analysis = res.result;
        photo.analysisKey = key;
        await persistPhoto(photo, { includeBlobs: false });
        return res.result;
    } finally {
        if (isCurrent) state.analysisLoading = false;
    }
}

function hydratePhotoRecord(record) {
    const origBlob = record.blob;
    const editedBlob = record.editedBlob || null;
    const thumbBlob = record.thumbBlob || null;
    const origUrl = URL.createObjectURL(origBlob);
    const editedUrl = editedBlob ? URL.createObjectURL(editedBlob) : null;
    const thumbUrl = thumbBlob ? URL.createObjectURL(thumbBlob) : (editedUrl || origUrl);
    rawBlobs.set(record.id, { origBlob, editedBlob, thumbBlob });

    const effectsList = normalizeLayers(parseEffects(record.effects));
    return {
        id: record.id,
        name: record.name,
        type: record.type || "image/png",
        size: record.size || 0,
        at: record.at || Date.now(),
        width: record.width || 0,
        height: record.height || 0,
        outWidth: record.outWidth || record.width || 0,
        outHeight: record.outHeight || record.height || 0,
        effects: JSON.stringify(effectsList.map(cloneLayerForStorage)),
        effectsList,
        dismissedPinIds: Array.isArray(record.dismissedPinIds) ? record.dismissedPinIds : [],
        analysis: record.analysis || null,
        analysisKey: record.analysisKey || null,
        faces: null,
        origUrl,
        editedUrl,
        thumbUrl,
        lastElapsedMs: null,
        processing: false,
        batchStatus: null,
        deleted: false
    };
}

async function init() {
    const records = await dbGetAllPhotos();
    state.photos = records.map(hydratePhotoRecord);
    if (state.photos.length > 0 && !state.selectedId) {
        await selectPhoto(state.photos[0].id);
    }
}

async function importFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => {
        if (!f) return false;
        if (f.type && f.type.startsWith("image/")) return true;
        return IMAGE_EXT_RE.test(f.name || "");
    });
    if (files.length === 0) {
        showToast("No image files found", "warn");
        return;
    }

    files.sort((a, b) => naturalCompare(a.name, b.name));
    state.importingCount = files.length;
    let firstAddedId = null;

    try {
        for (const file of files) {
            const buffer = await file.arrayBuffer();
            const mime = file.type || (file.name.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg");
            const blob = new Blob([buffer], { type: mime });
            let thumbBlob = null;
            let width = 0;
            let height = 0;
            try {
                const thumb = await createThumbnailBlob(blob, 240);
                if (thumb) {
                    thumbBlob = thumb.blob;
                    width = thumb.width;
                    height = thumb.height;
                }
            } catch {
                // Keep importing even if thumbnail decode fails
            }

            const record = {
                name: file.name,
                type: mime,
                size: file.size,
                at: Date.now(),
                width,
                height,
                outWidth: width,
                outHeight: height,
                effects: JSON.stringify([]),
                dismissedPinIds: [],
                analysis: null,
                analysisKey: null,
                blob,
                thumbBlob
            };
            const id = await dbSavePhoto(record);
            const photo = hydratePhotoRecord({ id, ...record });
            state.photos.push(photo);
            if (firstAddedId === null) firstAddedId = id;
            state.importingCount = Math.max(0, state.importingCount - 1);
        }

        showToast(`Imported ${files.length} photo${files.length === 1 ? "" : "s"}`, "success");
        // Select only the first newly imported photo; pinned effects apply lazily ONLY on visit!
        if (firstAddedId !== null) {
            await selectPhoto(firstAddedId);
        }
    } finally {
        state.importingCount = 0;
    }
}

async function selectPhoto(id) {
    const photo = state.photos.find((p) => p.id === id);
    if (!photo) {
        state.selectedId = null;
        return;
    }

    state.selectedId = id;
    state.cropOverlayLayerId = null;
    state.compareOriginal = false;

    // Lazy Pin Effects: apply pinned effects ONLY when visiting this photo
    const pinSync = syncPinnedEffectsForPhoto(photo, state.pinnedEffects, makeLayerId);
    if (pinSync.changed) {
        photo.effectsList = pinSync.layers;
        photo.analysisKey = null;
        const total = pinSync.addedCount + pinSync.updatedCount;
        showToast(
            `Pinned: ${pinSync.addedCount > 0 ? `applied ${pinSync.addedCount}` : ""}${pinSync.addedCount > 0 && pinSync.updatedCount > 0 ? ", " : ""}${pinSync.updatedCount > 0 ? `updated ${pinSync.updatedCount}` : ""} effect${total === 1 ? "" : "s"}`,
            "pin"
        );
        await applyPipeline(photo, { persist: true, forceAutoCrop: pinSync.addedCount > 0, forceAutoRotate: pinSync.addedCount > 0 });
        return;
    }

    const cached = imageCache.get(photo.id);
    if (cached?.renderedImage) {
        state.renderTick += 1;
        if (state.activeSidebarTab === "info") requestAnalysis(photo);
        return;
    }

    const blobs = rawBlobs.get(photo.id);
    if (blobs?.editedBlob && photo.effectsList.length > 0) {
        const [edited] = await Promise.all([decodeBlobToImage(blobs.editedBlob), ensureOrigImage(photo)]);
        if (state.selectedId !== photo.id) return;
        const entry = imageCache.ensure(photo.id);
        entry.renderedImage = edited;
        photo.outWidth = edited.width;
        photo.outHeight = edited.height;
        state.renderTick += 1;
    } else {
        await applyPipeline(photo, { persist: false });
    }

    if (state.selectedId === photo.id && state.activeSidebarTab === "info") {
        requestAnalysis(photo);
    }
}

function navigatePhoto(delta) {
    const list = filteredPhotos.value;
    if (list.length === 0) return;
    const idx = list.findIndex((p) => p.id === state.selectedId);
    if (idx === -1) {
        selectPhoto(list[0].id);
        return;
    }
    const nextIdx = (idx + delta + list.length) % list.length;
    selectPhoto(list[nextIdx].id);
}

async function removePhoto(id) {
    const idx = state.photos.findIndex((p) => p.id === id);
    if (idx === -1) return;
    const photo = state.photos[idx];
    photo.deleted = true;
    await dbDeletePhoto(id);
    revokePhotoUrls(photo);
    rawBlobs.delete(id);
    imageCache.delete(id);
    state.selectedIds.delete(id);
    state.photos.splice(idx, 1);

    if (state.selectedId === id) {
        const next = state.photos[Math.min(idx, state.photos.length - 1)];
        if (next) await selectPhoto(next.id);
        else state.selectedId = null;
    }
}

async function clearAllPhotos() {
    for (const photo of state.photos) {
        photo.deleted = true;
        revokePhotoUrls(photo);
    }
    await dbClearAllPhotos();
    rawBlobs.clear();
    imageCache.clear();
    state.photos = [];
    state.selectedId = null;
    state.selectedIds.clear();
    state.cropOverlayLayerId = null;
    state.renderTick += 1;
    showToast("Cleared all photos", "info");
}

function toggleSelectPhotoId(id) {
    if (state.selectedIds.has(id)) state.selectedIds.delete(id);
    else state.selectedIds.add(id);
}

function selectAllFiltered() {
    for (const p of filteredPhotos.value) {
        state.selectedIds.add(p.id);
    }
}

function clearSelection() {
    state.selectedIds.clear();
}

// --- Inline Effect Stack Actions ---

async function addEffect(type) {
    const photo = selectedPhoto.value;
    if (!photo || !EFFECT_SPECS[type]) return;
    const layer = {
        ...createLayer(type),
        id: makeLayerId(),
        enabled: true,
        collapsed: false
    };
    photo.effectsList.push(layer);
    photo.analysisKey = null;

    if (type === "crop") {
        await openCropOverlay(layer.id);
    }
    if (type === "balance" || type === "blur" || type === "grain") {
        await applyPipeline(photo, { persist: true });
    } else {
        await persistPhoto(photo, { includeBlobs: false });
    }
}

function syncGlobalPinFromLayer(layer) {
    if (!layer?.pinId) return;
    const pin = state.pinnedEffects.find((p) => p.pinId === layer.pinId);
    if (!pin) return;
    const params = extractLayerParams(layer);
    Object.assign(pin, params);
    pin.version += 1;
    layer.pinVersion = pin.version;
    savePinnedEffects(state.pinnedEffects);
}

async function updateLayer(layerId, patch, { commit = false, syncPin = true } = {}) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const layer = photo.effectsList.find((l) => l.id === layerId);
    if (!layer) return;

    Object.assign(layer, patch);
    photo.analysisKey = null;
    if (commit && syncPin && layer.pinId) {
        syncGlobalPinFromLayer(layer);
    }

    if (state.cropOverlayLayerId === layerId) {
        state.cropBaseTick += 1;
        if (commit) {
            await applyPipeline(photo, { persist: true });
        }
        return;
    }

    await applyPipeline(photo, { persist: commit });
}

async function toggleLayerEnabled(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const layer = photo.effectsList.find((l) => l.id === layerId);
    if (!layer) return;
    layer.enabled = layer.enabled === false;
    photo.analysisKey = null;
    await applyPipeline(photo, { persist: true });
}

function toggleLayerCollapsed(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const layer = photo.effectsList.find((l) => l.id === layerId);
    if (!layer) return;
    layer.collapsed = !layer.collapsed;
}

function setAllLayersCollapsed(collapsed) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    for (const layer of photo.effectsList) {
        layer.collapsed = collapsed;
    }
}

async function reorderLayers(fromIdx, toIdx) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= photo.effectsList.length || toIdx >= photo.effectsList.length) {
        return;
    }
    const [moved] = photo.effectsList.splice(fromIdx, 1);
    photo.effectsList.splice(toIdx, 0, moved);
    photo.analysisKey = null;
    if (state.cropOverlayLayerId) {
        const base = await computeCropBaseImage(photo, state.cropOverlayLayerId);
        if (base) {
            imageCache.ensure(photo.id).cropBaseImage = base;
            state.cropBaseTick += 1;
        }
    }
    await applyPipeline(photo, { persist: true });
}

async function duplicateLayer(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const idx = photo.effectsList.findIndex((l) => l.id === layerId);
    if (idx === -1) return;
    const src = photo.effectsList[idx];
    const copy = {
        ...createLayer(src.type, extractLayerParams(src)),
        id: makeLayerId(),
        enabled: src.enabled !== false,
        collapsed: false
    };
    photo.effectsList.splice(idx + 1, 0, copy);
    photo.analysisKey = null;
    await applyPipeline(photo, { persist: true });
}

async function resetLayer(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const layer = photo.effectsList.find((l) => l.id === layerId);
    if (!layer) return;
    const spec = EFFECT_SPECS[layer.type];
    Object.assign(layer, spec.defaults);
    if (layer.type === "crop" || layer.type === "rotate") {
        layer.auto = false;
        layer.autoResolved = false;
    }
    if (layer.pinId) syncGlobalPinFromLayer(layer);
    photo.analysisKey = null;
    if (state.cropOverlayLayerId === layerId) state.cropBaseTick += 1;
    await applyPipeline(photo, { persist: true });
}

async function removeLayer(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const idx = photo.effectsList.findIndex((l) => l.id === layerId);
    if (idx === -1) return;
    const [removed] = photo.effectsList.splice(idx, 1);
    if (removed.pinId && !photo.dismissedPinIds.includes(removed.pinId)) {
        photo.dismissedPinIds.push(removed.pinId);
    }
    if (state.cropOverlayLayerId === layerId) {
        state.cropOverlayLayerId = null;
    }
    photo.analysisKey = null;
    await applyPipeline(photo, { persist: true });
}

async function clearAllEffects() {
    const photo = selectedPhoto.value;
    if (!photo) return;
    for (const layer of photo.effectsList) {
        if (layer.pinId && !photo.dismissedPinIds.includes(layer.pinId)) {
            photo.dismissedPinIds.push(layer.pinId);
        }
    }
    photo.effectsList = [];
    state.cropOverlayLayerId = null;
    photo.analysisKey = null;
    await applyPipeline(photo, { persist: true });
}

function copyEffects() {
    const photo = selectedPhoto.value;
    if (!photo || photo.effectsList.length === 0) return;
    state.copiedEffects = photo.effectsList.map((l) => ({
        type: l.type,
        enabled: l.enabled !== false,
        ...extractLayerParams(l)
    }));
    showToast(`Copied ${state.copiedEffects.length} effect(s)`, "info");
}

async function pasteEffects() {
    const photo = selectedPhoto.value;
    if (!photo || !state.copiedEffects || state.copiedEffects.length === 0) return;
    photo.effectsList = state.copiedEffects.map((l) => ({
        ...createLayer(l.type, extractLayerParams(l)),
        id: makeLayerId(),
        enabled: l.enabled !== false,
        collapsed: false
    }));
    photo.analysisKey = null;
    await applyPipeline(photo, { persist: true });
    showToast(`Pasted ${photo.effectsList.length} effect(s)`, "success");
}

// --- Pin Effects (Lazy: NEVER pre-applies to other photos!) ---

async function pinLayer(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const layer = photo.effectsList.find((l) => l.id === layerId);
    if (!layer) return;

    if (layer.pinId) {
        unpinById(layer.pinId);
        return;
    }

    const pin = createPinFromLayer(layer);
    layer.pinId = pin.pinId;
    layer.pinVersion = pin.version;
    photo.dismissedPinIds = photo.dismissedPinIds.filter((id) => id !== pin.pinId);
    state.pinnedEffects.push(pin);
    savePinnedEffects(state.pinnedEffects);
    await persistPhoto(photo, { includeBlobs: false });
    showToast(`Pinned ${EFFECT_SPECS[layer.type].label} (applies lazily on visit)`, "pin");
}

function unpinById(pinId) {
    const idx = state.pinnedEffects.findIndex((p) => p.pinId === pinId);
    if (idx !== -1) state.pinnedEffects.splice(idx, 1);
    savePinnedEffects(state.pinnedEffects);

    // Detach link from currently viewed photo only (keep layer local)
    const photo = selectedPhoto.value;
    if (photo) {
        for (const layer of photo.effectsList) {
            if (layer.pinId === pinId) {
                delete layer.pinId;
                delete layer.pinVersion;
            }
        }
        persistPhoto(photo, { includeBlobs: false });
    }
    showToast("Unpinned effect", "info");
}

async function detachLayer(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const layer = photo.effectsList.find((l) => l.id === layerId);
    if (!layer?.pinId) return;
    const pid = layer.pinId;
    delete layer.pinId;
    delete layer.pinVersion;
    if (!photo.dismissedPinIds.includes(pid)) {
        photo.dismissedPinIds.push(pid);
    }
    await persistPhoto(photo, { includeBlobs: false });
    showToast("Detached locally (global pin unchanged)", "info");
}

async function pinCurrentStack() {
    const photo = selectedPhoto.value;
    if (!photo) return;
    let count = 0;
    for (const layer of photo.effectsList) {
        if (layer.enabled === false || layer.pinId) continue;
        const pin = createPinFromLayer(layer);
        layer.pinId = pin.pinId;
        layer.pinVersion = pin.version;
        photo.dismissedPinIds = photo.dismissedPinIds.filter((id) => id !== pin.pinId);
        state.pinnedEffects.push(pin);
        count += 1;
    }
    if (count > 0) {
        savePinnedEffects(state.pinnedEffects);
        await persistPhoto(photo, { includeBlobs: false });
        showToast(`Pinned ${count} effect(s) (applies lazily on visit)`, "pin");
    }
}

function unpinAll() {
    state.pinnedEffects = [];
    savePinnedEffects([]);
    const photo = selectedPhoto.value;
    if (photo) {
        for (const layer of photo.effectsList) {
            delete layer.pinId;
            delete layer.pinVersion;
        }
        persistPhoto(photo, { includeBlobs: false });
    }
    showToast("Cleared all pinned effects", "info");
}

async function resyncPinsForSelectedPhoto() {
    const photo = selectedPhoto.value;
    if (!photo || state.pinnedEffects.length === 0) return;
    photo.dismissedPinIds = [];
    const pinSync = syncPinnedEffectsForPhoto(photo, state.pinnedEffects, makeLayerId);
    if (pinSync.changed) {
        photo.effectsList = pinSync.layers;
        photo.analysisKey = null;
        await applyPipeline(photo, {
            persist: true,
            forceAutoCrop: pinSync.addedCount > 0,
            forceAutoRotate: pinSync.addedCount > 0
        });
        showToast("Re-applied pinned effects to this photo", "pin");
    } else {
        await persistPhoto(photo, { includeBlobs: false });
        showToast("All pinned effects are already applied", "info");
    }
}

// --- Crop Stage ---

async function openCropOverlay(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    if (state.cropOverlayLayerId === layerId) {
        await closeCropOverlay();
        return;
    }
    const base = await computeCropBaseImage(photo, layerId);
    if (!base || state.selectedId !== photo.id) return;
    imageCache.ensure(photo.id).cropBaseImage = base;
    state.cropOverlayLayerId = layerId;
    state.cropBaseTick += 1;
}

async function closeCropOverlay() {
    const photo = selectedPhoto.value;
    state.cropOverlayLayerId = null;
    if (photo) {
        imageCache.ensure(photo.id).cropBaseImage = null;
        await applyPipeline(photo, { persist: true });
    }
}

async function runAutoRotateOnLayer(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const idx = photo.effectsList.findIndex((l) => l.id === layerId);
    if (idx === -1) return;
    const layer = photo.effectsList[idx];
    photo.processing = true;
    try {
        const res = await resolveAutoRotateLayer(photo, layer, idx);
        if (res) {
            photo.analysisKey = null;
            await applyPipeline(photo, { persist: true });
            const confPct = Math.round((res.confidence || 0) * 100);
            showToast(
                res.angle === 0 && res.confidence === 0
                    ? "Auto rotate: no upright face detected (0°)"
                    : `Auto rotate: ${res.angle}° (${confPct}% conf)`,
                res.angle !== 0 ? "success" : "info"
            );
        }
    } finally {
        photo.processing = false;
    }
}

async function runAutoCropOnLayer(layerId) {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const idx = photo.effectsList.findIndex((l) => l.id === layerId);
    if (idx === -1) return;
    const layer = photo.effectsList[idx];
    photo.processing = true;
    try {
        await ensureFaceModel({ silent: true });
        const ac = await resolveAutoCropLayer(photo, layer, idx);
        if (ac) {
            photo.analysisKey = null;
            if (state.cropOverlayLayerId === layerId) {
                state.cropBaseTick += 1;
            }
            await applyPipeline(photo, { persist: true });
            const faceNote = ac.usedFaceModel
                ? (ac.facesCount > 0 ? ` · ${ac.facesCount} face${ac.facesCount === 1 ? "" : "s"}` : " · no faces")
                : "";
            showToast(`Auto crop: ${layer.width}%×${layer.height}%${faceNote}`, "success");
        }
    } finally {
        photo.processing = false;
    }
}

async function runFaceDetection(photo = selectedPhoto.value) {
    if (!photo || photo.deleted) return null;
    const ok = await ensureFaceModel();
    if (!ok) return null;
    let img = getDisplayImage(photo.id);
    if (!img) img = await ensureOrigImage(photo);
    if (!img || photo.deleted) return null;

    const isCurrent = state.selectedId === photo.id;
    if (isCurrent) state.faceDetectLoading = true;
    try {
        const res = await detectFacesInWorker(img, {}, { key: `faces:${photo.id}` });
        const faces = res?.result?.faces || [];
        photo.faces = faces;
        state.showFaceOverlay = true;
        showToast(
            faces.length > 0
                ? `Detected ${faces.length} face${faces.length === 1 ? "" : "s"}`
                : "No faces detected",
            faces.length > 0 ? "success" : "info"
        );
        return faces;
    } catch (err) {
        showToast(err?.message || "Face detection failed", "warn");
        return null;
    } finally {
        if (isCurrent) state.faceDetectLoading = false;
    }
}

// --- Export & CLI ---

async function exportCurrentPhoto() {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const rendered = (await ensureOrigImage(photo)) && (getDisplayImage(photo.id) || (await applyPipeline(photo, { persist: false })));
    if (!rendered) return;
    const mime = photo.type || "image/png";
    const blob = await canvasToBlob(imageToCanvas(rendered), mime);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    triggerDownload(url, getOutputFilename(photo.name, blob.type || mime));
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast("Exported photo", "success");
}

function getCliCommand() {
    const photo = selectedPhoto.value;
    if (!photo) return "";
    return formatCliCommand(photo.name, photo.effectsList, photo.type);
}

// --- Theme & View ---

function toggleTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyThemeDom(state.theme);
    try {
        localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    } catch {
        // Ignore
    }
    state.renderTick += 1;
}

function setViewMode(mode) {
    state.viewMode = mode;
    state.renderTick += 1;
}

// --- Batch Auto-Runner ---

function getBatchTargets(scope) {
    if (scope === "selected") {
        return state.photos.filter((p) => state.selectedIds.has(p.id) && !p.deleted);
    }
    if (scope === "pending") {
        return state.photos.filter((p) => hasPendingPins(p, state.pinnedEffects) && !p.deleted);
    }
    if (scope === "unedited") {
        return state.photos.filter((p) => p.effectsList.length === 0 && !p.deleted);
    }
    if (scope === "filtered") {
        return filteredPhotos.value.filter((p) => !p.deleted);
    }
    return state.photos.filter((p) => !p.deleted);
}

function togglePauseBatch() {
    if (!state.batch.running) return;
    state.batch.paused = !state.batch.paused;
}

function cancelBatch() {
    state.batch.cancelled = true;
    state.batch.paused = false;
}

function hasUnresolvedAutoLayer(photo) {
    return photo.effectsList.some(
        (l) => l.enabled !== false && (l.type === "crop" || l.type === "rotate") && l.auto === true && !l.autoResolved
    );
}

async function runBatch(options) {
    if (state.batch.running) return;
    const targets = getBatchTargets(options.scope);
    if (targets.length === 0) {
        showToast("No photos match batch scope", "warn");
        return;
    }

    if (state.batch.lastZipUrl) {
        URL.revokeObjectURL(state.batch.lastZipUrl);
        state.batch.lastZipUrl = null;
    }

    const effectMode = options.effectMode || "keep"; // "pinned" | "current" | "balance" | "keep"
    const mergeMode = options.mergeMode || "sync"; // "sync" | "replace"
    const applyEffects = effectMode !== "keep";

    let sourceTemplate = [];
    if (effectMode === "current" && selectedPhoto.value) {
        sourceTemplate = selectedPhoto.value.effectsList
            .filter((l) => l.enabled !== false)
            .map((l) => ({
                type: l.type,
                enabled: true,
                ...extractLayerParams(l)
            }));
    } else if (effectMode === "balance") {
        sourceTemplate = [createLayer("balance", { strength: 100 })];
    }

    state.batch.running = true;
    state.batch.paused = false;
    state.batch.cancelled = false;
    state.batch.currentIndex = 0;
    state.batch.total = targets.length;
    state.batch.currentName = "";
    state.batch.succeeded = 0;
    state.batch.skipped = 0;
    state.batch.failed = 0;
    state.batch.startedAt = performance.now();
    state.batch.avgMs = 0;
    state.batch.log = [];

    for (const p of state.photos) p.batchStatus = null;

    const zipEntries = [];
    const useFolder = options.exportEnabled && options.exportMode === "folder" && options.dirHandle;
    const useZip = options.exportEnabled && options.exportMode === "zip";
    const needAnalyze = Boolean(options.runAnalyze || (options.exportEnabled && (options.skipBlurry || (options.minScore ?? 0) > 0)));

    const needsFaceModel =
        (effectMode === "pinned" && state.pinnedEffects.some((l) => l.auto === true)) ||
        sourceTemplate.some((l) => l.auto === true) ||
        targets.some((p) => p.effectsList.some((l) => l.enabled !== false && l.auto === true));
    if (needsFaceModel) {
        await ensureFaceModel({ silent: true });
    }

    let processedMsTotal = 0;
    let processedCount = 0;

    try {
        for (let i = 0; i < targets.length; i++) {
            while (state.batch.paused && !state.batch.cancelled) {
                await new Promise((r) => setTimeout(r, 120));
            }
            if (state.batch.cancelled) {
                state.batch.log.unshift(`Cancelled at ${i}/${targets.length}`);
                break;
            }
            const photo = targets[i];
            state.batch.currentIndex = i + 1;
            state.batch.currentName = photo.name;
            photo.batchStatus = "running";
            const itemStart = performance.now();

            try {
                let mutatedEffects = false;

                if (effectMode === "pinned") {
                    if (state.pinnedEffects.length > 0) {
                        if (mergeMode === "replace") {
                            const pinIds = state.pinnedEffects.map((p) => p.pinId);
                            photo.dismissedPinIds = photo.dismissedPinIds.filter((id) => !pinIds.includes(id));
                            photo.effectsList = state.pinnedEffects.map((pin) => ({
                                ...createLayer(pin.type, extractLayerParams(pin)),
                                id: makeLayerId(),
                                enabled: true,
                                collapsed: false,
                                pinId: pin.pinId,
                                pinVersion: pin.version,
                                autoResolved: false
                            }));
                            photo.analysisKey = null;
                            mutatedEffects = true;
                        } else {
                            const pinSync = syncPinnedEffectsForPhoto(photo, state.pinnedEffects, makeLayerId);
                            if (pinSync.changed) {
                                photo.effectsList = pinSync.layers;
                                photo.analysisKey = null;
                                mutatedEffects = true;
                            }
                        }
                    }
                } else if (applyEffects && sourceTemplate.length > 0) {
                    const cloned = sourceTemplate.map((tpl) => ({
                        ...createLayer(tpl.type, extractLayerParams(tpl)),
                        id: makeLayerId(),
                        enabled: true,
                        collapsed: false,
                        autoResolved: false
                    }));
                    if (mergeMode === "replace") {
                        photo.effectsList = cloned;
                    } else {
                        photo.effectsList.push(...cloned);
                    }
                    photo.analysisKey = null;
                    mutatedEffects = true;
                }

                let finalImage = null;
                if (mutatedEffects || hasUnresolvedAutoLayer(photo)) {
                    finalImage = await applyPipeline(photo, {
                        persist: true,
                        allowBackground: true,
                        forceAutoCrop: mutatedEffects,
                        forceAutoRotate: mutatedEffects,
                        skipEvict: true
                    });
                } else if (photo.effectsList.length > 0) {
                    const cached = imageCache.get(photo.id)?.renderedImage;
                    const blobs = rawBlobs.get(photo.id);
                    if (cached) {
                        finalImage = cached;
                    } else if (blobs?.editedBlob) {
                        finalImage = await decodeBlobToImage(blobs.editedBlob);
                    } else {
                        finalImage = await applyPipeline(photo, {
                            persist: false,
                            allowBackground: true,
                            skipEvict: true
                        });
                    }
                } else {
                    finalImage = await ensureOrigImage(photo);
                }

                if (needAnalyze && finalImage) {
                    const currentKey = JSON.stringify(toPlainEffectsPayload(photo.effectsList));
                    if (!photo.analysis || photo.analysisKey !== currentKey) {
                        const res = await analyzeInWorker(finalImage, {}, { key: `batch-analyze:${photo.id}` });
                        if (res?.result) {
                            photo.analysis = res.result;
                            photo.analysisKey = currentKey;
                            await persistPhoto(photo, { includeBlobs: false });
                        }
                    }
                }

                if (options.exportEnabled && finalImage) {
                    const isBlurry = Boolean(photo.analysis?.sharpness?.blurry);
                    const score = photo.analysis?.score ?? 100;
                    if (options.skipBlurry && isBlurry) {
                        photo.batchStatus = "done";
                        state.batch.skipped += 1;
                        state.batch.log.unshift(`↷ ${photo.name} (skipped: blurry)`);
                        if (state.batch.log.length > 50) state.batch.log.pop();
                        continue;
                    }
                    if ((options.minScore ?? 0) > 0 && score < options.minScore) {
                        photo.batchStatus = "done";
                        state.batch.skipped += 1;
                        state.batch.log.unshift(`↷ ${photo.name} (skipped: score ${score} < ${options.minScore})`);
                        if (state.batch.log.length > 50) state.batch.log.pop();
                        continue;
                    }

                    const targetMime = options.exportFormat === "original" ? (photo.type || "image/png") : options.exportFormat;
                    const quality = (options.exportQuality ?? 90) / 100;
                    const blob = await canvasToBlob(imageToCanvas(finalImage), targetMime, quality);
                    if (blob) {
                        const outName = getOutputFilename(photo.name, targetMime, options.exportSuffix || "-edited");
                        if (useFolder) {
                            const fh = await options.dirHandle.getFileHandle(outName, { create: true });
                            const writable = await fh.createWritable();
                            await writable.write(blob);
                            await writable.close();
                        } else if (useZip) {
                            const data = new Uint8Array(await blob.arrayBuffer());
                            zipEntries.push({ name: outName, data });
                        }
                    }
                }

                photo.batchStatus = "done";
                state.batch.succeeded += 1;
                const ms = Math.round(performance.now() - itemStart);
                state.batch.log.unshift(`✓ ${photo.name} (${ms} ms)`);
                if (state.batch.log.length > 50) state.batch.log.pop();
            } catch (err) {
                photo.batchStatus = "error";
                state.batch.failed += 1;
                state.batch.log.unshift(`✗ ${photo.name}: ${err?.message || "failed"}`);
            } finally {
                if (photo.id !== state.selectedId) {
                    imageCache.delete(photo.id);
                }
                processedMsTotal += performance.now() - itemStart;
                processedCount += 1;
                state.batch.avgMs = processedMsTotal / processedCount;
            }
        }

        if (useZip && zipEntries.length > 0) {
            const zipBlob = buildZipBlob(zipEntries);
            const zipUrl = URL.createObjectURL(zipBlob);
            const zipName = `frotos-batch-${new Date().toISOString().slice(0, 10)}.zip`;
            state.batch.lastZipUrl = zipUrl;
            state.batch.lastZipName = zipName;
            triggerDownload(zipUrl, zipName);
        }

        const parts = [`${state.batch.succeeded} ok`];
        if (state.batch.skipped) parts.push(`${state.batch.skipped} skipped`);
        if (state.batch.failed) parts.push(`${state.batch.failed} failed`);
        showToast(
            `Batch finished: ${parts.join(", ")}`,
            state.batch.failed ? "warn" : "success",
            3600
        );
    } finally {
        state.batch.running = false;
        state.batch.paused = false;
        state.batch.currentName = "";
        imageCache.evict(state.selectedId);
    }
}

export function usePhotoStore() {
    return {
        state,
        selectedPhoto,
        filteredPhotos,
        getCachedImages,
        getDisplayImage,
        getOriginalImage,
        getCropBaseImage,
        init,
        importFiles,
        selectPhoto,
        navigatePhoto,
        removePhoto,
        clearAllPhotos,
        toggleSelectPhotoId,
        selectAllFiltered,
        clearSelection,
        addEffect,
        updateLayer,
        toggleLayerEnabled,
        toggleLayerCollapsed,
        setAllLayersCollapsed,
        reorderLayers,
        duplicateLayer,
        resetLayer,
        removeLayer,
        clearAllEffects,
        copyEffects,
        pasteEffects,
        pinLayer,
        unpinById,
        detachLayer,
        pinCurrentStack,
        unpinAll,
        resyncPinsForSelectedPhoto,
        openCropOverlay,
        closeCropOverlay,
        runAutoRotateOnLayer,
        runAutoCropOnLayer,
        ensureFaceModel,
        importCustomFaceModel,
        clearFaceModelCache,
        runFaceDetection,
        requestAnalysis,
        exportCurrentPhoto,
        getCliCommand,
        toggleTheme,
        setViewMode,
        runBatch,
        togglePauseBatch,
        cancelBatch,
        getBatchTargets,
        showToast
    };
}
