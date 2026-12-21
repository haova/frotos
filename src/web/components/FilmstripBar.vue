<script setup>
import { computed } from "vue";
import {
    AlertCircle,
    Check,
    CheckSquare,
    LayoutGrid,
    Loader2,
    Pin,
    Play,
    Rows3,
    Square,
    Trash2,
    X
} from "lucide-vue-next";
import { hasPendingPins } from "../pin-utils.js";
import { usePhotoStore } from "../store.js";

const {
    state,
    filteredPhotos,
    selectPhoto,
    removePhoto,
    clearAllPhotos,
    toggleSelectPhotoId,
    selectAllFiltered,
    clearSelection
} = usePhotoStore();

const pendingCount = computed(() =>
    state.photos.filter((p) => hasPendingPins(p, state.pinnedEffects)).length
);

const filters = computed(() => [
    { key: "all", label: `All (${state.photos.length})` },
    { key: "edited", label: "Edited" },
    { key: "pending", label: pendingCount.value > 0 ? `Pending (${pendingCount.value})` : "Pending" },
    { key: "blurry", label: "Blurry" }
]);

function isPending(photo) {
    return hasPendingPins(photo, state.pinnedEffects);
}

function handleBatchSelected() {
    state.batch.open = true;
}
</script>

<template>
    <section class="filmstrip-shell" :class="{ 'mode-grid': state.filmstripMode === 'grid' }">
        <div class="filmstrip-toolbar">
            <div class="filmstrip-group">
                <div class="segmented">
                    <button
                        v-for="f in filters"
                        :key="f.key"
                        type="button"
                        :class="{ active: state.filter === f.key }"
                        @click="state.filter = f.key"
                    >
                        {{ f.label }}
                    </button>
                </div>

                <select
                    v-model="state.sortBy"
                    class="select-input"
                    style="width: auto; padding: 2px 6px; font-size: 11px;"
                    title="Sort order"
                >
                    <option value="order">Import order</option>
                    <option value="name">Name</option>
                    <option value="score">Score</option>
                    <option value="size">File size</option>
                </select>
            </div>

            <div class="filmstrip-group">
                <template v-if="state.photos.length > 0">
                    <button
                        class="btn btn-xs"
                        type="button"
                        title="Select all visible photos"
                        @click="selectAllFiltered"
                    >
                        <CheckSquare :size="12" />
                        All
                    </button>
                    <button
                        v-if="state.selectedIds.size > 0"
                        class="btn btn-xs"
                        type="button"
                        title="Clear multi-selection"
                        @click="clearSelection"
                    >
                        <Square :size="12" />
                        None
                    </button>
                    <button
                        v-if="state.selectedIds.size > 0"
                        class="btn btn-xs btn-primary"
                        type="button"
                        @click="handleBatchSelected"
                    >
                        <Play :size="11" />
                        Run ({{ state.selectedIds.size }})
                    </button>
                </template>

                <div class="segmented">
                    <button
                        type="button"
                        :class="{ active: state.filmstripMode === 'strip' }"
                        title="Horizontal filmstrip"
                        @click="state.filmstripMode = 'strip'"
                    >
                        <Rows3 :size="12" />
                    </button>
                    <button
                        type="button"
                        :class="{ active: state.filmstripMode === 'grid' }"
                        title="Grid view"
                        @click="state.filmstripMode = 'grid'"
                    >
                        <LayoutGrid :size="12" />
                    </button>
                </div>

                <button
                    v-if="state.photos.length > 0"
                    class="icon-btn icon-btn-sm btn-danger-ghost"
                    type="button"
                    title="Remove all photos from workspace"
                    @click="clearAllPhotos"
                >
                    <Trash2 :size="13" />
                </button>
            </div>
        </div>

        <div class="filmstrip-list">
            <span v-if="filteredPhotos.length === 0" style="color: var(--muted); font-size: 12px; padding: 0 8px;">
                {{ state.photos.length === 0 ? "No photos loaded yet." : "No photos match the active filter." }}
            </span>

            <div
                v-for="photo in filteredPhotos"
                :key="photo.id"
                class="thumb-card"
                :class="{
                    active: photo.id === state.selectedId,
                    checked: state.selectedIds.has(photo.id)
                }"
                @click="selectPhoto(photo.id)"
            >
                <div class="thumb-img-wrap">
                    <input
                        class="thumb-check"
                        type="checkbox"
                        :checked="state.selectedIds.has(photo.id)"
                        title="Select for batch run"
                        @click.stop="toggleSelectPhotoId(photo.id)"
                    />

                    <button
                        class="thumb-remove"
                        type="button"
                        title="Remove photo"
                        @click.stop="removePhoto(photo.id)"
                    >
                        <X :size="11" />
                    </button>

                    <img :src="photo.thumbUrl || photo.origUrl" :alt="photo.name" loading="lazy" />

                    <div class="thumb-badges">
                        <div style="display: flex; gap: 2px; align-items: center;">
                            <span
                                v-if="isPending(photo)"
                                class="thumb-badge pending"
                                title="Pinned effects will apply when you open this photo"
                            >
                                <Pin :size="9" />
                            </span>
                            <span v-if="photo.effectsList.length > 0" class="thumb-badge tabular">
                                {{ photo.effectsList.length }}fx
                            </span>
                            <span v-if="photo.analysis" class="thumb-badge tabular">
                                {{ photo.analysis.score }}
                            </span>
                        </div>
                        <span v-if="photo.batchStatus === 'running'" class="thumb-badge">
                            <Loader2 :size="9" class="spin" />
                        </span>
                        <span v-else-if="photo.batchStatus === 'done'" class="thumb-badge done">
                            <Check :size="9" />
                        </span>
                        <span v-else-if="photo.batchStatus === 'error'" class="thumb-badge err">
                            <AlertCircle :size="9" />
                        </span>
                    </div>
                </div>
                <span class="thumb-name" :title="photo.name">{{ photo.name }}</span>
            </div>
        </div>
    </section>
</template>
