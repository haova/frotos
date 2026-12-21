<script setup>
import { computed } from "vue";

const props = defineProps({
    label: { type: String, required: true },
    modelValue: { type: Number, required: true },
    min: { type: Number, default: 0 },
    max: { type: Number, default: 100 },
    step: { type: Number, default: 1 },
    defaultValue: { type: Number, default: 0 },
    unit: { type: String, default: "" }
});

const emit = defineEmits(["update:modelValue", "commit", "reset"]);

const isSymmetric = computed(() => props.min < 0 && props.max > 0);
const isModified = computed(() => props.modelValue !== props.defaultValue);

const fillStyle = computed(() => {
    const range = props.max - props.min || 1;
    const pct = ((props.modelValue - props.min) / range) * 100;
    if (isSymmetric.value) {
        const zeroPct = ((0 - props.min) / range) * 100;
        const start = Math.min(pct, zeroPct);
        const end = Math.max(pct, zeroPct);
        return {
            background: `linear-gradient(to right, var(--border-strong) ${start}%, var(--accent) ${start}%, var(--accent) ${end}%, var(--border-strong) ${end}%)`
        };
    }
    return {
        background: `linear-gradient(to right, var(--accent) ${pct}%, var(--border-strong) ${pct}%)`
    };
});

function onInput(e) {
    emit("update:modelValue", Number(e.target.value));
}

function onChange(e) {
    emit("commit", Number(e.target.value));
}

function handleReset() {
    emit("update:modelValue", props.defaultValue);
    emit("reset", props.defaultValue);
}
</script>

<template>
    <div class="slider-ctrl">
        <div class="slider-ctrl-top">
            <span class="slider-ctrl-label" title="Double-click to reset" @dblclick="handleReset">
                {{ label }}
            </span>
            <span
                class="slider-ctrl-val tabular"
                :class="{ modified: isModified }"
                title="Click to reset to default"
                @click="handleReset"
            >
                {{ modelValue }}{{ unit }}
            </span>
        </div>
        <div class="slider-track-wrap">
            <span v-if="isSymmetric" class="slider-center-tick" />
            <input
                class="slider-input"
                type="range"
                :min="min"
                :max="max"
                :step="step"
                :value="modelValue"
                :style="fillStyle"
                @input="onInput"
                @change="onChange"
            />
        </div>
    </div>
</template>
