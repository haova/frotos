#!/usr/bin/env bun
import { writeFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { apply } from "./engine.js";

const args = process.argv.slice(2);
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

for (let i = 0; i < args.length; i++) {
    if (args[i] === "-e" && args[i + 1]) {
        effects.push(parseEffect(args[++i]));
    } else {
        positional.push(args[i]);
    }
}

const [inputPath, outputPath = "output.png"] = positional;

if (!inputPath) {
    console.error("Usage: frotos <input-image> [output-image] [-e <type>:<k>=<v>,...]");
    process.exit(1);
}

const img = await loadImage(inputPath);
const srcCanvas = createCanvas(img.width, img.height);
const srcCtx = srcCanvas.getContext("2d");
srcCtx.drawImage(img, 0, 0);

const start = performance.now();
const image = srcCtx.getImageData(0, 0, img.width, img.height);
const result = apply({ width: image.width, height: image.height, data: image.data }, effects);

const outCanvas = createCanvas(result.width, result.height);
const outCtx = outCanvas.getContext("2d");
const outImage = outCtx.createImageData(result.width, result.height);
outImage.data.set(result.data);
outCtx.putImageData(outImage, 0, 0);

const buffer = outCanvas.toBuffer("image/png");
await writeFile(outputPath, buffer);
const elapsed = (performance.now() - start).toFixed(1);
console.log(`Saved ${outputPath} (${result.width}x${result.height}) in ${elapsed}ms`);
