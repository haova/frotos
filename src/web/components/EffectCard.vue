<script setup>
import { computed, ref } from "vue";
import {
    ArrowDown,
    ArrowUp,
    ChevronDown,
    ChevronRight,
    Copy,
    Crop,
    Film,
    GripVertical,
    Maximize2,
    Pin,
    PinOff,
    RotateCcw,
    RotateCw,
    SlidersHorizontal,
    Sparkles,
    Spline,
    Unlink,
    Wand2,
    Waves,
    X
} from "lucide-vue-next";
import {
    ADJUST_GROUPS,
    EFFECT_SPECS,
    formatLayerSummary,
    SCALE_PRESETS
} from "../specs.js";
import { usePhotoStore } from "../store.js";
import CurveEditor from "./CurveEditor.vue";
import SliderControl from "./SliderControl.vue";

const props = defineProps({
    layer: { type: Object, required: true },
    index: { type: Number, required: true },
    total: { type: Number, required: true },
    photoId: { type: [Number, String], required: true },
    isDragOver: { type: Boolean, default: false }
});

const emit = defineEmits(["drag-start", "drag-over", "drag-leave", "drop", "drag-end"]);

const {
    state,
    updateLayer,
    toggleLayerEnabled,
    toggleLayerCollapsed,
    reorderLayers,
    duplicateLayer,
    resetLayer,
    removeLayer,
    pinLayer,
    detachLayer,
    openCropOverlay,
    runAutoCropOnLayer,
    runAutoRotateOnLayer
} = usePhotoStore();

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

const spec = computed(() => EFFECT_SPECS[props.layer.type]);
const iconComponent = computed(() => ICONS[props.layer.type] || SlidersHorizontal);
const summary = computed(() => formatLayerSummary(props.layer));
const isPinned = computed(() => Boolean(props.layer.pinId));
const isCropActiveOnCanvas = computed(() => state.cropOverlayLayerId === props.layer.id);
const ratioDraft = ref(props.layer.ratio || "");
const cardRef = ref(null);

function onHandleDragStart(event) {
    if (cardRef.value && event?.dataTransfer?.setDragImage) {
        event.dataTransfer.setDragImage(cardRef.value, 16, 16);
    }
    emit("drag-start", props.index, event);
}

function getControl(key) {
    return spec.value.controls.find((c) => c.key === key);
}

function handleSliderInput(key, val) {
    updateLayer(props.layer.id, { [key]: val }, { commit: false });
}

function handleSliderCommit(key, val) {
    updateLayer(props.layer.id, { [key]: val }, { commit: true });
}

function handleRatioPreset(val) {
    ratioDraft.value = val;
    updateLayer(props.layer.id, { ratio: val }, { commit: true });
}

function handleRatioInputCommit() {
    updateLayer(props.layer.id, { ratio: ratioDraft.value.trim() }, { commit: true });
}

function handleAutoCropToggle(e) {
    const checked = e.target.checked;
    updateLayer(props.layer.id, { auto: checked, autoResolved: false }, { commit: true });
}

function handleAutoRotateToggle(e) {
    const checked = e.target.checked;
    updateLayer(props.layer.id, { auto: checked, autoResolved: false }, { commit: true });
}
</script>

<template>
    <div
        ref="cardRef"
        class="effect-card"
        :class="{
            'is-pinned': isPinned,
            'is-disabled': layer.enabled === false,
            'is-expanded': !layer.collapsed,
            'is-drag-over': isDragOver
        }"
        @dragover.prevent="emit('drag-over', index)"
        @dragleave="emit('drag-leave', index)"
        @drop.prevent="emit('drop', index)"
    >
        <div class="effect-card-head">
            <span
                class="drag-handle"
                title="Drag to reorder"
                draggable="true"
                @dragstart="onHandleDragStart"
                @dragend="emit('drag-end')"
            >
                <GripVertical :size="13" />
            </span>

            <button
                type="button"
                class="switch"
                :class="{ on: layer.enabled !== false }"
                :title="layer.enabled !== false ? 'Bypass effect' : 'Enable effect'"
                @click.stop="toggleLayerEnabled(layer.id)"
            />

            <div class="effect-card-title" @click="toggleLayerCollapsed(layer.id)">
                <component :is="iconComponent" :size="13" style="flex-shrink: 0; color: var(--muted);" />
                <span class="effect-card-name">{{ spec.label }}</span>
                <span v-if="isPinned" class="pin-badge" title="Pinned: applied lazily as you visit photos">
                    <Pin :size="9" />
                    Pin
                </span>
                <span v-if="layer.collapsed" class="effect-card-summary">{{ summary }}</span>
            </div>

            <div class="effect-card-actions">
                <button
                    class="icon-btn icon-btn-sm"
                    :class="{ pinned: isPinned }"
                    type="button"
                    :title="isPinned ? 'Unpin globally (keep local)' : 'Pin effect for upcoming photos (lazy)'"
                    @click.stop="pinLayer(layer.id)"
                >
                    <PinOff v-if="isPinned" :size="12" />
                    <Pin v-else :size="12" />
                </button>

                <button
                    v-if="isPinned"
                    class="icon-btn icon-btn-sm"
                    type="button"
                    title="Detach from global pin on this photo only"
                    @click.stop="detachLayer(layer.id)"
                >
                    <Unlink :size="12" />
                </button>

                <button
                    class="icon-btn icon-btn-sm"
                    type="button"
                    title="Move up"
                    :disabled="index === 0"
                    @click.stop="reorderLayers(index, index - 1)"
                >
                    <ArrowUp :size="11" />
                </button>

                <button
                    class="icon-btn icon-btn-sm"
                    type="button"
                    title="Move down"
                    :disabled="index === total - 1"
                    @click.stop="reorderLayers(index, index + 1)"
                >
                    <ArrowDown :size="11" />
                </button>

                <button
                    class="icon-btn icon-btn-sm"
                    type="button"
                    title="Duplicate layer"
                    @click.stop="duplicateLayer(layer.id)"
                >
                    <Copy :size="11" />
                </button>

                <button
                    class="icon-btn icon-btn-sm"
                    type="button"
                    title="Reset layer"
                    @click.stop="resetLayer(layer.id)"
                >
                    <RotateCcw :size="11" />
                </button>

                <button
                    class="icon-btn icon-btn-sm btn-danger-ghost"
                    type="button"
                    title="Remove layer"
                    @click.stop="removeLayer(layer.id)"
                >
                    <X :size="12" />
                </button>

                <button
                    class="icon-btn icon-btn-sm"
                    type="button"
                    :title="layer.collapsed ? 'Expand controls' : 'Collapse controls'"
                    @click.stop="toggleLayerCollapsed(layer.id)"
                >
                    <ChevronRight v-if="layer.collapsed" :size="13" />
                    <ChevronDown v-else :size="13" />
                </button>
            </div>
        </div>

        <div v-if="!layer.collapsed" class="effect-card-body">
            <!-- Crop Controls -->
            <template v-if="layer.type === 'crop'">
                <div class="preset-row">
                    <button
                        type="button"
                        class="btn btn-xs"
                        :class="{ 'btn-active': isCropActiveOnCanvas }"
                        @click="openCropOverlay(layer.id)"
                    >
                        <Crop :size="11" />
                        {{ isCropActiveOnCanvas ? "Done cropping" : "Edit on canvas" }}
                    </button>
                    <button
                        type="button"
                        class="btn btn-xs"
                        title="Face-aware auto crop (uses YuNet when loaded)"
                        @click="runAutoCropOnLayer(layer.id)"
                    >
                        <Wand2 :size="11" />
                        Auto crop (Face AI)
                    </button>
                </div>

                <label class="check-row">
                    <input
                        type="checkbox"
                        :checked="Boolean(layer.auto)"
                        @change="handleAutoCropToggle"
                    />
                    <span>Auto-crop each photo (for pin / batch)</span>
                </label>

                <div class="preset-row">
                    <button
                        v-for="r in spec.ratioPresets"
                        :key="r || 'free'"
                        type="button"
                        class="btn btn-xs"
                        :class="{ 'btn-active': (layer.ratio || '') === r }"
                        @click="handleRatioPreset(r)"
                    >
                        {{ r || "Free" }}
                    </button>
                </div>

                <input
                    v-model="ratioDraft"
                    type="text"
                    class="text-input"
                    placeholder="Custom ratio e.g. 16/9, 4:5, 1.5"
                    @change="handleRatioInputCommit"
                    @keydown.enter="handleRatioInputCommit"
                />

                <SliderControl
                    v-for="ctrl in spec.controls"
                    :key="ctrl.key"
                    :label="ctrl.label"
                    :model-value="layer[ctrl.key] ?? ctrl.default"
                    :min="ctrl.min"
                    :max="ctrl.max"
                    :default-value="ctrl.default"
                    :unit="ctrl.unit"
                    @update:model-value="handleSliderInput(ctrl.key, $event)"
                    @commit="handleSliderCommit(ctrl.key, $event)"
                    @reset="handleSliderCommit(ctrl.key, $event)"
                />
            </template>

            <!-- Rotate Controls -->
            <template v-else-if="layer.type === 'rotate'">
                <div class="preset-row">
                    <button
                        type="button"
                        class="btn btn-xs"
                        title="Detect face orientation with YuNet and rotate upright"
                        @click="runAutoRotateOnLayer(layer.id)"
                    >
                        <Wand2 :size="11" />
                        Auto rotate (Face AI)
                    </button>
                </div>

                <label class="check-row">
                    <input
                        type="checkbox"
                        :checked="Boolean(layer.auto)"
                        @change="handleAutoRotateToggle"
                    />
                    <span>Auto-rotate each photo (for pin / batch)</span>
                </label>

                <div class="preset-row">
                    <button
                        v-for="p in spec.presets"
                        :key="p.label"
                        type="button"
                        class="btn btn-xs"
                        :class="{ 'btn-active': layer.angle === p.value }"
                        @click="updateLayer(layer.id, { angle: p.value, auto: false }, { commit: true })"
                    >
                        {{ p.label }}
                    </button>
                </div>
                <SliderControl
                    v-for="ctrl in spec.controls"
                    :key="ctrl.key"
                    :label="ctrl.label"
                    :model-value="layer[ctrl.key] ?? ctrl.default"
                    :min="ctrl.min"
                    :max="ctrl.max"
                    :default-value="ctrl.default"
                    :unit="ctrl.unit"
                    @update:model-value="handleSliderInput(ctrl.key, $event)"
                    @commit="handleSliderCommit(ctrl.key, $event)"
                    @reset="handleSliderCommit(ctrl.key, $event)"
                />
            </template>

            <!-- Scale Controls -->
            <template v-else-if="layer.type === 'scale'">
                <div class="preset-row">
                    <button
                        v-for="pct in SCALE_PRESETS"
                        :key="pct"
                        type="button"
                        class="btn btn-xs"
                        :class="{ 'btn-active': layer.value === pct }"
                        @click="updateLayer(layer.id, { value: pct }, { commit: true })"
                    >
                        {{ pct }}%
                    </button>
                </div>
                <SliderControl
                    v-for="ctrl in spec.controls"
                    :key="ctrl.key"
                    :label="ctrl.label"
                    :model-value="layer[ctrl.key] ?? ctrl.default"
                    :min="ctrl.min"
                    :max="ctrl.max"
                    :default-value="ctrl.default"
                    :unit="ctrl.unit"
                    @update:model-value="handleSliderInput(ctrl.key, $event)"
                    @commit="handleSliderCommit(ctrl.key, $event)"
                    @reset="handleSliderCommit(ctrl.key, $event)"
                />
            </template>

            <!-- Adjust Controls (Grouped Light / Color) -->
            <template v-else-if="layer.type === 'adjust'">
                <template v-for="group in ADJUST_GROUPS" :key="group.label">
                    <div class="control-group-title">{{ group.label }}</div>
                    <SliderControl
                        v-for="key in group.keys"
                        :key="key"
                        :label="getControl(key).label"
                        :model-value="layer[key] ?? getControl(key).default"
                        :min="getControl(key).min"
                        :max="getControl(key).max"
                        :default-value="getControl(key).default"
                        :unit="getControl(key).unit"
                        @update:model-value="handleSliderInput(key, $event)"
                        @commit="handleSliderCommit(key, $event)"
                        @reset="handleSliderCommit(key, $event)"
                    />
                </template>
            </template>

            <!-- Curve Controls -->
            <template v-else-if="layer.type === 'curve'">
                <CurveEditor
                    :layer="layer"
                    :photo-id="photoId"
                    @input="updateLayer(layer.id, $event, { commit: false })"
                    @commit="updateLayer(layer.id, $event, { commit: true })"
                />
            </template>

            <!-- Balance / Detail / Blur / Grain Controls -->
            <template v-else>
                <SliderControl
                    v-for="ctrl in spec.controls"
                    :key="ctrl.key"
                    :label="ctrl.label"
                    :model-value="layer[ctrl.key] ?? ctrl.default"
                    :min="ctrl.min"
                    :max="ctrl.max"
                    :default-value="ctrl.default"
                    :unit="ctrl.unit"
                    @update:model-value="handleSliderInput(ctrl.key, $event)"
                    @commit="handleSliderCommit(ctrl.key, $event)"
                    @reset="handleSliderCommit(ctrl.key, $event)"
                />
            </template>
        </div>
    </div>
</template>
