#!/usr/bin/env bun
import { writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { analyze, apply } from "./engine.js";

const MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".avif": "image/avif",
};

const args = process.argv.slice(2);
let command = "edit";
let startIdx = 0;

if (args[0] === "edit" || args[0] === "compare" || args[0] === "hist" || args[0] === "analyze") {
    command = args[0];
    startIdx = 1;
}

let inputPath;
let outputPath;
let outputJson = false;
const positional = [];
const effects = [];

function parseEffect(spec) {
    const colonIdx = spec.indexOf(":");
    const type = colonIdx === -1 ? spec : spec.slice(0, colonIdx);
    const effect = { type };
    if (colonIdx !== -1) {
        const paramsStr = spec.slice(colonIdx + 1);
        for (const pair of paramsStr.split(",")) {
            if (!pair) continue;
            const [k, v] = pair.split("=");
            if (k && v !== undefined) {
                const num = Number(v);
                effect[k] = Number.isNaN(num) ? v : num;
            }
        }
    }
    return effect;
}

for (let i = startIdx; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-i" && args[i + 1] !== undefined) {
        inputPath = args[++i];
    } else if (arg === "-o" && args[i + 1] !== undefined) {
        outputPath = args[++i];
    } else if (arg === "-e" && args[i + 1] !== undefined) {
        effects.push(parseEffect(args[++i]));
    } else if (command === "analyze" && arg === "--json") {
        outputJson = true;
    } else {
        positional.push(arg);
    }
}

inputPath = inputPath ?? positional[0];
outputPath = outputPath ?? positional[1] ?? (command === "analyze" ? undefined : "output.png");

if (!inputPath) {
    console.error("Usage: frotos [edit|compare|hist|analyze] -i <input-image> [-o <output>] [-e <type>:<k>=<v>,...] [--json]");
    process.exit(1);
}

function formatAnalyzeReport(r, elapsedMs) {
    const s = r.sharpness;
    const e = r.exposure;
    const n = r.noise;
    const c = r.composition;
    const tiltStr = `${c.tiltDeg > 0 ? "+" : ""}${c.tiltDeg.toFixed(1)}°`;
    return [
        `File:        ${r.file} (${r.width}x${r.height})`,
        `Score:       ${r.score}/100`,
        `Sharpness:   focusPeak=${s.focusPeak.toFixed(1)} global=${s.global.toFixed(1)} focusPoint=(${s.focusPoint.x.toFixed(2)}, ${s.focusPoint.y.toFixed(2)}) blurry=${s.blurry}`,
        `Exposure:    status=${e.status} mean=${e.mean.toFixed(1)} median=${e.median.toFixed(1)} contrast=${e.contrast.toFixed(1)} range=${e.range.toFixed(1)} clippedHi=${(e.clippedHi * 100).toFixed(2)}% clippedLo=${(e.clippedLo * 100).toFixed(2)}% sat=${(e.saturation * 100).toFixed(1)}%`,
        `Noise:       sigma=${n.sigma.toFixed(2)} noisy=${n.noisy}`,
        `Composition: thirds=${c.thirdsScore.toFixed(2)} balance=${c.balance.toFixed(2)} tilt=${tiltStr} edgeClip=${c.edgeClip} center=(${c.center.x.toFixed(2)}, ${c.center.y.toFixed(2)})`,
        `dHash:       ${r.dhash}`,
        `Elapsed:     ${elapsedMs}ms`,
    ].join("\n");
}

function renderHistogramCanvas(image, width = 1024, height = 512, compact = false) {
    const padX = compact ? 6 : 32;
    const padTop = compact ? 6 : 24;
    const padBottom = compact ? 6 : 36;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;

    const histR = new Uint32Array(256);
    const histG = new Uint32Array(256);
    const histB = new Uint32Array(256);

    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        histR[data[i]]++;
        histG[data[i + 1]]++;
        histB[data[i + 2]]++;
    }

    let maxCount = 0;
    for (let i = 1; i < 255; i++) {
        if (histR[i] > maxCount) maxCount = histR[i];
        if (histG[i] > maxCount) maxCount = histG[i];
        if (histB[i] > maxCount) maxCount = histB[i];
    }
    if (maxCount === 0) {
        maxCount = Math.max(1, histR[0], histR[255], histG[0], histG[255], histB[0], histB[255]);
    }

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = compact ? "rgba(20, 20, 20, 0.78)" : "#141414";
    ctx.fillRect(0, 0, width, height);

    // Grid & frame
    ctx.strokeStyle = compact ? "rgba(255, 255, 255, 0.1)" : "#262626";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
        const gx = padX + (plotW * i) / 4;
        const gy = padTop + (plotH * i) / 4;
        ctx.beginPath();
        ctx.moveTo(gx, padTop);
        ctx.lineTo(gx, padTop + plotH);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(padX, gy);
        ctx.lineTo(padX + plotW, gy);
        ctx.stroke();
    }
    ctx.strokeStyle = compact ? "rgba(255, 255, 255, 0.25)" : "#333333";
    ctx.strokeRect(padX, padTop, plotW, plotH);

    if (!compact) {
        ctx.fillStyle = "#888888";
        ctx.font = "12px sans-serif";
        ctx.textAlign = "center";
        for (const tick of [0, 64, 128, 192, 255]) {
            const tx = padX + (tick / 255) * plotW;
            ctx.fillText(String(tick), tx, padTop + plotH + 20);
        }
    }

    const drawLine = (hist, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = compact ? 1.25 : 2;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (let i = 0; i < 256; i++) {
            const x = padX + (i / 255) * plotW;
            const y = padTop + plotH - Math.min(1, hist[i] / maxCount) * plotH;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    };

    drawLine(histR, "#ff4d4d");
    drawLine(histG, "#4dff4d");
    drawLine(histB, "#4d88ff");

    return canvas;
}

const img = await loadImage(inputPath);
const srcCanvas = createCanvas(img.width, img.height);
const srcCtx = srcCanvas.getContext("2d");
srcCtx.drawImage(img, 0, 0);

const start = performance.now();
const image = srcCtx.getImageData(0, 0, img.width, img.height);
function imageToCanvas(imageData) {
    const canvas = createCanvas(imageData.width, imageData.height);
    const ctx = canvas.getContext("2d");
    const out = ctx.createImageData(imageData.width, imageData.height);
    out.data.set(imageData.data);
    ctx.putImageData(out, 0, 0);
    return canvas;
}

const rawInput = { width: image.width, height: image.height, data: image.data };
const result = apply(rawInput, effects);

if (command === "analyze") {
    const metrics = analyze(result);
    const elapsed = (performance.now() - start).toFixed(1);
    const report = { file: inputPath, ...metrics };
    const useJson = outputJson || Boolean(outputPath && extname(outputPath).toLowerCase() === ".json");
    const output = useJson ? JSON.stringify(report, null, 2) : formatAnalyzeReport(report, elapsed);
    if (outputPath) {
        await writeFile(outputPath, output + "\n");
        console.log(`Saved ${outputPath} in ${elapsed}ms`);
    } else {
        console.log(output);
    }
    process.exit(0);
}

let outCanvas;
if (command === "hist") {
    outCanvas = renderHistogramCanvas(result);
} else if (command === "compare") {
    const geoEffects = effects.filter((e) => e.type === "crop" || e.type === "rotate" || e.type === "scale");
    const before = geoEffects.length > 0 ? apply(rawInput, geoEffects) : rawInput;
    const beforeCanvas = imageToCanvas(before);
    const afterCanvas = imageToCanvas(result);

    outCanvas = createCanvas(before.width + result.width, Math.max(before.height, result.height));
    const outCtx = outCanvas.getContext("2d");
    outCtx.drawImage(beforeCanvas, 0, 0);
    outCtx.drawImage(afterCanvas, before.width, 0);

    const drawHistOverlay = (imgData, offsetX) => {
        const margin = Math.max(6, Math.round(Math.min(imgData.width, imgData.height) * 0.02));
        const histW = Math.min(320, imgData.width - margin * 2, Math.max(80, Math.round(imgData.width * 0.28)));
        const histH = Math.min(160, imgData.height - margin * 2, Math.max(40, Math.round(histW * 0.5)));
        if (histW >= 32 && histH >= 16) {
            const histCanvas = renderHistogramCanvas(imgData, histW, histH, true);
            outCtx.drawImage(histCanvas, offsetX + imgData.width - histW - margin, imgData.height - histH - margin);
        }
    };

    drawHistOverlay(before, 0);
    drawHistOverlay(result, before.width);
} else {
    outCanvas = imageToCanvas(result);
}

const mime = MIME_BY_EXT[extname(outputPath).toLowerCase()] ?? "image/png";
const buffer = outCanvas.toBuffer(mime);
await writeFile(outputPath, buffer);
const elapsed = (performance.now() - start).toFixed(1);
console.log(`Saved ${outputPath} (${outCanvas.width}x${outCanvas.height}) in ${elapsed}ms`);
