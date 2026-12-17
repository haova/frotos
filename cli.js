#!/usr/bin/env bun
import { writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { apply } from "./engine.js";

const args = process.argv.slice(2);
let command = "edit";
let startIdx = 0;

if (args[0] === "edit" || args[0] === "compare" || args[0] === "hist") {
    command = args[0];
    startIdx = 1;
}

let inputPath;
let outputPath;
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
    if (arg === "-i" && args[i + 1]) {
        inputPath = args[++i];
    } else if (arg === "-o" && args[i + 1]) {
        outputPath = args[++i];
    } else if (arg === "-e" && args[i + 1]) {
        effects.push(parseEffect(args[++i]));
    } else {
        positional.push(arg);
    }
}

inputPath = inputPath ?? positional[0];
outputPath = outputPath ?? positional[1] ?? "output.png";

if (!inputPath) {
    console.error("Usage: frotos [edit|compare|hist] -i <input-image> [-o <output-image>] [-e <type>:<k>=<v>,...]");
    process.exit(1);
}

function renderHistogramCanvas(image) {
    const width = 1024;
    const height = 512;
    const padX = 32;
    const padTop = 24;
    const padBottom = 36;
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

    ctx.fillStyle = "#141414";
    ctx.fillRect(0, 0, width, height);

    // Grid & frame
    ctx.strokeStyle = "#262626";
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
    ctx.strokeStyle = "#333333";
    ctx.strokeRect(padX, padTop, plotW, plotH);

    // X-axis ticks
    ctx.fillStyle = "#888888";
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    for (const tick of [0, 64, 128, 192, 255]) {
        const tx = padX + (tick / 255) * plotW;
        ctx.fillText(String(tick), tx, padTop + plotH + 20);
    }

    const drawLine = (hist, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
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
const result = apply({ width: image.width, height: image.height, data: image.data }, effects);

let outCanvas;
if (command === "hist") {
    outCanvas = renderHistogramCanvas(result);
} else {
    const resCanvas = createCanvas(result.width, result.height);
    const resCtx = resCanvas.getContext("2d");
    const outImage = resCtx.createImageData(result.width, result.height);
    outImage.data.set(result.data);
    resCtx.putImageData(outImage, 0, 0);

    outCanvas = resCanvas;
    if (command === "compare") {
        outCanvas = createCanvas(img.width + result.width, Math.max(img.height, result.height));
        const outCtx = outCanvas.getContext("2d");
        outCtx.drawImage(srcCanvas, 0, 0);
        outCtx.drawImage(resCanvas, img.width, 0);
    }
}

const MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".avif": "image/avif",
};

const mime = MIME_BY_EXT[extname(outputPath).toLowerCase()] ?? "image/png";
const buffer = outCanvas.toBuffer(mime);
await writeFile(outputPath, buffer);
const elapsed = (performance.now() - start).toFixed(1);
console.log(`Saved ${outputPath} (${outCanvas.width}x${outCanvas.height}) in ${elapsed}ms`);
