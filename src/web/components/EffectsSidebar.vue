<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import {
    Check,
    ChevronsDownUp,
    ChevronsUpDown,
    ClipboardPaste,
    Copy,
    Crop,
    Film,
    Info,
    Layers,
    Loader2,
    Maximize2,
    Pin,
    RefreshCw,
    RotateCw,
    ScanFace,
    SlidersHorizontal,
    Sparkles,
    Spline,
    Trash2,
    Upload,
    Wand2,
    Waves,
    X
} from "lucide-vue-next";
import { drawHistogram } from "../canvas.js";
import { EFFECT_ORDER, EFFECT_SPECS } from "../specs.js";
import { usePhotoStore } from "../store.js";
import EffectCard from "./EffectCard.vue";

const {
    state,
    selectedPhoto,
    getDisplayImage,
    addEffect,
    reorderLayers,
    setAllLayersCollapsed,
    clearAllEffects,
    copyEffects,
    pasteEffects,
    pinCurrentStack,
    unpinById,
    unpinAll,
    resyncPinsForSelectedPhoto,
    requestAnalysis,
    ensureFaceModel,
    importCustomFaceModel,
    clearFaceModelCache,
    runFaceDetection,
    getCliCommand,
    showToast
} = usePhotoStore();

const histCanvasRef = ref(null);
const modelInputRef = ref(null);
const dragFromIdx = ref(-1);
const dragOverIdx = ref(-1);
const cliCopied = ref(false);

const ICONS = {
    crop: Crop,
    scale: Maximize2,
    rotate: RotateCw,
    balance: Wand2,
    adjust: SlidersHorizontal,
    curve: Spline,
    detail: Sparkles,
    blur: Waves,
    grain: Film
};

const cliCommand = computed(() => getCliCommand());
const allCollapsed = computed(() => {
    const list = selectedPhoto.value?.effectsList;
    if (!list || list.length === 0) return false;
    return list.every((l) => l.collapsed);
});

const hasDismissedPins = computed(() => {
    const dismissed = selectedPhoto.value?.dismissedPinIds;
    if (!dismissed?.length || state.pinnedEffects.length === 0) return false;
    return state.pinnedEffects.some((p) => dismissed.includes(p.pinId));
});

function formatPinLabel(pin) {
    const label = EFFECT_SPECS[pin.type]?.label || pin.type;
    if (pin.type === "rotate" && pin.auto) return `${label} (Auto)`;
    if (pin.type === "crop" && pin.auto) {
        return pin.ratio ? `${label} (Auto ${pin.ratio})` : `${label} (Auto)`;
    }
    if (pin.type === "crop" && pin.ratio) return `${label} (${pin.ratio})`;
    return label;
}

const scoreColor = computed(() => {
    const s = selectedPhoto.value?.analysis?.score ?? 0;
    if (s >= 75) return "var(--success)";
    if (s >= 50) return "var(--pin)";
    return "var(--danger)";
});

function refreshHistogram() {
    const canvas = histCanvasRef.value;
    const photo = selectedPhoto.value;
    if (!canvas || !photo) return;
    const img = getDisplayImage(photo.id);
    if (img) {
        drawHistogram(canvas, img);
    } else {
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
}

function handleDragStart(idx, event) {
    dragFromIdx.value = idx;
    if (event?.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(idx));
    }
}

function handleDragOver(idx) {
    if (dragFromIdx.value === -1 || dragFromIdx.value === idx) return;
    dragOverIdx.value = idx;
}

function handleDragLeave(idx) {
    if (dragOverIdx.value === idx) dragOverIdx.value = -1;
}

function handleDragEnd() {
    dragFromIdx.value = -1;
    dragOverIdx.value = -1;
}

function handleDrop(toIdx) {
    const fromIdx = dragFromIdx.value;
    dragFromIdx.value = -1;
    dragOverIdx.value = -1;
    if (fromIdx !== -1 && fromIdx !== toIdx) {
        reorderLayers(fromIdx, toIdx);
    }
}

function switchTab(tab) {
    state.activeSidebarTab = tab;
    if (tab === "info" && selectedPhoto.value) {
        requestAnalysis(selectedPhoto.value);
    }
}

function onPickModelFile(e) {
    const file = e.target.files?.[0];
    if (file) importCustomFaceModel(file);
    e.target.value = "";
}

async function copyCli() {
    if (!cliCommand.value) return;
    try {
        await navigator.clipboard.writeText(cliCommand.value);
    } catch {
        // ignore
    }
    cliCopied.value = true;
    showToast("Copied CLI command", "success");
    setTimeout(() => {
        cliCopied.value = false;
    }, 1500);
}

watch(
    () => [state.selectedId, state.renderTick, state.theme],
    async () => {
        await nextTick();
        refreshHistogram();
    }
);

onMounted(async () => {
    await nextTick();
    refreshHistogram();
});
</script>

<template>
    <aside class="sidebar">
        <div class="hist-wrap">
            <canvas ref="histCanvasRef" class="hist-canvas" />
        </div>

        <div class="sidebar-tabs">
            <button
                type="button"
                class="sidebar-tab"
                :class="{ active: state.activeSidebarTab === 'effects' }"
                @click="switchTab('effects')"
            >
                <Layers :size="13" />
                Effects
                <span v-if="selectedPhoto" class="tabular">({{ selectedPhoto.effectsList.length }})</span>
            </button>
            <button
                type="button"
                class="sidebar-tab"
                :class="{ active: state.activeSidebarTab === 'info' }"
                @click="switchTab('info')"
            >
                <Info :size="13" />
                Info &amp; Analysis
            </button>
        </div>

        <!-- EFFECTS TAB -->
        <div v-if="state.activeSidebarTab === 'effects'" class="sidebar-scroll">
            <!-- Global Lazy Pinned Effects Strip -->
            <div v-if="state.pinnedEffects.length > 0" class="pinned-strip">
                <div class="pinned-strip-head">
                    <span class="pinned-strip-title">
                        <Pin :size="12" />
                        Pinned ({{ state.pinnedEffects.length }}) · lazy on visit
                    </span>
                    <div style="display: flex; gap: 4px;">
                        <button
                            v-if="hasDismissedPins"
                            class="btn btn-xs"
                            type="button"
                            title="Re-apply pinned effects that were detached or removed on this photo"
                            @click="resyncPinsForSelectedPhoto"
                        >
                            Re-apply
                        </button>
                        <button class="btn btn-xs" type="button" @click="unpinAll">
                            Unpin all
                        </button>
                    </div>
                </div>
                <div class="pinned-chips">
                    <span
                        v-for="pin in state.pinnedEffects"
                        :key="pin.pinId"
                        class="pin-chip"
                    >
                        {{ formatPinLabel(pin) }}
                        <button type="button" title="Remove pin" @click="unpinById(pin.pinId)">
                            <X :size="11" />
                        </button>
                    </span>
                </div>
            </div>

            <!-- Quick-Add Effect Palette -->
            <div class="add-palette">
                <button
                    v-for="type in EFFECT_ORDER"
                    :key="type"
                    type="button"
                    class="add-btn"
                    :disabled="!selectedPhoto"
                    :title="`Add ${EFFECT_SPECS[type].label}`"
                    @click="addEffect(type)"
                >
                    <component :is="ICONS[type]" :size="12" />
                    {{ EFFECT_SPECS[type].label }}
                </button>
            </div>

            <template v-if="selectedPhoto">
                <div class="stack-toolbar">
                    <span class="stack-toolbar-label">Effect Stack</span>
                    <div class="stack-toolbar-actions">
                        <button
                            class="icon-btn icon-btn-sm"
                            type="button"
                            title="Pin all active effects (lazy on visit)"
                            :disabled="selectedPhoto.effectsList.length === 0"
                            @click="pinCurrentStack"
                        >
                            <Pin :size="12" />
                        </button>
                        <button
                            class="icon-btn icon-btn-sm"
                            type="button"
                            title="Copy effects"
                            :disabled="selectedPhoto.effectsList.length === 0"
                            @click="copyEffects"
                        >
                            <Copy :size="12" />
                        </button>
                        <button
                            class="icon-btn icon-btn-sm"
                            type="button"
                            title="Paste effects"
                            :disabled="!state.copiedEffects?.length"
                            @click="pasteEffects"
                        >
                            <ClipboardPaste :size="12" />
                        </button>
                        <button
                            class="icon-btn icon-btn-sm"
                            type="button"
                            :title="allCollapsed ? 'Expand all' : 'Collapse all'"
                            :disabled="selectedPhoto.effectsList.length === 0"
                            @click="setAllLayersCollapsed(!allCollapsed)"
                        >
                            <ChevronsUpDown v-if="allCollapsed" :size="12" />
                            <ChevronsDownUp v-else :size="12" />
                        </button>
                        <button
                            class="icon-btn icon-btn-sm btn-danger-ghost"
                            type="button"
                            title="Clear all effects"
                            :disabled="selectedPhoto.effectsList.length === 0"
                            @click="clearAllEffects"
                        >
                            <Trash2 :size="12" />
                        </button>
                    </div>
                </div>

                <div v-if="selectedPhoto.effectsList.length === 0" class="empty-state-box">
                    Click any effect above to add it and edit inline right here.
                </div>

                <div v-else class="effect-stack">
                    <EffectCard
                        v-for="(layer, idx) in selectedPhoto.effectsList"
                        :key="layer.id"
                        :layer="layer"
                        :index="idx"
                        :total="selectedPhoto.effectsList.length"
                        :photo-id="selectedPhoto.id"
                        :is-drag-over="dragOverIdx === idx"
                        @drag-start="handleDragStart"
                        @drag-over="handleDragOver"
                        @drag-leave="handleDragLeave"
                        @drag-end="handleDragEnd"
                        @drop="handleDrop"
                    />
                </div>
            </template>

            <div v-else class="empty-state-box">
                Open photos to start editing.
            </div>
        </div>

        <!-- INFO & ANALYSIS TAB -->
        <div v-else class="sidebar-scroll">
            <template v-if="selectedPhoto">
                <div class="info-card">
                    <div class="info-card-head">
                        <span>Metadata</span>
                    </div>
                    <dl class="info-grid">
                        <dt>Name</dt>
                        <dd>{{ selectedPhoto.name }}</dd>
                        <dt>Original</dt>
                        <dd class="tabular">
                            {{ selectedPhoto.width || "-" }}×{{ selectedPhoto.height || "-" }}
                        </dd>
                        <dt>Output</dt>
                        <dd class="tabular">
                            {{ selectedPhoto.outWidth || selectedPhoto.width || "-" }}×{{ selectedPhoto.outHeight || selectedPhoto.height || "-" }}
                        </dd>
                        <dt>Format</dt>
                        <dd>{{ selectedPhoto.type || "unknown" }}</dd>
                        <dt>File Size</dt>
                        <dd class="tabular">{{ (selectedPhoto.size / 1024).toFixed(1) }} KB</dd>
                    </dl>
                </div>

                <div class="info-card">
                    <div class="info-card-head">
                        <span>Quality Analysis</span>
                        <button
                            class="btn btn-xs"
                            type="button"
                            :disabled="state.analysisLoading"
                            @click="requestAnalysis(selectedPhoto, { force: true })"
                        >
                            <Loader2 v-if="state.analysisLoading" :size="11" class="spin" />
                            <RefreshCw v-else :size="11" />
                            Analyze
                        </button>
                    </div>

                    <template v-if="state.analysisLoading && !selectedPhoto.analysis">
                        <span style="color: var(--muted); font-size: 11.5px;">Analyzing image...</span>
                    </template>

                    <template v-else-if="selectedPhoto.analysis">
                        <div style="display: flex; align-items: baseline; justify-content: space-between;">
                            <span style="color: var(--muted); font-size: 11.5px;">Technical Score</span>
                            <strong class="tabular" :style="{ color: scoreColor, fontSize: '16px' }">
                                {{ selectedPhoto.analysis.score }}/100
                            </strong>
                        </div>
                        <div class="score-bar-track">
                            <div
                                class="score-bar-fill"
                                :style="{
                                    width: `${selectedPhoto.analysis.score}%`,
                                    background: scoreColor
                                }"
                            />
                        </div>

                        <dl class="info-grid">
                            <dt>Exposure</dt>
                            <dd>
                                {{ selectedPhoto.analysis.exposure.status }}
                                (Hi {{ (selectedPhoto.analysis.exposure.clippedHi * 100).toFixed(1) }}% ·
                                Lo {{ (selectedPhoto.analysis.exposure.clippedLo * 100).toFixed(1) }}%)
                            </dd>
                            <dt>Sharpness</dt>
                            <dd class="tabular">
                                {{ selectedPhoto.analysis.sharpness.focusPeak.toFixed(1) }}
                                <span v-if="selectedPhoto.analysis.sharpness.blurry" style="color: var(--danger);">(blurry)</span>
                            </dd>
                            <dt>Noise</dt>
                            <dd class="tabular">
                                σ {{ selectedPhoto.analysis.noise.sigma.toFixed(2) }}
                                <span v-if="selectedPhoto.analysis.noise.noisy" style="color: var(--pin);">(noisy)</span>
                            </dd>
                            <dt>Composition</dt>
                            <dd class="tabular">
                                thirds {{ selectedPhoto.analysis.composition.thirdsScore.toFixed(2) }} ·
                                tilt {{ selectedPhoto.analysis.composition.tiltDeg > 0 ? "+" : "" }}{{ selectedPhoto.analysis.composition.tiltDeg.toFixed(1) }}°
                            </dd>
                            <dt>dHash</dt>
                            <dd class="mono" style="font-size: 11px;">{{ selectedPhoto.analysis.dhash }}</dd>
                        </dl>
                    </template>

                    <span v-else style="color: var(--muted); font-size: 11.5px;">
                        Click Analyze to compute quality metrics.
                    </span>
                </div>

                <div class="info-card">
                    <div class="info-card-head">
                        <span style="display: inline-flex; align-items: center; gap: 5px;">
                            <ScanFace :size="13" />
                            Face Detection (YuNet)
                        </span>
                        <span
                            class="tabular"
                            style="font-size: 10.5px;"
                            :style="{
                                color: state.faceModel.status === 'ready'
                                    ? 'var(--success)'
                                    : state.faceModel.status === 'error'
                                        ? 'var(--danger)'
                                        : 'var(--muted)'
                            }"
                        >
                            {{ state.faceModel.status === 'downloading'
                                ? `${state.faceModel.progress}%`
                                : state.faceModel.status === 'ready'
                                    ? `Ready (${state.faceModel.source})`
                                    : state.faceModel.status }}
                        </span>
                    </div>

                    <input
                        ref="modelInputRef"
                        type="file"
                        accept=".onnx"
                        hidden
                        @change="onPickModelFile"
                    />

                    <div class="preset-row">
                        <button
                            class="btn btn-xs"
                            type="button"
                            :disabled="state.faceModel.status === 'downloading' || state.faceModel.status === 'initializing'"
                            @click="ensureFaceModel({ force: state.faceModel.status === 'error' })"
                        >
                            <Loader2
                                v-if="state.faceModel.status === 'downloading' || state.faceModel.status === 'initializing'"
                                :size="11"
                                class="spin"
                            />
                            <ScanFace v-else :size="11" />
                            {{ state.faceModel.status === 'ready' ? 'Reload' : 'Load Model' }}
                        </button>
                        <button class="btn btn-xs" type="button" @click="modelInputRef?.click()">
                            <Upload :size="11" />
                            Load .onnx
                        </button>
                        <button
                            v-if="state.faceModel.status === 'ready' || state.faceModel.source"
                            class="btn btn-xs btn-danger-ghost"
                            type="button"
                            @click="clearFaceModelCache"
                        >
                            Clear Cache
                        </button>
                    </div>

                    <div v-if="state.faceModel.error" style="font-size: 11px; color: var(--danger);">
                        {{ state.faceModel.error }}
                    </div>

                    <div class="preset-row" style="align-items: center; justify-content: space-between;">
                        <button
                            class="btn btn-xs btn-primary"
                            type="button"
                            :disabled="state.faceDetectLoading"
                            @click="runFaceDetection(selectedPhoto)"
                        >
                            <Loader2 v-if="state.faceDetectLoading" :size="11" class="spin" />
                            <ScanFace v-else :size="11" />
                            Detect Faces
                        </button>
                        <label class="check-row" style="font-size: 11px;">
                            <input v-model="state.showFaceOverlay" type="checkbox" />
                            <span>Show boxes</span>
                        </label>
                    </div>

                    <div v-if="selectedPhoto.faces" style="font-size: 11px; color: var(--ink-soft);">
                        <template v-if="selectedPhoto.faces.length === 0">
                            No faces detected on current image.
                        </template>
                        <template v-else>
                            Found <strong class="tabular">{{ selectedPhoto.faces.length }}</strong>
                            face{{ selectedPhoto.faces.length === 1 ? "" : "s" }}:
                            <span class="tabular" style="color: var(--muted);">
                                {{ selectedPhoto.faces.map((f) => `${Math.round(f.score * 100)}%`).join(", ") }}
                            </span>
                        </template>
                    </div>
                </div>

                <div class="info-card">
                    <div class="info-card-head">
                        <span>CLI Command</span>
                        <button class="btn btn-xs" type="button" @click="copyCli">
                            <Check v-if="cliCopied" :size="11" />
                            <Copy v-else :size="11" />
                            {{ cliCopied ? "Copied" : "Copy" }}
                        </button>
                    </div>
                    <div class="cli-box mono">{{ cliCommand }}</div>
                </div>
            </template>
            <div v-else class="empty-state-box">No photo selected.</div>
        </div>
    </aside>
</template>
