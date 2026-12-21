<script setup>
import { computed, ref, watch } from "vue";
import {
    Download,
    FolderOutput,
    Loader2,
    Pause,
    Play,
    Square,
    X
} from "lucide-vue-next";
import { EFFECT_SPECS } from "../specs.js";
import { usePhotoStore } from "../store.js";

const { state, selectedPhoto, runBatch, togglePauseBatch, cancelBatch, getBatchTargets } = usePhotoStore();

const scope = ref("all");
const effectMode = ref("pinned"); // "pinned" | "current" | "balance" | "keep"
const mergeMode = ref("sync"); // "sync" | "replace"
const runAnalyze = ref(true);
const exportEnabled = ref(false);
const exportMode = ref("zip");
const exportFormat = ref("original");
const exportQuality = ref(90);
const exportSuffix = ref("-edited");
const skipBlurry = ref(false);
const minScore = ref(0);

const supportsFolderPicker = computed(() => typeof window !== "undefined" && "showDirectoryPicker" in window);
const targetCount = computed(() => getBatchTargets(scope.value).length);
const pendingCount = computed(() => getBatchTargets("pending").length);
const uneditedCount = computed(() => getBatchTargets("unedited").length);
const filteredCount = computed(() => getBatchTargets("filtered").length);

const progressPct = computed(() => {
    if (!state.batch.total) return 0;
    return Math.round((state.batch.currentIndex / state.batch.total) * 100);
});

const etaText = computed(() => {
    if (!state.batch.running || state.batch.paused || state.batch.avgMs <= 0) return "";
    const remaining = Math.max(0, state.batch.total - state.batch.currentIndex);
    const secs = Math.ceil((remaining * state.batch.avgMs) / 1000);
    if (secs <= 0) return "";
    return secs >= 60 ? `~${Math.floor(secs / 60)}m ${secs % 60}s left` : `~${secs}s left`;
});

function formatRecipeLayer(layer) {
    const label = EFFECT_SPECS[layer.type]?.label || layer.type;
    if (layer.type === "rotate" && layer.auto) return `${label} (Auto)`;
    if (layer.type === "crop" && layer.auto) {
        return layer.ratio ? `${label} (Auto ${layer.ratio})` : `${label} (Auto)`;
    }
    if (layer.type === "crop" && layer.ratio) return `${label} (${layer.ratio})`;
    return label;
}

const recipePreview = computed(() => {
    if (effectMode.value === "pinned") {
        return state.pinnedEffects.map(formatRecipeLayer);
    }
    if (effectMode.value === "current" && selectedPhoto.value) {
        return selectedPhoto.value.effectsList
            .filter((l) => l.enabled !== false)
            .map(formatRecipeLayer);
    }
    if (effectMode.value === "balance") {
        return ["Balance"];
    }
    return [];
});

watch(
    () => state.batch.open,
    (open) => {
        if (!open) return;
        if (state.selectedIds.size > 0) scope.value = "selected";
        else if (pendingCount.value > 0) scope.value = "pending";
        else scope.value = "all";

        if (state.pinnedEffects.length > 0) effectMode.value = "pinned";
        else if (selectedPhoto.value?.effectsList.length > 0) effectMode.value = "current";
        else effectMode.value = "keep";
    }
);

const canStart = computed(() => {
    if (targetCount.value === 0) return false;
    if (effectMode.value !== "keep" && recipePreview.value.length > 0) return true;
    return runAnalyze.value || exportEnabled.value;
});

async function startBatch() {
    let dirHandle = null;
    if (exportEnabled.value && exportMode.value === "folder") {
        if (!supportsFolderPicker.value) {
            exportMode.value = "zip";
        } else {
            try {
                dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
            } catch {
                return;
            }
        }
    }

    await runBatch({
        scope: scope.value,
        effectMode: effectMode.value,
        mergeMode: mergeMode.value,
        runAnalyze: runAnalyze.value,
        exportEnabled: exportEnabled.value,
        exportMode: exportMode.value,
        exportFormat: exportFormat.value,
        exportQuality: exportQuality.value,
        exportSuffix: exportSuffix.value,
        skipBlurry: skipBlurry.value,
        minScore: minScore.value,
        dirHandle
    });
}
</script>

<template>
    <div v-if="state.batch.open" class="modal-backdrop" @click.self="state.batch.open = false">
        <div class="modal-card">
            <div class="modal-head">
                <h3>
                    <Play :size="16" style="color: var(--accent);" />
                    Batch Run
                </h3>
                <button class="icon-btn icon-btn-sm" type="button" @click="state.batch.open = false">
                    <X :size="15" />
                </button>
            </div>

            <div class="modal-body">
                <!-- Target Scope -->
                <div class="field-section">
                    <div class="field-label">Target Photos</div>
                    <div class="preset-row">
                        <button
                            type="button"
                            class="btn btn-sm"
                            :class="{ 'btn-active': scope === 'all' }"
                            :disabled="state.batch.running"
                            @click="scope = 'all'"
                        >
                            All ({{ state.photos.length }})
                        </button>
                        <button
                            type="button"
                            class="btn btn-sm"
                            :class="{ 'btn-active': scope === 'selected' }"
                            :disabled="state.batch.running || state.selectedIds.size === 0"
                            @click="scope = 'selected'"
                        >
                            Selected ({{ state.selectedIds.size }})
                        </button>
                        <button
                            type="button"
                            class="btn btn-sm"
                            :class="{ 'btn-active': scope === 'pending' }"
                            :disabled="state.batch.running || pendingCount === 0"
                            @click="scope = 'pending'"
                        >
                            Pending Pin ({{ pendingCount }})
                        </button>
                        <button
                            type="button"
                            class="btn btn-sm"
                            :class="{ 'btn-active': scope === 'unedited' }"
                            :disabled="state.batch.running || uneditedCount === 0"
                            @click="scope = 'unedited'"
                        >
                            Unedited ({{ uneditedCount }})
                        </button>
                        <button
                            type="button"
                            class="btn btn-sm"
                            :class="{ 'btn-active': scope === 'filtered' }"
                            :disabled="state.batch.running || filteredCount === 0"
                            @click="scope = 'filtered'"
                        >
                            Filtered ({{ filteredCount }})
                        </button>
                    </div>
                </div>

                <!-- Effects Recipe -->
                <div class="field-section">
                    <div class="field-row">
                        <div>
                            <div class="field-label">Effects</div>
                            <select v-model="effectMode" class="select-input" :disabled="state.batch.running">
                                <option value="pinned" :disabled="state.pinnedEffects.length === 0">
                                    Pinned effects ({{ state.pinnedEffects.length }})
                                </option>
                                <option value="current" :disabled="!selectedPhoto?.effectsList.length">
                                    Current photo ({{ selectedPhoto?.effectsList.length || 0 }})
                                </option>
                                <option value="balance">Auto Balance only</option>
                                <option value="keep">Keep each photo's effects</option>
                            </select>
                        </div>
                        <div v-if="effectMode !== 'keep'">
                            <div class="field-label">Apply Mode</div>
                            <select v-model="mergeMode" class="select-input" :disabled="state.batch.running">
                                <option value="sync">
                                    {{ effectMode === 'pinned' ? 'Sync missing pins' : 'Append to existing' }}
                                </option>
                                <option value="replace">Replace existing</option>
                            </select>
                        </div>
                    </div>

                    <div v-if="recipePreview.length > 0" style="font-size: 11px; color: var(--muted);">
                        Pipeline:
                        <span style="color: var(--ink-soft); font-weight: 500;">
                            {{ recipePreview.join(" → ") }}
                        </span>
                    </div>
                    <div v-else-if="effectMode === 'keep'" style="font-size: 11px; color: var(--muted);">
                        Uses each photo's own saved effects (ideal for Analyze / Export only).
                    </div>

                    <label class="check-row" style="margin-top: 4px;">
                        <input v-model="runAnalyze" type="checkbox" :disabled="state.batch.running" />
                        <strong>Run quality analysis (score, sharpness, noise)</strong>
                    </label>
                </div>

                <!-- Export Options -->
                <div class="field-section">
                    <label class="check-row">
                        <input v-model="exportEnabled" type="checkbox" :disabled="state.batch.running" />
                        <strong>Export processed images</strong>
                    </label>

                    <template v-if="exportEnabled">
                        <div class="field-row">
                            <div>
                                <div class="field-label">Destination</div>
                                <select v-model="exportMode" class="select-input" :disabled="state.batch.running">
                                    <option value="zip">Download ZIP</option>
                                    <option value="folder" :disabled="!supportsFolderPicker">
                                        Save to Folder{{ supportsFolderPicker ? "" : " (unsupported)" }}
                                    </option>
                                </select>
                            </div>
                            <div>
                                <div class="field-label">Format</div>
                                <select v-model="exportFormat" class="select-input" :disabled="state.batch.running">
                                    <option value="original">Original</option>
                                    <option value="image/jpeg">JPEG</option>
                                    <option value="image/webp">WebP</option>
                                    <option value="image/png">PNG</option>
                                </select>
                            </div>
                        </div>

                        <div class="field-row">
                            <div>
                                <div class="field-label">Filename suffix</div>
                                <input
                                    v-model="exportSuffix"
                                    type="text"
                                    class="text-input"
                                    :disabled="state.batch.running"
                                    placeholder="-edited"
                                />
                            </div>
                            <div>
                                <div class="field-label">Quality ({{ exportQuality }}%)</div>
                                <input
                                    v-model.number="exportQuality"
                                    class="slider-input"
                                    type="range"
                                    min="40"
                                    max="100"
                                    :disabled="state.batch.running || exportFormat === 'image/png'"
                                    style="margin-top: 8px;"
                                />
                            </div>
                        </div>

                        <div class="field-row" style="align-items: center;">
                            <label class="check-row">
                                <input v-model="skipBlurry" type="checkbox" :disabled="state.batch.running" />
                                <span>Skip blurry photos</span>
                            </label>
                            <div>
                                <div class="field-label">Min score ({{ minScore }})</div>
                                <input
                                    v-model.number="minScore"
                                    class="slider-input"
                                    type="range"
                                    min="0"
                                    max="95"
                                    step="5"
                                    :disabled="state.batch.running"
                                />
                            </div>
                        </div>
                    </template>
                </div>

                <!-- Live Progress -->
                <div v-if="state.batch.running || state.batch.log.length > 0" class="field-section">
                    <div style="display: flex; align-items: center; justify-content: space-between; font-size: 11.5px;">
                        <span style="display: inline-flex; align-items: center; gap: 6px; font-weight: 600;">
                            <Loader2 v-if="state.batch.running && !state.batch.paused" :size="13" class="spin" />
                            <Pause v-else-if="state.batch.running && state.batch.paused" :size="13" />
                            <template v-if="state.batch.running">
                                {{ state.batch.paused ? "Paused" : "Processing" }}
                                {{ state.batch.currentIndex }}/{{ state.batch.total }}: {{ state.batch.currentName }}
                            </template>
                            <template v-else>
                                Done: {{ state.batch.succeeded }} ok
                                <span v-if="state.batch.skipped" style="color: var(--pin);">
                                    · {{ state.batch.skipped }} skipped
                                </span>
                                <span v-if="state.batch.failed" style="color: var(--danger);">
                                    · {{ state.batch.failed }} failed
                                </span>
                            </template>
                        </span>
                        <span v-if="state.batch.avgMs > 0" class="tabular" style="color: var(--muted);">
                            {{ Math.round(state.batch.avgMs) }}ms/photo
                            <template v-if="etaText"> · {{ etaText }}</template>
                        </span>
                    </div>

                    <div class="progress-track">
                        <div class="progress-fill" :style="{ width: `${progressPct}%` }" />
                    </div>

                    <div v-if="state.batch.lastZipUrl && !state.batch.running">
                        <a
                            class="btn btn-sm btn-primary"
                            :href="state.batch.lastZipUrl"
                            :download="state.batch.lastZipName"
                        >
                            <Download :size="13" />
                            Download {{ state.batch.lastZipName }}
                        </a>
                    </div>

                    <div v-if="state.batch.log.length > 0" class="batch-log mono">
                        <div v-for="(line, i) in state.batch.log" :key="i">{{ line }}</div>
                    </div>
                </div>
            </div>

            <div class="modal-foot">
                <template v-if="state.batch.running">
                    <button class="btn" type="button" @click="togglePauseBatch">
                        <Play v-if="state.batch.paused" :size="12" />
                        <Pause v-else :size="12" />
                        {{ state.batch.paused ? "Resume" : "Pause" }}
                    </button>
                    <button class="btn btn-danger-ghost" type="button" @click="cancelBatch">
                        <Square :size="12" />
                        Stop
                    </button>
                </template>
                <template v-else>
                    <button class="btn" type="button" @click="state.batch.open = false">Close</button>
                    <button
                        class="btn btn-primary"
                        type="button"
                        :disabled="!canStart"
                        @click="startBatch"
                    >
                        <FolderOutput v-if="exportEnabled && exportMode === 'folder'" :size="13" />
                        <Play v-else :size="13" />
                        Run on {{ targetCount }} photo{{ targetCount === 1 ? "" : "s" }}
                    </button>
                </template>
            </div>
        </div>
    </div>
</template>
