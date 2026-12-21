import { canvasToBlob, decodeBlobToImage, drawHistogram, ensureOrigImage, imageToCanvas } from "./canvas.js";
import { drawCropStage } from "./crop-stage.js";
import { deletePhoto, getAllPhotos, savePhoto, updatePhoto } from "./db.js";
import { renderWideSection } from "./filmstrip.js";
import { renderInspector } from "./inspector.js";
import { createLayer, EXT_BY_MIME, formatCliCommand, isLayerNoop, parseEffects } from "./specs.js";
import { injectTheme } from "./theme.js";
import { renderToolPanel, syncCropInputs } from "./tool-panel.js";
import { runInWorker } from "./worker-client.js";

injectTheme();

const fileInput = document.createElement("input");
fileInput.type = "file";
fileInput.multiple = true;
fileInput.accept = "image/*";
fileInput.hidden = true;
document.body.appendChild(fileInput);

const openBtn = document.querySelector("#open-btn");
const exportBtn = document.querySelector("#export-btn");
const copyCmdBtn = document.querySelector("#copy-cmd-btn");
const effectButtons = Array.from(document.querySelectorAll("[data-effect]"));
const wideSection = document.querySelector(".wide-section");
const mainArea = document.querySelector(".main-area");
const sidebar = document.querySelector(".sidebar");

openBtn?.addEventListener("click", () => {
    fileInput.click();
});

const loadedFiles = [];
let selectedId = null;
let activeTool = null;
let activeLayerIndex = -1;
let activeCurveChannel = "rgb";
let isShowingOriginal = false;
let isAutoInsertedLayer = false;

function getSelectedItem() {
    return loadedFiles.find((f) => f.id === selectedId) || null;
}

function updateTopbarState() {
    const item = getSelectedItem();
    if (exportBtn) exportBtn.disabled = !item;
    if (copyCmdBtn) copyCmdBtn.disabled = !item;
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
    if (item.deleted) return;
    const newBlob = item.effectsList.length === 0 ? null : await ensureCurrentBlob(item);
    if (item.deleted) return;
    if (item.effectsList.length === 0) {
        if (item.url && item.url !== item.origUrl) URL.revokeObjectURL(item.url);
        delete item.editedBlob;
        item.url = item.origUrl;
    }
    item.effects = JSON.stringify(item.effectsList);
    const { url, origUrl, origImage, origPromise, renderedImage, lastElapsedMs, effectsList, deleted, ...record } = item;
    if (!newBlob) delete record.editedBlob;
    await updatePhoto(record);
}

async function applyPipeline(item, { persist = false, skipMainMount = false } = {}) {
    if (item.deleted) return null;
    if (!persist && selectedId !== item.id) return null;

    const orig = await ensureOrigImage(item);
    if (item.deleted) return null;
    if (!persist && selectedId !== item.id) return null;

    if (selectedId === item.id) updateStatusBadge("Processing...");
    const effectsPayload = item.effectsList.map((ef) => ({ ...ef }));
    const res = await runInWorker(orig, effectsPayload, { persist, key: item.id });
    if (!res || item.deleted) return null;

    item.renderedImage = res.result;
    item.lastElapsedMs = res.elapsedMs;

    if (selectedId === item.id) {
        if (!skipMainMount && activeTool !== "crop") {
            mountImageCanvas(item, res.result, res.elapsedMs);
        }
        const histCanvas = sidebar?.querySelector(".hist-box");
        if (histCanvas) drawHistogram(histCanvas, res.result);
    }

    if (res.persist) {
        await persistPhotoEffects(item);
    }
    return res.result;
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
        isAutoInsertedLayer = type !== "balance" && type !== "blur" && type !== "grain";
    } else {
        isAutoInsertedLayer = false;
    }

    activeTool = type;
    activeLayerIndex = idx;
    if (type === "curve") activeCurveChannel = "rgb";
    renderSelection();

    if (addedDefault && (type === "balance" || type === "blur" || type === "grain")) {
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
    if (activeTool === "balance" || activeTool === "blur" || activeTool === "grain") {
        await applyPipeline(item, { persist: true });
    }
}

function showInspector(item) {
    renderInspector({
        sidebar,
        item,
        onOpenTool: (type, idx) => openTool(type, idx),
        onClearAll: async (target) => {
            target.effectsList = [];
            activeLayerIndex = -1;
            showInspector(target);
            await applyPipeline(target, { persist: true });
        },
        onMoveLayer: async (target, fromIdx, toIdx) => {
            [target.effectsList[toIdx], target.effectsList[fromIdx]] = [
                target.effectsList[fromIdx],
                target.effectsList[toIdx]
            ];
            showInspector(target);
            await applyPipeline(target, { persist: true });
        },
        onRemoveLayer: async (target, idx) => {
            target.effectsList.splice(idx, 1);
            showInspector(target);
            await applyPipeline(target, { persist: true });
        }
    });
}

function showToolPanel(item) {
    const rendered = renderToolPanel({
        sidebar,
        mainArea,
        item,
        activeTool,
        activeLayerIndex,
        onAddNewLayer: addNewLayerOfActiveTool,
        onDone: async (target) => {
            cleanupNoopDraft(target);
            activeTool = null;
            activeLayerIndex = -1;
            renderSelection();
            await applyPipeline(target, { persist: true });
        },
        onPresetSelect: async (target, layer, preset) => {
            layer[preset.key] = preset.value;
            isAutoInsertedLayer = false;
            showToolPanel(target);
            await applyPipeline(target, { persist: true });
        },
        onRatioChange: async (target, layer, val) => {
            layer.ratio = val;
            isAutoInsertedLayer = false;
            mainArea?.querySelector("canvas")?._redrawCrop?.();
            await applyPipeline(target, { persist: true, skipMainMount: true });
        },
        onControlReset: async (target, layer, ctrl) => {
            layer[ctrl.key] = ctrl.default;
            if (activeTool === "crop") {
                mainArea?.querySelector("canvas")?._redrawCrop?.();
                await applyPipeline(target, { persist: true, skipMainMount: true });
            } else {
                await applyPipeline(target, { persist: true });
            }
        },
        onControlInput: (target, layer, ctrl, nextVal) => {
            layer[ctrl.key] = nextVal;
            isAutoInsertedLayer = false;
            if (activeTool === "crop") {
                mainArea?.querySelector("canvas")?._redrawCrop?.();
            } else {
                applyPipeline(target, { persist: false });
            }
        },
        onControlChange: (target) => {
            isAutoInsertedLayer = false;
            applyPipeline(target, { persist: true, skipMainMount: activeTool === "crop" });
        },
        onResetLayer: async (target, layer, spec) => {
            Object.assign(layer, spec.defaults);
            showToolPanel(target);
            if (activeTool === "crop") {
                mainArea?.querySelector("canvas")?._redrawCrop?.();
                await applyPipeline(target, { persist: true, skipMainMount: true });
            } else {
                await applyPipeline(target, { persist: true });
            }
        },
        onRemoveLayer: async (target, idx) => {
            target.effectsList.splice(idx, 1);
            isAutoInsertedLayer = false;
            activeTool = null;
            activeLayerIndex = -1;
            renderSelection();
            await applyPipeline(target, { persist: true });
        },
        activeCurveChannel,
        onCurveChannelChange: (ch) => {
            activeCurveChannel = ch;
            showToolPanel(item);
        },
        onCurveInput: (target) => {
            isAutoInsertedLayer = false;
            applyPipeline(target, { persist: false });
        },
        onCurveCommit: (target) => {
            isAutoInsertedLayer = false;
            applyPipeline(target, { persist: true });
        }
    });
    if (!rendered) {
        activeTool = null;
        showInspector(item);
    }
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
        showToolPanel(item);
        await drawCropStage({
            item,
            mainArea,
            activeLayerIndex,
            isStillActive: () => selectedId === item.id && activeTool === "crop",
            updateStatusBadge,
            onSyncInputs: (layer) => syncCropInputs(sidebar, layer),
            onCommit: async () => {
                isAutoInsertedLayer = false;
                await applyPipeline(item, { persist: true, skipMainMount: true });
            }
        });
        return;
    }

    if (activeTool) {
        showToolPanel(item);
    } else {
        showInspector(item);
    }

    if (item.renderedImage) {
        mountImageCanvas(item, item.renderedImage, item.lastElapsedMs);
    } else if (item.effectsList.length > 0 && item.editedBlob) {
        const [edited] = await Promise.all([decodeBlobToImage(item.editedBlob), ensureOrigImage(item)]);
        if (selectedId !== item.id) return;
        item.renderedImage = edited;
        mountImageCanvas(item, edited);
        if (!activeTool) showInspector(item);
    } else {
        await applyPipeline(item, { persist: false });
        if (!activeTool && selectedId === item.id) {
            showInspector(item);
        }
    }
}

for (const btn of effectButtons) {
    btn.addEventListener("click", () => {
        const ef = btn.dataset.effect;
        if (ef) openTool(ef);
    });
}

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

async function copyText(text) {
    if (navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            // Fall back to execCommand below
        }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
        ok = document.execCommand("copy");
    } finally {
        ta.remove();
    }
    return ok;
}

let copyCmdResetTimer = null;
copyCmdBtn?.addEventListener("click", async () => {
    const item = getSelectedItem();
    if (!item) return;
    const cmd = formatCliCommand(item.name, item.effectsList, item.type);
    const copied = await copyText(cmd);
    if (!copied) {
        window.prompt("Copy CLI command:", cmd);
        return;
    }

    const icon = copyCmdBtn.querySelector("i");
    copyCmdBtn.classList.add("active");
    copyCmdBtn.title = "Copied!";
    if (icon) icon.className = "ti ti-check";

    clearTimeout(copyCmdResetTimer);
    copyCmdResetTimer = setTimeout(() => {
        copyCmdBtn.classList.remove("active");
        copyCmdBtn.title = "Copy CLI command";
        if (icon) icon.className = "ti ti-terminal-2";
    }, 1500);
});

function refreshFilmstrip() {
    renderWideSection({
        wideSection,
        loadedFiles,
        selectedId,
        onSelect: (item) => {
            if (selectedId === item.id) return;
            const prev = getSelectedItem();
            if (prev && cleanupNoopDraft(prev)) {
                persistPhotoEffects(prev);
            }
            selectedId = item.id;
            activeTool = null;
            activeLayerIndex = -1;
            isShowingOriginal = false;
            refreshFilmstrip();
            renderSelection();
        },
        onRemove: async (item) => {
            item.deleted = true;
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
            refreshFilmstrip();
        }
    });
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
    refreshFilmstrip();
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
    refreshFilmstrip();
    renderSelection();
});

initPhotos();
