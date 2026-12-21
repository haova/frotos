<script setup>
import { ref } from "vue";
import {
    Check,
    Columns2,
    Download,
    Eye,
    FolderInput,
    FolderOpen,
    Loader2,
    Moon,
    Play,
    ScanFace,
    Square,
    Sun,
    Terminal,
    SplitSquareHorizontal
} from "lucide-vue-next";
import { usePhotoStore } from "../store.js";

const emit = defineEmits(["open-files", "open-folder"]);
const {
    state,
    selectedPhoto,
    exportCurrentPhoto,
    getCliCommand,
    toggleTheme,
    setViewMode,
    ensureFaceModel,
    showToast
} = usePhotoStore();

const copied = ref(false);
let copyTimer = null;

async function handleCopyCli() {
    const cmd = getCliCommand();
    if (!cmd) return;
    try {
        await navigator.clipboard.writeText(cmd);
    } catch {
        const ta = document.createElement("textarea");
        ta.value = cmd;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
    }
    copied.value = true;
    showToast("Copied CLI command", "success");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
        copied.value = false;
    }, 1500);
}
</script>

<template>
    <header class="topbar">
        <div class="topbar-group">
            <span class="brand">
                <span class="brand-dot" />
                frotos
            </span>
            <button class="btn btn-sm" type="button" @click="emit('open-files')" title="Open multiple image files">
                <FolderOpen :size="14" />
                Files
            </button>
            <button class="btn btn-sm" type="button" @click="emit('open-folder')" title="Open a folder of images">
                <FolderInput :size="14" />
                Folder
            </button>
            <span v-if="state.photos.length" class="count-pill tabular">
                {{ state.photos.length }}
            </span>
            <span v-if="state.importingCount > 0" class="count-pill tabular">
                <Loader2 :size="12" class="spin" />
                +{{ state.importingCount }}
            </span>
        </div>

        <div class="topbar-group topbar-center">
            <template v-if="selectedPhoto">
                <div class="meta-chip">
                    <span class="meta-chip-name">{{ selectedPhoto.name }}</span>
                    <span v-if="selectedPhoto.outWidth || selectedPhoto.width" class="meta-chip-sub tabular">
                        {{ selectedPhoto.outWidth || selectedPhoto.width }}×{{ selectedPhoto.outHeight || selectedPhoto.height }}
                    </span>
                    <span v-if="selectedPhoto.lastElapsedMs != null && selectedPhoto.lastElapsedMs > 0" class="meta-chip-sub tabular">
                        {{ selectedPhoto.lastElapsedMs.toFixed(0) }}ms
                    </span>
                </div>

                <div class="segmented" role="group" aria-label="View mode">
                    <button
                        type="button"
                        :class="{ active: state.viewMode === 'normal' }"
                        title="Single view"
                        @click="setViewMode('normal')"
                    >
                        <Square :size="12" />
                        Single
                    </button>
                    <button
                        type="button"
                        :class="{ active: state.viewMode === 'split' }"
                        title="Split before/after wipe"
                        @click="setViewMode('split')"
                    >
                        <SplitSquareHorizontal :size="12" />
                        Split
                    </button>
                    <button
                        type="button"
                        :class="{ active: state.viewMode === 'side-by-side' }"
                        title="Side-by-side compare"
                        @click="setViewMode('side-by-side')"
                    >
                        <Columns2 :size="12" />
                        Side
                    </button>
                </div>

                <button
                    class="icon-btn"
                    type="button"
                    title="Hold to compare original (or press \)"
                    :disabled="state.viewMode !== 'normal'"
                    :class="{ active: state.compareOriginal }"
                    @pointerdown="state.compareOriginal = true"
                    @pointerup="state.compareOriginal = false"
                    @pointerleave="state.compareOriginal = false"
                    @pointercancel="state.compareOriginal = false"
                >
                    <Eye :size="15" />
                </button>
            </template>
        </div>

        <div class="topbar-group">
            <button
                class="btn btn-sm"
                type="button"
                :class="{
                    'btn-active': state.faceModel.status === 'ready',
                    'btn-danger-ghost': state.faceModel.status === 'error'
                }"
                :disabled="state.faceModel.status === 'downloading' || state.faceModel.status === 'initializing'"
                :title="state.faceModel.status === 'ready'
                    ? `YuNet model loaded (${state.faceModel.source})`
                    : state.faceModel.error || 'Download & initialize YuNet face detection model'"
                @click="ensureFaceModel({ force: state.faceModel.status === 'error' })"
            >
                <Loader2
                    v-if="state.faceModel.status === 'downloading' || state.faceModel.status === 'initializing'"
                    :size="13"
                    class="spin"
                />
                <ScanFace v-else :size="13" />
                <span v-if="state.faceModel.status === 'downloading'" class="tabular">
                    {{ state.faceModel.progress }}%
                </span>
                <span v-else-if="state.faceModel.status === 'initializing'">Init...</span>
                <span v-else-if="state.faceModel.status === 'ready'">YuNet</span>
                <span v-else-if="state.faceModel.status === 'error'">Retry AI</span>
                <span v-else>AI Model</span>
            </button>

            <button
                class="btn btn-sm btn-primary"
                type="button"
                :disabled="state.photos.length === 0"
                @click="state.batch.open = true"
                title="Batch run effects, auto-crop, analyze, and export"
            >
                <Loader2 v-if="state.batch.running" :size="13" class="spin" />
                <Play v-else :size="13" />
                <span v-if="state.batch.running" class="tabular">
                    {{ state.batch.currentIndex }}/{{ state.batch.total }}
                </span>
                <span v-else>Batch Run</span>
            </button>

            <button
                class="icon-btn"
                type="button"
                :disabled="!selectedPhoto"
                :title="copied ? 'Copied!' : 'Copy CLI command'"
                :class="{ active: copied }"
                @click="handleCopyCli"
            >
                <Check v-if="copied" :size="15" />
                <Terminal v-else :size="15" />
            </button>

            <button
                class="icon-btn"
                type="button"
                :disabled="!selectedPhoto"
                title="Export current photo"
                @click="exportCurrentPhoto"
            >
                <Download :size="15" />
            </button>

            <button
                class="icon-btn"
                type="button"
                :title="state.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'"
                @click="toggleTheme"
            >
                <Sun v-if="state.theme === 'dark'" :size="15" />
                <Moon v-else :size="15" />
            </button>
        </div>
    </header>
</template>
