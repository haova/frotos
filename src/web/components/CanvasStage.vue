<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
    Check,
    ChevronLeft,
    ChevronRight,
    FolderInput,
    FolderOpen,
    GripVertical,
    ImagePlus,
    Loader2,
    Pin,
    Wand2,
    ZoomIn,
    ZoomOut
} from "lucide-vue-next";
import { parseRatio } from "../../engine/math.js";
import { usePhotoStore } from "../store.js";

const emit = defineEmits(["open-files", "open-folder"]);

const {
    state,
    selectedPhoto,
    filteredPhotos,
    getDisplayImage,
    getOriginalImage,
    getCropBaseImage,
    navigatePhoto,
    updateLayer,
    closeCropOverlay,
    runAutoCropOnLayer
} = usePhotoStore();

const viewportRef = ref(null);
const mainCanvasRef = ref(null);
const splitBeforeCanvasRef = ref(null);
const splitAfterCanvasRef = ref(null);
const sbsBeforeCanvasRef = ref(null);
const sbsAfterCanvasRef = ref(null);
const cropCanvasRef = ref(null);

const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
const isPanning = ref(false);
const splitPct = ref(50);
let isDraggingSplit = false;
let panStartX = 0;
let panStartY = 0;
let panOriginX = 0;
let panOriginY = 0;

// Crop overlay state
const cropSize = ref({ w: 1, h: 1 });
const viewportSize = ref({ w: 800, h: 500 });
let cropDrag = null;

const activeIndex = computed(() =>
    filteredPhotos.value.findIndex((p) => p.id === state.selectedId)
);

const activeCropLayer = computed(() => {
    if (!selectedPhoto.value || !state.cropOverlayLayerId) return null;
    return selectedPhoto.value.effectsList.find((l) => l.id === state.cropOverlayLayerId) || null;
});

const faceOverlayBox = computed(() => {
    const photo = selectedPhoto.value;
    if (!photo || !state.showFaceOverlay || !photo.faces?.length) return null;
    const w = photo.outWidth || photo.width || 0;
    const h = photo.outHeight || photo.height || 0;
    if (!w || !h) return null;
    return { width: w, height: h, faces: photo.faces };
});

const transformStyle = computed(() => ({
    transform: `translate(${panX.value}px, ${panY.value}px) scale(${zoom.value})`,
    cursor: zoom.value > 1 ? (isPanning.value ? "grabbing" : "grab") : "default"
}));

function fitBoxSize(imgW, imgH, maxW, maxH) {
    if (!imgW || !imgH) return { width: 0, height: 0 };
    const scale = Math.min(1, maxW / imgW, maxH / imgH);
    return {
        width: Math.max(1, Math.round(imgW * scale)),
        height: Math.max(1, Math.round(imgH * scale))
    };
}

function drawImageToCanvas(canvas, img) {
    if (!canvas || !img) return;
    if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
    }
    const ctx = canvas.getContext("2d");
    ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
}

function applyCanvasDisplaySize(canvas, img, maxW, maxH) {
    if (!canvas || !img) return;
    const fitted = fitBoxSize(img.width, img.height, maxW, maxH);
    canvas.style.width = `${fitted.width}px`;
    canvas.style.height = `${fitted.height}px`;
}

function updateViewportSize() {
    if (!viewportRef.value) return;
    const rect = viewportRef.value.getBoundingClientRect();
    viewportSize.value = {
        w: Math.max(120, rect.width - 36),
        h: Math.max(120, rect.height - 76)
    };
}

function renderStage() {
    const photo = selectedPhoto.value;
    if (!photo) return;
    const maxW = viewportSize.value.w;
    const maxH = viewportSize.value.h;

    if (activeCropLayer.value) {
        const base = getCropBaseImage(photo.id);
        if (base && cropCanvasRef.value) {
            drawImageToCanvas(cropCanvasRef.value, base);
            applyCanvasDisplaySize(cropCanvasRef.value, base, maxW, maxH);
            cropSize.value = { w: base.width, h: base.height };
        }
        return;
    }

    const edited = getDisplayImage(photo.id);
    const orig = getOriginalImage(photo.id) || edited;
    if (!edited) return;

    if (state.viewMode === "normal") {
        const img = state.compareOriginal && orig ? orig : edited;
        if (mainCanvasRef.value) {
            drawImageToCanvas(mainCanvasRef.value, img);
            applyCanvasDisplaySize(mainCanvasRef.value, img, maxW, maxH);
        }
    } else if (state.viewMode === "split") {
        if (splitAfterCanvasRef.value && splitBeforeCanvasRef.value && orig) {
            drawImageToCanvas(splitAfterCanvasRef.value, edited);
            drawImageToCanvas(splitBeforeCanvasRef.value, orig);
            const fitted = fitBoxSize(edited.width, edited.height, maxW, maxH);
            splitAfterCanvasRef.value.style.width = `${fitted.width}px`;
            splitAfterCanvasRef.value.style.height = `${fitted.height}px`;
            splitBeforeCanvasRef.value.style.width = `${fitted.width}px`;
            splitBeforeCanvasRef.value.style.height = `${fitted.height}px`;
        }
    } else if (state.viewMode === "side-by-side") {
        if (sbsBeforeCanvasRef.value && sbsAfterCanvasRef.value && orig) {
            drawImageToCanvas(sbsBeforeCanvasRef.value, orig);
            drawImageToCanvas(sbsAfterCanvasRef.value, edited);
            const halfW = Math.max(80, (maxW - 14) / 2);
            applyCanvasDisplaySize(sbsBeforeCanvasRef.value, orig, halfW, maxH);
            applyCanvasDisplaySize(sbsAfterCanvasRef.value, edited, halfW, maxH);
        }
    }
}

// Zoom / Pan
function resetZoom() {
    zoom.value = 1;
    panX.value = 0;
    panY.value = 0;
}

function adjustZoom(delta) {
    const next = Math.max(0.25, Math.min(6, Number((zoom.value + delta).toFixed(2))));
    zoom.value = next;
    if (next <= 1) {
        panX.value = 0;
        panY.value = 0;
    }
}

function onWheel(e) {
    if (!selectedPhoto.value || activeCropLayer.value) return;
    if (e.ctrlKey || e.metaKey || zoom.value > 1 || e.deltaY !== 0) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const next = Math.max(0.25, Math.min(6, zoom.value * factor));
        zoom.value = Number(next.toFixed(2));
        if (zoom.value <= 1) {
            panX.value = 0;
            panY.value = 0;
        }
    }
}

function onStagePointerDown(e) {
    if (zoom.value <= 1 || activeCropLayer.value || isDraggingSplit) return;
    isPanning.value = true;
    panStartX = e.clientX;
    panStartY = e.clientY;
    panOriginX = panX.value;
    panOriginY = panY.value;
    viewportRef.value?.setPointerCapture(e.pointerId);
}

function onStagePointerMove(e) {
    if (isDraggingSplit && splitAfterCanvasRef.value) {
        const rect = splitAfterCanvasRef.value.getBoundingClientRect();
        if (rect.width > 0) {
            const pct = ((e.clientX - rect.left) / rect.width) * 100;
            splitPct.value = Math.max(0, Math.min(100, pct));
        }
        return;
    }
    if (!isPanning.value) return;
    panX.value = panOriginX + (e.clientX - panStartX);
    panY.value = panOriginY + (e.clientY - panStartY);
}

function onStagePointerUp(e) {
    if (isDraggingSplit) isDraggingSplit = false;
    if (isPanning.value) {
        isPanning.value = false;
        if (viewportRef.value?.hasPointerCapture(e.pointerId)) {
            viewportRef.value.releasePointerCapture(e.pointerId);
        }
    }
}

function startSplitDrag(e) {
    isDraggingSplit = true;
    viewportRef.value?.setPointerCapture(e.pointerId);
}

// Crop Rect SVG helpers
const cropRect = computed(() => {
    const layer = activeCropLayer.value;
    if (!layer) return { x: 0, y: 0, w: 100, h: 100 };
    const x = Math.max(0, Math.min(99, layer.x));
    const y = Math.max(0, Math.min(99, layer.y));
    let w = Math.max(1, Math.min(100 - x, layer.width));
    let h = Math.max(1, Math.min(100 - y, layer.height));
    const r = parseRatio(layer.ratio);
    const { w: imgW, h: imgH } = cropSize.value;
    if (r > 0 && imgW > 0 && imgH > 0) {
        const pxW = (w / 100) * imgW;
        let pxH = pxW / r;
        const maxPxH = ((100 - y) / 100) * imgH;
        if (pxH > maxPxH) {
            pxH = maxPxH;
            w = Math.max(1, ((pxH * r) / imgW) * 100);
        }
        h = Math.max(1, (pxH / imgH) * 100);
    }
    return { x, y, w, h };
});

function startCropDrag(mode, e) {
    const layer = activeCropLayer.value;
    const svg = cropCanvasRef.value;
    if (!layer || !svg) return;
    e.stopPropagation();
    e.preventDefault();
    const bounds = svg.getBoundingClientRect();
    cropDrag = {
        mode,
        startX: e.clientX,
        startY: e.clientY,
        bounds,
        orig: { ...cropRect.value }
    };
    window.addEventListener("pointermove", onCropMove);
    window.addEventListener("pointerup", onCropUp);
}

function onCropMove(e) {
    if (!cropDrag || !activeCropLayer.value) return;
    const { mode, startX, startY, bounds, orig } = cropDrag;
    const dx = ((e.clientX - startX) / bounds.width) * 100;
    const dy = ((e.clientY - startY) / bounds.height) * 100;
    const r = parseRatio(activeCropLayer.value.ratio);
    const { w: imgW, h: imgH } = cropSize.value;

    let x = orig.x;
    let y = orig.y;
    let w = orig.w;
    let h = orig.h;

    if (mode === "move") {
        x = Math.max(0, Math.min(100 - w, orig.x + dx));
        y = Math.max(0, Math.min(100 - h, orig.y + dy));
    } else {
        if (mode.includes("w")) {
            const nx = Math.max(0, Math.min(orig.x + orig.w - 2, orig.x + dx));
            w = orig.w + (orig.x - nx);
            x = nx;
        }
        if (mode.includes("e")) {
            w = Math.max(2, Math.min(100 - orig.x, orig.w + dx));
        }
        if (mode.includes("n")) {
            const ny = Math.max(0, Math.min(orig.y + orig.h - 2, orig.y + dy));
            h = orig.h + (orig.y - ny);
            y = ny;
        }
        if (mode.includes("s")) {
            h = Math.max(2, Math.min(100 - orig.y, orig.h + dy));
        }

        if (r > 0 && imgW > 0 && imgH > 0) {
            const pxW = (w / 100) * imgW;
            let pxH = pxW / r;
            const maxPxH = ((100 - y) / 100) * imgH;
            if (pxH > maxPxH) {
                pxH = maxPxH;
                w = ((pxH * r) / imgW) * 100;
            }
            h = (pxH / imgH) * 100;
        }
    }

    updateLayer(
        activeCropLayer.value.id,
        {
            x: Math.round(Math.max(0, Math.min(99, x))),
            y: Math.round(Math.max(0, Math.min(99, y))),
            width: Math.round(Math.max(1, Math.min(100 - Math.round(x), w))),
            height: Math.round(Math.max(1, Math.min(100 - Math.round(y), h))),
            auto: false
        },
        { commit: false }
    );
}

function onCropUp() {
    if (!cropDrag) return;
    cropDrag = null;
    window.removeEventListener("pointermove", onCropMove);
    window.removeEventListener("pointerup", onCropUp);
    if (activeCropLayer.value) {
        updateLayer(activeCropLayer.value.id, {}, { commit: true });
    }
}

let resizeObserver = null;
onMounted(() => {
    updateViewportSize();
    resizeObserver = new ResizeObserver(() => {
        updateViewportSize();
        renderStage();
    });
    if (viewportRef.value) resizeObserver.observe(viewportRef.value);
});

onBeforeUnmount(() => {
    resizeObserver?.disconnect();
    window.removeEventListener("pointermove", onCropMove);
    window.removeEventListener("pointerup", onCropUp);
});

watch(
    () => [
        state.selectedId,
        state.renderTick,
        state.viewMode,
        state.compareOriginal,
        state.cropOverlayLayerId,
        state.cropBaseTick
    ],
    async () => {
        await nextTick();
        renderStage();
    }
);

watch(
    () => state.selectedId,
    () => resetZoom()
);
</script>

<template>
    <main class="stage-wrap">
        <!-- Toast Banner -->
        <div v-if="state.toast" class="stage-toast" :class="state.toast.kind">
            <Pin v-if="state.toast.kind === 'pin'" :size="13" />
            <span>{{ state.toast.text }}</span>
        </div>

        <!-- Floating Crop Toolbar -->
        <div v-if="activeCropLayer" class="crop-bar">
            <span class="tabular" style="font-size: 11.5px; color: var(--ink-soft);">
                Crop {{ cropRect.width }}% × {{ cropRect.height }}%
            </span>
            <button class="btn btn-xs" type="button" @click="runAutoCropOnLayer(activeCropLayer.id)">
                <Wand2 :size="11" />
                Auto
            </button>
            <button class="btn btn-xs btn-primary" type="button" @click="closeCropOverlay">
                <Check :size="11" />
                Done
            </button>
        </div>

        <div
            ref="viewportRef"
            class="stage-viewport"
            @wheel="onWheel"
            @pointerdown="onStagePointerDown"
            @pointermove="onStagePointerMove"
            @pointerup="onStagePointerUp"
            @pointercancel="onStagePointerUp"
        >
            <!-- Empty State -->
            <div v-if="!selectedPhoto" class="stage-empty">
                <div class="stage-empty-icon">
                    <ImagePlus :size="24" />
                </div>
                <h2>Open photos to edit</h2>
                <p>Drop multiple images or a folder anywhere here, or use the buttons below. Everything runs locally in your browser.</p>
                <div class="stage-empty-actions">
                    <button class="btn btn-primary" type="button" @click="emit('open-files')">
                        <FolderOpen :size="14" />
                        Open Files
                    </button>
                    <button class="btn" type="button" @click="emit('open-folder')">
                        <FolderInput :size="14" />
                        Open Folder
                    </button>
                </div>
            </div>

            <!-- Interactive Crop Mode -->
            <div v-else-if="activeCropLayer" class="crop-stage-wrap">
                <canvas ref="cropCanvasRef" class="stage-canvas" />
                <svg class="crop-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
                    <defs>
                        <mask id="frotos-crop-mask">
                            <rect x="0" y="0" width="100" height="100" fill="white" />
                            <rect
                                :x="cropRect.x"
                                :y="cropRect.y"
                                :width="cropRect.w"
                                :height="cropRect.h"
                                fill="black"
                            />
                        </mask>
                    </defs>
                    <rect
                        x="0"
                        y="0"
                        width="100"
                        height="100"
                        fill="rgba(0,0,0,0.58)"
                        mask="url(#frotos-crop-mask)"
                    />
                    <!-- Draggable inner rect -->
                    <rect
                        :x="cropRect.x"
                        :y="cropRect.y"
                        :width="cropRect.w"
                        :height="cropRect.h"
                        fill="transparent"
                        stroke="#ffffff"
                        stroke-width="0.4"
                        vector-effect="non-scaling-stroke"
                        style="cursor: move;"
                        @pointerdown="startCropDrag('move', $event)"
                    />
                    <!-- Rule of thirds -->
                    <line
                        :x1="cropRect.x + cropRect.w / 3"
                        :y1="cropRect.y"
                        :x2="cropRect.x + cropRect.w / 3"
                        :y2="cropRect.y + cropRect.h"
                        stroke="rgba(255,255,255,0.4)"
                        stroke-width="0.25"
                        vector-effect="non-scaling-stroke"
                        pointer-events="none"
                    />
                    <line
                        :x1="cropRect.x + (cropRect.w * 2) / 3"
                        :y1="cropRect.y"
                        :x2="cropRect.x + (cropRect.w * 2) / 3"
                        :y2="cropRect.y + cropRect.h"
                        stroke="rgba(255,255,255,0.4)"
                        stroke-width="0.25"
                        vector-effect="non-scaling-stroke"
                        pointer-events="none"
                    />
                    <line
                        :x1="cropRect.x"
                        :y1="cropRect.y + cropRect.h / 3"
                        :x2="cropRect.x + cropRect.w"
                        :y2="cropRect.y + cropRect.h / 3"
                        stroke="rgba(255,255,255,0.4)"
                        stroke-width="0.25"
                        vector-effect="non-scaling-stroke"
                        pointer-events="none"
                    />
                    <line
                        :x1="cropRect.x"
                        :y1="cropRect.y + (cropRect.h * 2) / 3"
                        :x2="cropRect.x + cropRect.w"
                        :y2="cropRect.y + (cropRect.h * 2) / 3"
                        stroke="rgba(255,255,255,0.4)"
                        stroke-width="0.25"
                        vector-effect="non-scaling-stroke"
                        pointer-events="none"
                    />
                    <!-- Corner Handles -->
                    <rect
                        class="crop-handle"
                        :x="cropRect.x - 1.2"
                        :y="cropRect.y - 1.2"
                        width="2.4"
                        height="2.4"
                        vector-effect="non-scaling-stroke"
                        style="cursor: nwse-resize;"
                        @pointerdown="startCropDrag('nw', $event)"
                    />
                    <rect
                        class="crop-handle"
                        :x="cropRect.x + cropRect.w - 1.2"
                        :y="cropRect.y - 1.2"
                        width="2.4"
                        height="2.4"
                        vector-effect="non-scaling-stroke"
                        style="cursor: nesw-resize;"
                        @pointerdown="startCropDrag('ne', $event)"
                    />
                    <rect
                        class="crop-handle"
                        :x="cropRect.x - 1.2"
                        :y="cropRect.y + cropRect.h - 1.2"
                        width="2.4"
                        height="2.4"
                        vector-effect="non-scaling-stroke"
                        style="cursor: nesw-resize;"
                        @pointerdown="startCropDrag('sw', $event)"
                    />
                    <rect
                        class="crop-handle"
                        :x="cropRect.x + cropRect.w - 1.2"
                        :y="cropRect.y + cropRect.h - 1.2"
                        width="2.4"
                        height="2.4"
                        vector-effect="non-scaling-stroke"
                        style="cursor: nwse-resize;"
                        @pointerdown="startCropDrag('se', $event)"
                    />
                    <!-- Edge Handles -->
                    <rect
                        class="crop-handle"
                        :x="cropRect.x + cropRect.w / 2 - 1.5"
                        :y="cropRect.y - 0.9"
                        width="3"
                        height="1.8"
                        vector-effect="non-scaling-stroke"
                        style="cursor: ns-resize;"
                        @pointerdown="startCropDrag('n', $event)"
                    />
                    <rect
                        class="crop-handle"
                        :x="cropRect.x + cropRect.w / 2 - 1.5"
                        :y="cropRect.y + cropRect.h - 0.9"
                        width="3"
                        height="1.8"
                        vector-effect="non-scaling-stroke"
                        style="cursor: ns-resize;"
                        @pointerdown="startCropDrag('s', $event)"
                    />
                    <rect
                        class="crop-handle"
                        :x="cropRect.x - 0.9"
                        :y="cropRect.y + cropRect.h / 2 - 1.5"
                        width="1.8"
                        height="3"
                        vector-effect="non-scaling-stroke"
                        style="cursor: ew-resize;"
                        @pointerdown="startCropDrag('w', $event)"
                    />
                    <rect
                        class="crop-handle"
                        :x="cropRect.x + cropRect.w - 0.9"
                        :y="cropRect.y + cropRect.h / 2 - 1.5"
                        width="1.8"
                        height="3"
                        vector-effect="non-scaling-stroke"
                        style="cursor: ew-resize;"
                        @pointerdown="startCropDrag('e', $event)"
                    />
                </svg>
            </div>

            <!-- Normal / Split / Side-by-Side Views -->
            <div v-else class="stage-transform" :style="transformStyle">
                <div v-if="state.viewMode === 'normal'" style="position: relative;">
                    <canvas ref="mainCanvasRef" class="stage-canvas" />
                    <svg
                        v-if="faceOverlayBox"
                        style="position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none;"
                        :viewBox="`0 0 ${faceOverlayBox.width} ${faceOverlayBox.height}`"
                        preserveAspectRatio="none"
                    >
                        <g v-for="(face, i) in faceOverlayBox.faces" :key="i">
                            <rect
                                :x="face.x"
                                :y="face.y"
                                :width="face.width"
                                :height="face.height"
                                fill="rgba(34, 197, 94, 0.08)"
                                stroke="#22c55e"
                                stroke-width="2"
                                vector-effect="non-scaling-stroke"
                            />
                            <text
                                :x="face.x + 2"
                                :y="Math.max(12, face.y - 4)"
                                fill="#22c55e"
                                :font-size="Math.max(11, Math.round(faceOverlayBox.width * 0.018))"
                                font-weight="700"
                                style="paint-order: stroke; stroke: rgba(0,0,0,0.85); stroke-width: 3px;"
                            >
                                {{ Math.round(face.score * 100) }}%
                            </text>
                            <circle
                                v-for="(lm, li) in (face.landmarks || [])"
                                :key="li"
                                :cx="lm.x"
                                :cy="lm.y"
                                :r="Math.max(2, faceOverlayBox.width * 0.004)"
                                fill="#facc15"
                                stroke="#111827"
                                stroke-width="1"
                                vector-effect="non-scaling-stroke"
                            />
                        </g>
                    </svg>
                    <span v-if="state.compareOriginal" class="stage-corner-tag left">Original</span>
                </div>

                <div v-else-if="state.viewMode === 'split'" class="split-frame">
                    <canvas ref="splitAfterCanvasRef" class="stage-canvas" />
                    <div
                        class="split-before-clip"
                        :style="{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }"
                    >
                        <canvas ref="splitBeforeCanvasRef" class="stage-canvas" />
                    </div>
                    <div
                        class="split-handle"
                        :style="{ left: `${splitPct}%` }"
                        @pointerdown.stop="startSplitDrag"
                    >
                        <div class="split-line" />
                        <div class="split-knob">
                            <GripVertical :size="13" />
                        </div>
                    </div>
                    <span class="stage-corner-tag left">Before</span>
                    <span class="stage-corner-tag right">After</span>
                </div>

                <div v-else class="side-by-side-wrap">
                    <div class="side-pane">
                        <canvas ref="sbsBeforeCanvasRef" class="stage-canvas" />
                        <span class="stage-corner-tag left">Before</span>
                    </div>
                    <div class="side-pane">
                        <canvas ref="sbsAfterCanvasRef" class="stage-canvas" />
                        <span class="stage-corner-tag right">After</span>
                    </div>
                </div>
            </div>
        </div>

        <!-- Bottom Floating HUD -->
        <div v-if="selectedPhoto" class="stage-hud">
            <button
                class="icon-btn icon-btn-sm"
                type="button"
                title="Previous photo (←)"
                :disabled="filteredPhotos.length <= 1"
                @click="navigatePhoto(-1)"
            >
                <ChevronLeft :size="15" />
            </button>
            <span class="hud-label tabular">
                {{ activeIndex >= 0 ? activeIndex + 1 : "-" }} / {{ filteredPhotos.length }}
            </span>
            <button
                class="icon-btn icon-btn-sm"
                type="button"
                title="Next photo (→)"
                :disabled="filteredPhotos.length <= 1"
                @click="navigatePhoto(1)"
            >
                <ChevronRight :size="15" />
            </button>

            <span class="hud-divider" />

            <button class="icon-btn icon-btn-sm" type="button" title="Zoom out" @click="adjustZoom(-0.25)">
                <ZoomOut :size="14" />
            </button>
            <button
                class="btn btn-xs tabular"
                type="button"
                title="Reset zoom to Fit"
                @click="resetZoom"
            >
                {{ Math.round(zoom * 100) }}%
            </button>
            <button class="icon-btn icon-btn-sm" type="button" title="Zoom in" @click="adjustZoom(0.25)">
                <ZoomIn :size="14" />
            </button>

            <template v-if="selectedPhoto.processing">
                <span class="hud-divider" />
                <Loader2 :size="13" class="spin" style="color: var(--accent);" />
            </template>
        </div>
    </main>
</template>
