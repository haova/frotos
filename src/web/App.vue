<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { ImagePlus } from "lucide-vue-next";
import BatchRunnerModal from "./components/BatchRunnerModal.vue";
import CanvasStage from "./components/CanvasStage.vue";
import EffectsSidebar from "./components/EffectsSidebar.vue";
import FilmstripBar from "./components/FilmstripBar.vue";
import TopBar from "./components/TopBar.vue";
import { usePhotoStore } from "./store.js";

const { state, init, importFiles, navigatePhoto, closeCropOverlay } = usePhotoStore();

const fileInputRef = ref(null);
const folderInputRef = ref(null);
const isDraggingFiles = ref(false);
let dragCounter = 0;

function openFiles() {
    fileInputRef.value?.click();
}

function openFolder() {
    folderInputRef.value?.click();
}

function onFilesPicked(e) {
    const files = e.target.files;
    if (files?.length) importFiles(files);
    e.target.value = "";
}

// Recursively read files from dropped folders via webkitGetAsEntry
async function readEntry(entry) {
    if (!entry) return [];
    if (entry.isFile) {
        return new Promise((resolve) => {
            entry.file((f) => resolve([f]), () => resolve([]));
        });
    }
    if (entry.isDirectory) {
        const reader = entry.createReader();
        const entries = [];
        while (true) {
            const batch = await new Promise((resolve) => {
                reader.readEntries(resolve, () => resolve([]));
            });
            if (!batch || batch.length === 0) break;
            entries.push(...batch);
        }
        const nested = await Promise.all(entries.map(readEntry));
        return nested.flat();
    }
    return [];
}

function hasFileTransfer(e) {
    const types = e.dataTransfer?.types;
    return types ? Array.from(types).includes("Files") : false;
}

function onDragEnter(e) {
    if (!hasFileTransfer(e)) return;
    e.preventDefault();
    dragCounter += 1;
    isDraggingFiles.value = true;
}

function onDragOver(e) {
    if (!hasFileTransfer(e)) return;
    e.preventDefault();
}

function onDragLeave(e) {
    if (!hasFileTransfer(e)) return;
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) isDraggingFiles.value = false;
}

async function onDrop(e) {
    if (!hasFileTransfer(e)) return;
    e.preventDefault();
    dragCounter = 0;
    isDraggingFiles.value = false;

    const items = e.dataTransfer?.items;
    if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === "function") {
        const entries = Array.from(items).map((it) => it.webkitGetAsEntry()).filter(Boolean);
        const files = (await Promise.all(entries.map(readEntry))).flat();
        if (files.length > 0) {
            importFiles(files);
            return;
        }
    }

    if (e.dataTransfer?.files?.length) {
        importFiles(e.dataTransfer.files);
    }
}

function onPaste(e) {
    const files = [];
    for (const item of e.clipboardData?.items || []) {
        if (item.type.startsWith("image/")) {
            const f = item.getAsFile();
            if (f) files.push(f);
        }
    }
    if (files.length > 0) {
        importFiles(files);
    }
}

function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName?.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
}

function onKeyDown(e) {
    if (isEditableTarget(e.target)) return;

    if (e.key === "Escape") {
        if (state.batch.open) {
            state.batch.open = false;
        } else if (state.cropOverlayLayerId) {
            closeCropOverlay();
        }
        return;
    }

    if (state.batch.open) return;

    if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigatePhoto(-1);
    } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navigatePhoto(1);
    } else if (e.key === "\\" && !e.repeat) {
        state.compareOriginal = true;
    }
}

function onKeyUp(e) {
    if (e.key === "\\") {
        state.compareOriginal = false;
    }
}

onMounted(() => {
    init();
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
});

onBeforeUnmount(() => {
    window.removeEventListener("dragenter", onDragEnter);
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("dragleave", onDragLeave);
    window.removeEventListener("drop", onDrop);
    window.removeEventListener("paste", onPaste);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
});
</script>

<template>
    <div class="studio-shell">
        <input
            ref="fileInputRef"
            type="file"
            multiple
            accept="image/*"
            hidden
            @change="onFilesPicked"
        />
        <input
            ref="folderInputRef"
            type="file"
            multiple
            webkitdirectory
            accept="image/*"
            hidden
            @change="onFilesPicked"
        />

        <TopBar @open-files="openFiles" @open-folder="openFolder" />

        <div class="studio-body">
            <CanvasStage @open-files="openFiles" @open-folder="openFolder" />
            <EffectsSidebar />
        </div>

        <FilmstripBar />
        <BatchRunnerModal />

        <div v-if="isDraggingFiles" class="drop-overlay">
            <div class="drop-overlay-card">
                <ImagePlus :size="22" style="color: var(--accent);" />
                Drop images or folders to import
            </div>
        </div>
    </div>
</template>
