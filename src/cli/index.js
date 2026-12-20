import { writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { analyze, apply } from "../engine/index.js";
import { parseArgs, USAGE } from "./args.js";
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

export async function runCli(argv) {
    const { command, inputPath, outputPath, outputJson, effects } = parseArgs(argv);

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
        return;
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
}
