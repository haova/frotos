<script setup>
import { nextTick, onMounted, ref, watch } from "vue";
import { buildCurveLut, parseCurvePoints } from "../../engine/tone.js";
import { usePhotoStore } from "../store.js";

const props = defineProps({
    layer: { type: Object, required: true },
    photoId: { type: [Number, String], required: true }
});

const emit = defineEmits(["input", "commit"]);
const { state, getOriginalImage, getDisplayImage } = usePhotoStore();

const IDENTITY = "0:0/255:255";
const CHANNELS = [
    { key: "rgb", label: "RGB", color: "#ffffff", hist: "rgba(255, 255, 255, 0.22)" },
    { key: "r", label: "R", color: "#ff5252", hist: "rgba(255, 82, 82, 0.28)" },
    { key: "g", label: "G", color: "#4caf50", hist: "rgba(76, 175, 80, 0.28)" },
    { key: "b", label: "B", color: "#4da6ff", hist: "rgba(77, 166, 255, 0.28)" }
];
const PRESETS = [
    { label: "Linear", value: "0:0/255:255" },
    { label: "Contrast", value: "0:0/64:48/192:208/255:255" },
    { label: "Fade", value: "0:24/64:62/192:198/255:244" },
    { label: "Bright", value: "0:0/128:156/255:255" },
    { label: "Dark", value: "0:0/128:100/255:255" },
    { label: "Invert", value: "0:255/255:0" }
];

const canvasRef = ref(null);
const activeChannel = ref("rgb");
const selectedIdx = ref(-1);
const hoverIdx = ref(-1);
let dragging = false;
let pts = getPoints(props.layer[activeChannel.value]);
let histData = null;

function serializePoints(arr) {
    return arr.map(([x, y]) => `${Math.round(x)}:${Math.round(y)}`).join("/");
}

function getPoints(raw) {
    const parsed = parseCurvePoints(raw);
    return parsed ? parsed.map(([x, y]) => [Math.round(x), Math.round(y)]) : [[0, 0], [255, 255]];
}

function isModified(raw) {
    return serializePoints(getPoints(raw)) !== IDENTITY;
}

function computeHist() {
    const img = getOriginalImage(props.photoId) || getDisplayImage(props.photoId);
    if (!img) {
        histData = null;
        return;
    }
    const rgb = new Uint32Array(256);
    const r = new Uint32Array(256);
    const g = new Uint32Array(256);
    const b = new Uint32Array(256);
    const { data } = img;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const rv = data[i];
        const gv = data[i + 1];
        const bv = data[i + 2];
        const lum = Math.min(255, Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv));
        rgb[lum]++;
        r[rv]++;
        g[gv]++;
        b[bv]++;
    }
    histData = { rgb, r, g, b };
}

function getMetrics() {
    const canvas = canvasRef.value;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(120, rect.width || canvas.clientWidth || 260);
    const cssH = Math.max(120, rect.height || canvas.clientHeight || 220);
    const pad = 10;
    return { cssW, cssH, pad, plotW: cssW - pad * 2, plotH: cssH - pad * 2 };
}

function toCanvasXY(vx, vy, m) {
    return [m.pad + (vx / 255) * m.plotW, m.pad + (1 - vy / 255) * m.plotH];
}

function toValueXY(clientX, clientY) {
    const rect = canvasRef.value.getBoundingClientRect();
    const m = getMetrics();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const vx = Math.max(0, Math.min(255, ((lx - m.pad) / m.plotW) * 255));
    const vy = Math.max(0, Math.min(255, (1 - (ly - m.pad) / m.plotH) * 255));
    return { lx, ly, vx, vy, m };
}

function hitTest(lx, ly, m) {
    let best = -1;
    let bestDist = 11;
    for (let i = 0; i < pts.length; i++) {
        const [cx, cy] = toCanvasXY(pts[i][0], pts[i][1], m);
        const d = Math.hypot(lx - cx, ly - cy);
        if (d <= bestDist) {
            bestDist = d;
            best = i;
        }
    }
    return best;
}

function drawCurvePath(ctx, lut, m, color, alpha, lineWidth) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    for (let x = 0; x < 256; x++) {
        const [cx, cy] = toCanvasXY(x, lut[x], m);
        if (x === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
    }
    ctx.stroke();
    ctx.restore();
}

function draw() {
    const canvas = canvasRef.value;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const m = getMetrics();
    canvas.width = Math.round(m.cssW * dpr);
    canvas.height = Math.round(m.cssH * dpr);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = getComputedStyle(document.documentElement).getPropertyValue("--hist-bg").trim() || "#0a0b0e";
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, m.cssW, m.cssH);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
        const gx = m.pad + (i / 4) * m.plotW;
        const gy = m.pad + (i / 4) * m.plotH;
        ctx.beginPath();
        ctx.moveTo(gx, m.pad);
        ctx.lineTo(gx, m.pad + m.plotH);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(m.pad, gy);
        ctx.lineTo(m.pad + m.plotW, gy);
        ctx.stroke();
    }

    const spec = CHANNELS.find((c) => c.key === activeChannel.value) || CHANNELS[0];
    if (histData) {
        const hist = histData[activeChannel.value];
        let max = 1;
        for (let i = 1; i < 255; i++) {
            if (hist[i] > max) max = hist[i];
        }
        ctx.fillStyle = spec.hist;
        ctx.beginPath();
        ctx.moveTo(m.pad, m.pad + m.plotH);
        for (let i = 0; i < 256; i++) {
            const x = m.pad + (i / 255) * m.plotW;
            const norm = Math.min(1, hist[i] / max);
            const y = m.pad + m.plotH - norm * m.plotH * 0.9;
            ctx.lineTo(x, y);
        }
        ctx.lineTo(m.pad + m.plotW, m.pad + m.plotH);
        ctx.closePath();
        ctx.fill();
    }

    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.beginPath();
    ctx.moveTo(m.pad, m.pad + m.plotH);
    ctx.lineTo(m.pad + m.plotW, m.pad);
    ctx.stroke();
    ctx.restore();

    for (const ch of CHANNELS) {
        if (ch.key === activeChannel.value) continue;
        if (!isModified(props.layer[ch.key])) continue;
        drawCurvePath(ctx, buildCurveLut(props.layer[ch.key]), m, ch.color, 0.35, 1.25);
    }

    drawCurvePath(ctx, buildCurveLut(pts), m, spec.color, 1, 2);

    for (let i = 0; i < pts.length; i++) {
        const [cx, cy] = toCanvasXY(pts[i][0], pts[i][1], m);
        const active = i === selectedIdx.value || i === hoverIdx.value;
        ctx.beginPath();
        ctx.arc(cx, cy, active ? 5.5 : 4, 0, Math.PI * 2);
        ctx.fillStyle = active ? spec.color : "#14161b";
        ctx.fill();
        ctx.lineWidth = 1.75;
        ctx.strokeStyle = spec.color;
        ctx.stroke();
    }
}

function selectChannel(chKey) {
    activeChannel.value = chKey;
    pts = getPoints(props.layer[chKey]);
    selectedIdx.value = -1;
    draw();
}

function applyPreset(val) {
    pts = getPoints(val);
    selectedIdx.value = -1;
    const serialized = serializePoints(pts);
    draw();
    emit("commit", { [activeChannel.value]: serialized });
}

function onPointerDown(e) {
    if (e.button !== 0) return;
    const { lx, ly, vx, vy, m } = toValueXY(e.clientX, e.clientY);
    const hit = hitTest(lx, ly, m);
    if (hit !== -1) {
        selectedIdx.value = hit;
        dragging = true;
        canvasRef.value.setPointerCapture(e.pointerId);
        draw();
        return;
    }

    const nx = Math.round(vx);
    const ny = Math.round(vy);
    if (pts.some(([px]) => Math.round(px) === nx)) return;
    let insertIdx = pts.findIndex(([px]) => nx < px);
    if (insertIdx === -1) insertIdx = pts.length;
    pts.splice(insertIdx, 0, [nx, ny]);
    selectedIdx.value = insertIdx;
    dragging = true;
    canvasRef.value.setPointerCapture(e.pointerId);
    draw();
    emit("input", { [activeChannel.value]: serializePoints(pts) });
}

function onPointerMove(e) {
    const { lx, ly, vx, vy, m } = toValueXY(e.clientX, e.clientY);
    if (!dragging || selectedIdx.value < 0) {
        const nextHover = hitTest(lx, ly, m);
        if (nextHover !== hoverIdx.value) {
            hoverIdx.value = nextHover;
            canvasRef.value.style.cursor = nextHover !== -1 ? "grab" : "crosshair";
            draw();
        }
        return;
    }

    canvasRef.value.style.cursor = "grabbing";
    const minX = selectedIdx.value > 0 ? pts[selectedIdx.value - 1][0] + 1 : 0;
    const maxX = selectedIdx.value < pts.length - 1 ? pts[selectedIdx.value + 1][0] - 1 : 255;
    pts[selectedIdx.value] = [
        Math.max(minX, Math.min(maxX, Math.round(vx))),
        Math.max(0, Math.min(255, Math.round(vy)))
    ];
    draw();
    emit("input", { [activeChannel.value]: serializePoints(pts) });
}

function onPointerUp(e) {
    if (!dragging) return;
    dragging = false;
    if (canvasRef.value?.hasPointerCapture(e.pointerId)) {
        canvasRef.value.releasePointerCapture(e.pointerId);
    }
    emit("commit", { [activeChannel.value]: serializePoints(pts) });
}

function removePointAt(clientX, clientY) {
    if (pts.length <= 2) return;
    const { lx, ly, m } = toValueXY(clientX, clientY);
    const hit = hitTest(lx, ly, m);
    if (hit === -1) return;
    pts.splice(hit, 1);
    selectedIdx.value = -1;
    hoverIdx.value = -1;
    draw();
    emit("commit", { [activeChannel.value]: serializePoints(pts) });
}

watch(
    () => [props.layer[activeChannel.value], props.photoId, state.renderTick],
    () => {
        if (!dragging) {
            pts = getPoints(props.layer[activeChannel.value]);
        }
        computeHist();
        draw();
    }
);

onMounted(async () => {
    await nextTick();
    computeHist();
    draw();
});
</script>

<template>
    <div class="curve-wrap">
        <div class="curve-channels">
            <button
                v-for="ch in CHANNELS"
                :key="ch.key"
                type="button"
                class="btn btn-xs curve-ch-btn"
                :class="{ 'btn-active': activeChannel === ch.key }"
                @click="selectChannel(ch.key)"
            >
                {{ ch.label }}
                <span
                    v-if="isModified(layer[ch.key])"
                    class="curve-dot"
                    :style="{ background: ch.color }"
                />
            </button>
        </div>

        <canvas
            ref="canvasRef"
            class="curve-canvas"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
            @dblclick="removePointAt($event.clientX, $event.clientY)"
            @contextmenu.prevent="removePointAt($event.clientX, $event.clientY)"
        />

        <div class="curve-meta">
            <span v-if="selectedIdx >= 0 && pts[selectedIdx]" class="tabular">
                In: {{ pts[selectedIdx][0] }} · Out: {{ pts[selectedIdx][1] }}
            </span>
            <span v-else>Click to add · Dbl-click to remove</span>
            <button class="btn btn-xs" type="button" @click="applyPreset(IDENTITY)">
                Reset
            </button>
        </div>

        <div class="preset-row">
            <button
                v-for="p in PRESETS"
                :key="p.label"
                class="btn btn-xs"
                type="button"
                @click="applyPreset(p.value)"
            >
                {{ p.label }}
            </button>
        </div>
    </div>
</template>
