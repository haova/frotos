import { writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { detectFaceOrientation, detectFaces } from "../engine/face.js";
import { analyze, apply } from "../engine/index.js";
import { parseArgs, USAGE } from "./args.js";
import { drawFaceMarkers, drawHistOverlay } from "./debug.js";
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

async function resolveEffectsWithFace(rawInput, effects) {
    const resolvedEffects = [];
    let current = rawInput;
    let runtime = null;

    for (const effect of effects) {
        if (isAutoRotateEffect(effect)) {
            if (!runtime) runtime = await loadFaceRuntime();
            const orientation = await detectFaceOrientation(current, runtime.ort, runtime.session);
            const resolved = { ...effect, angle: orientation.angle, auto: false };
            resolvedEffects.push(resolved);
            current = apply(current, [resolved]);
        } else {
            resolvedEffects.push(effect);
            current = apply(current, [effect]);
        }
    }

    return { resolvedEffects, result: current, runtime };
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

    const { resolvedEffects, result, runtime: loadedRuntime } = await resolveEffectsWithFace(rawInput, effects);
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

    let outCanvas;
    if (command === "hist") {
        outCanvas = renderHistogramCanvas(result);
    } else if (command === "compare") {
        const geoEffects = resolvedEffects.filter(
            (e) => e.type === "crop" || e.type === "rotate" || e.type === "scale"
        );
        const before = geoEffects.length > 0 ? apply(rawInput, geoEffects) : rawInput;
        const beforeCanvas = imageToCanvas(before);
        const afterCanvas = imageToCanvas(result);

        outCanvas = createCanvas(before.width + result.width, Math.max(before.height, result.height));
        const outCtx = outCanvas.getContext("2d");
        outCtx.drawImage(beforeCanvas, 0, 0);
        outCtx.drawImage(afterCanvas, before.width, 0);

        if (showFace) {
            if (!runtime) runtime = await loadFaceRuntime();
            const beforeFaces = await detectFaces(before, runtime.ort, runtime.session);
            const afterFaces = await detectFaces(result, runtime.ort, runtime.session);
            drawFaceMarkers(outCtx, beforeFaces, 0);
            drawFaceMarkers(outCtx, afterFaces, before.width);
        }

        if (showHist) {
            drawHistOverlay(outCtx, before, 0);
            drawHistOverlay(outCtx, result, before.width);
        }
    } else {
        outCanvas = imageToCanvas(result);
        const outCtx = outCanvas.getContext("2d");

        if (showFace) {
            if (!runtime) runtime = await loadFaceRuntime();
            const faces = await detectFaces(result, runtime.ort, runtime.session);
            drawFaceMarkers(outCtx, faces, 0);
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
