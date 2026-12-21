import { writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { detectFaceOrientation, detectFaces } from "../engine/face.js";
import { analyze, apply, computeAutoCrop } from "../engine/index.js";
import { clampRange, finiteNum, parseRatio } from "../engine/math.js";
import { parseArgs, USAGE } from "./args.js";
import { drawCropOverlay, drawFaceMarkers, drawHistOverlay } from "./debug.js";
import { loadFaceRuntime } from "./face-session.js";
import { renderHistogramCanvas } from "./histogram.js";
import { formatAnalyzeReport } from "./report.js";

export const MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".avif": "image/avif",
};

export function imageToCanvas(imageData) {
    const canvas = createCanvas(imageData.width, imageData.height);
    const ctx = canvas.getContext("2d");
    const out = ctx.createImageData(imageData.width, imageData.height);
    out.data.set(imageData.data);
    ctx.putImageData(out, 0, 0);
    return canvas;
}

function isAutoRotateEffect(effect) {
    return effect?.type === "rotate" && (effect.auto === true || effect.auto === "true");
}

function isAutoCropEffect(effect) {
    return effect?.type === "crop" && (effect.auto === true || effect.auto === "true");
}

async function tryDetectFaces(image, existingRuntime) {
    let runtime = existingRuntime;
    try {
        if (!runtime) runtime = await loadFaceRuntime();
        const faces = await detectFaces(image, runtime.ort, runtime.session);
        return { faces, runtime };
    } catch {
        return { faces: [], runtime };
    }
}

function computeManualCropRect(image, effect) {
    const { width: srcW, height: srcH } = image;
    if (srcW <= 0 || srcH <= 0) return { x: 0, y: 0, width: 100, height: 100, anchor: null };

    const sx = clampRange(Math.round((finiteNum(effect.x, 0) / 100) * srcW), 0, srcW - 1);
    const sy = clampRange(Math.round((finiteNum(effect.y, 0) / 100) * srcH), 0, srcH - 1);
    const maxW = srcW - sx;
    const maxH = srcH - sy;

    let sw = clampRange(Math.round((finiteNum(effect.width, 100) / 100) * srcW), 1, maxW);
    let sh = clampRange(Math.round((finiteNum(effect.height, 100) / 100) * srcH), 1, maxH);

    const r = parseRatio(effect.ratio);
    if (r > 0) {
        sh = Math.round(sw / r);
        if (sh > maxH) {
            sh = maxH;
            sw = Math.round(sh * r);
        }
        sw = clampRange(sw, 1, maxW);
        sh = clampRange(sh, 1, maxH);
    }

    return {
        x: (sx / srcW) * 100,
        y: (sy / srcH) * 100,
        width: (sw / srcW) * 100,
        height: (sh / srcH) * 100,
        anchor: null,
    };
}

async function resolveEffectsWithFace(rawInput, effects, log) {
    const resolvedEffects = [];
    let current = rawInput;
    let runtime = null;
    let lastCrop = null;

    for (const effect of effects) {
        if (isAutoRotateEffect(effect)) {
            if (!runtime) runtime = await loadFaceRuntime();
            const orientation = await detectFaceOrientation(current, runtime.ort, runtime.session);
            const resolved = { ...effect, angle: orientation.angle, auto: false };
            if (log) log(`rotate:auto -> ${orientation.angle}deg (conf=${orientation.confidence})`);
            resolvedEffects.push(resolved);
            current = apply(current, [resolved]);
        } else if (isAutoCropEffect(effect)) {
            const detected = await tryDetectFaces(current, runtime);
            runtime = detected.runtime;
            const autoCrop = computeAutoCrop(current, {
                ratio: effect.ratio,
                faces: detected.faces,
                minScale: effect.minScale,
            });
            lastCrop = {
                x: autoCrop.x,
                y: autoCrop.y,
                width: autoCrop.width,
                height: autoCrop.height,
                anchor: autoCrop.anchor,
            };
            const resolved = {
                type: "crop",
                x: autoCrop.x,
                y: autoCrop.y,
                width: autoCrop.width,
                height: autoCrop.height,
            };
            if (log) {
                log(
                    `crop:auto -> x=${autoCrop.x}% y=${autoCrop.y}% w=${autoCrop.width}% h=${autoCrop.height}% (faces=${detected.faces.length})`
                );
            }
            resolvedEffects.push(resolved);
            current = apply(current, [resolved]);
        } else if (effect?.type === "crop") {
            lastCrop = computeManualCropRect(current, effect);
            resolvedEffects.push(effect);
            current = apply(current, [effect]);
        } else {
            resolvedEffects.push(effect);
            current = apply(current, [effect]);
        }
    }

    return { resolvedEffects, result: current, runtime, lastCrop };
}

function remapCropToOutput(crop) {
    if (!crop) return null;
    return {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        anchor: crop.anchor
            ? {
                  x: (crop.anchor.x * 100 - crop.x) / Math.max(1e-6, crop.width),
                  y: (crop.anchor.y * 100 - crop.y) / Math.max(1e-6, crop.height),
              }
            : null,
    };
}

export async function runCli(argv) {
    const { command, inputPath, outputPath, outputJson, effects, debug } = parseArgs(argv);

    if (!inputPath) {
        console.error(USAGE);
        process.exit(1);
    }

    const img = await loadImage(inputPath);
    const srcCanvas = createCanvas(img.width, img.height);
    const srcCtx = srcCanvas.getContext("2d");
    srcCtx.drawImage(img, 0, 0);

    const start = performance.now();
    const image = srcCtx.getImageData(0, 0, img.width, img.height);
    const rawInput = { width: image.width, height: image.height, data: image.data };

    const { resolvedEffects, result, runtime: loadedRuntime, lastCrop } = await resolveEffectsWithFace(
        rawInput,
        effects,
        command === "analyze" ? null : console.log
    );
    let runtime = loadedRuntime;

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
        return;
    }

    const showHist = debug.has("hist");
    const showFace = debug.has("face");
    const showCrop = debug.has("crop");

    let outCanvas;
    if (command === "hist") {
        outCanvas = renderHistogramCanvas(result);
    } else if (command === "compare") {
        const geoEffects = resolvedEffects.filter((e) => e.type === "rotate" || e.type === "scale");
        const before = geoEffects.length > 0 ? apply(rawInput, geoEffects) : rawInput;
        const beforeCanvas = imageToCanvas(before);
        const afterCanvas = imageToCanvas(result);

        const outH = Math.max(before.height, result.height);
        const beforeY = Math.floor((outH - before.height) / 2);
        const afterY = Math.floor((outH - result.height) / 2);

        outCanvas = createCanvas(before.width + result.width, outH);
        const outCtx = outCanvas.getContext("2d");
        outCtx.fillStyle = "#141414";
        outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
        outCtx.drawImage(beforeCanvas, 0, beforeY);
        outCtx.drawImage(afterCanvas, before.width, afterY);

        if (showFace) {
            if (!runtime) runtime = await loadFaceRuntime();
            const beforeFaces = await detectFaces(before, runtime.ort, runtime.session);
            const afterFaces = await detectFaces(result, runtime.ort, runtime.session);
            outCtx.save();
            outCtx.translate(0, beforeY);
            drawFaceMarkers(outCtx, beforeFaces, 0);
            outCtx.restore();
            outCtx.save();
            outCtx.translate(0, afterY);
            drawFaceMarkers(outCtx, afterFaces, before.width);
            outCtx.restore();
        }

        if (showCrop && lastCrop) {
            outCtx.save();
            outCtx.translate(0, beforeY);
            drawCropOverlay(outCtx, before, lastCrop, 0, true);
            outCtx.restore();
            outCtx.save();
            outCtx.translate(0, afterY);
            drawCropOverlay(outCtx, result, remapCropToOutput(lastCrop), before.width, false);
            outCtx.restore();
        }

        if (showHist) {
            outCtx.save();
            outCtx.translate(0, beforeY);
            drawHistOverlay(outCtx, before, 0);
            outCtx.restore();
            outCtx.save();
            outCtx.translate(0, afterY);
            drawHistOverlay(outCtx, result, before.width);
            outCtx.restore();
        }
    } else {
        outCanvas = imageToCanvas(result);
        const outCtx = outCanvas.getContext("2d");

        if (showFace) {
            if (!runtime) runtime = await loadFaceRuntime();
            const faces = await detectFaces(result, runtime.ort, runtime.session);
            drawFaceMarkers(outCtx, faces, 0);
        }

        if (showCrop && lastCrop) {
            drawCropOverlay(outCtx, result, remapCropToOutput(lastCrop), 0, false);
        }

        if (showHist) {
            drawHistOverlay(outCtx, result, 0);
        }
    }

    const mime = MIME_BY_EXT[extname(outputPath).toLowerCase()] ?? "image/png";
    const buffer = outCanvas.toBuffer(mime);
    await writeFile(outputPath, buffer);
    const elapsed = (performance.now() - start).toFixed(1);
    console.log(`Saved ${outputPath} (${outCanvas.width}x${outCanvas.height}) in ${elapsed}ms`);
}
