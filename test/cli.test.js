import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { parseEffect } from "../src/cli/args.js";
import { makeBalancedScene } from "./helpers.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = resolve(__dirname, "..", "bin", "frotos.js");

let tmpDir;
let inputPng;
const SRC_W = 240;
const SRC_H = 160;

function runCli(args, cwd = tmpDir) {
    return spawnSync(process.execPath, [CLI_PATH, ...args], {
        cwd,
        encoding: "utf8",
    });
}

async function fileExists(p) {
    try {
        await access(p);
        return true;
    } catch {
        return false;
    }
}

before(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "frotos-cli-test-"));
    const scene = makeBalancedScene(SRC_W, SRC_H);
    const canvas = createCanvas(SRC_W, SRC_H);
    const ctx = canvas.getContext("2d");
    const imgData = ctx.createImageData(SRC_W, SRC_H);
    imgData.data.set(scene.data);
    ctx.putImageData(imgData, 0, 0);
    inputPng = join(tmpDir, "input.png");
    await writeFile(inputPng, canvas.toBuffer("image/png"));
});

after(async () => {
    if (tmpDir) {
        await rm(tmpDir, { recursive: true, force: true });
    }
});

describe("frotos CLI edit/hist/compare", () => {
    it("defaults to edit and scales image with -i/-o/-e flags", async () => {
        const outPath = join(tmpDir, "scaled.png");
        const res = runCli(["-i", inputPng, "-o", outPath, "-e", "scale:value=50"]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(outPath);
        assert.equal(img.width, SRC_W / 2);
        assert.equal(img.height, SRC_H / 2);
    });

    it("accepts explicit edit with positional arguments", async () => {
        const outPath = join(tmpDir, "cropped.png");
        const res = runCli(["edit", inputPng, outPath, "-e", "crop:x=10,y=10,width=50,height=50"]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(outPath);
        assert.equal(img.width, Math.round(SRC_W * 0.5));
        assert.equal(img.height, Math.round(SRC_H * 0.5));
    });

    it("chains multiple -e flags in order", async () => {
        const outPath = join(tmpDir, "chained.png");
        const res = runCli([
            "edit",
            "-i",
            inputPng,
            "-o",
            outPath,
            "-e",
            "crop:x=0,y=0,width=50,height=100",
            "-e",
            "rotate:angle=90",
            "-e",
            "scale:value=50",
        ]);
        assert.equal(res.status, 0, res.stderr);
        // 240x160 -> crop 120x160 -> rotate 160x120 -> scale 80x60
        const img = await loadImage(outPath);
        assert.equal(img.width, 80);
        assert.equal(img.height, 60);
    });

    it("writes valid .png, .jpg, and .webp outputs", async () => {
        for (const ext of [".png", ".jpg", ".webp"]) {
            const outPath = join(tmpDir, `format${ext}`);
            const res = runCli(["edit", "-i", inputPng, "-o", outPath, "-e", "balance"]);
            assert.equal(res.status, 0, `failed for ${ext}: ${res.stderr}`);
            const img = await loadImage(outPath);
            assert.equal(img.width, SRC_W);
            assert.equal(img.height, SRC_H);
        }
    });

    it("renders a 1024x512 RGB histogram with hist command", async () => {
        const outPath = join(tmpDir, "hist.png");
        const res = runCli(["hist", "-i", inputPng, "-o", outPath]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(outPath);
        assert.equal(img.width, 1024);
        assert.equal(img.height, 512);
    });

    it("renders side-by-side compare output with and without geometry effects", async () => {
        const cmpPlain = join(tmpDir, "compare-plain.png");
        const res1 = runCli(["compare", "-i", inputPng, "-o", cmpPlain, "-e", "balance"]);
        assert.equal(res1.status, 0, res1.stderr);
        const img1 = await loadImage(cmpPlain);
        assert.equal(img1.width, SRC_W * 2);
        assert.equal(img1.height, SRC_H);

        const cmpScaled = join(tmpDir, "compare-scaled.png");
        const res2 = runCli(["compare", "-i", inputPng, "-o", cmpScaled, "-e", "scale:value=50", "-e", "balance"]);
        assert.equal(res2.status, 0, res2.stderr);
        const img2 = await loadImage(cmpScaled);
        assert.equal(img2.width, SRC_W);
        assert.equal(img2.height, SRC_H / 2);
    });

    it("writes output.png in cwd when -o is omitted for edit", async () => {
        const defaultCwd = await mkdtemp(join(tmpDir, "default-out-"));
        const res = runCli(["edit", "-i", inputPng, "-e", "scale:value=50"], defaultCwd);
        assert.equal(res.status, 0, res.stderr);
        const defaultOut = join(defaultCwd, "output.png");
        assert.equal(await fileExists(defaultOut), true);
        const img = await loadImage(defaultOut);
        assert.equal(img.width, SRC_W / 2);
        assert.equal(img.height, SRC_H / 2);
    });

    it("accepts positional arguments for hist and compare", async () => {
        const histPos = join(tmpDir, "hist-pos.png");
        const rHist = runCli(["hist", inputPng, histPos]);
        assert.equal(rHist.status, 0, rHist.stderr);
        const imgHist = await loadImage(histPos);
        assert.equal(imgHist.width, 1024);
        assert.equal(imgHist.height, 512);

        const cmpPos = join(tmpDir, "compare-pos.png");
        const rCmp = runCli(["compare", inputPng, cmpPos, "-e", "balance"]);
        assert.equal(rCmp.status, 0, rCmp.stderr);
        const imgCmp = await loadImage(cmpPos);
        assert.equal(imgCmp.width, SRC_W * 2);
        assert.equal(imgCmp.height, SRC_H);
    });

    it("parses parameterless effects, negative numbers, and crop ratio strings", async () => {
        const outPath = join(tmpDir, "parsed-effects.png");
        const res = runCli([
            "edit",
            "-i",
            inputPng,
            "-o",
            outPath,
            "-e",
            "balance",
            "-e",
            "blur",
            "-e",
            "detail:tex=20,clar=-10",
            "-e",
            "grain",
            "-e",
            "adjust:exp=110,temp=-15,tint=10",
            "-e",
            "crop:x=5,y=5,width=80,ratio=16/9",
            "-e",
            "rotate:angle=-90",
        ]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(outPath);
        assert.ok(img.width > 0 && img.height > 0);
        // After 16/9 crop (width=80% of 240 = 192 -> height ~108) and -90 rotate => ~108x192
        assert.equal(img.height, 192);
        assert.ok(Math.abs(img.width - 108) <= 1, `expected width ~108 after crop+rotate, got ${img.width}`);
    });

    it("places brighter edited image on the right half in compare mode", async () => {
        const cmpExp = join(tmpDir, "compare-exp.png");
        const res = runCli(["compare", "-i", inputPng, "-o", cmpExp, "-e", "adjust:exp=180"]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(cmpExp);
        const canvas = createCanvas(img.width, img.height);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const { data } = ctx.getImageData(0, 0, img.width, img.height);

        const halfW = img.width / 2;
        let leftSum = 0;
        let rightSum = 0;
        let count = 0;
        for (let y = 0; y < img.height; y++) {
            for (let x = 0; x < halfW; x++) {
                const li = (y * img.width + x) * 4;
                const ri = (y * img.width + (x + halfW)) * 4;
                leftSum += 0.299 * data[li] + 0.587 * data[li + 1] + 0.114 * data[li + 2];
                rightSum += 0.299 * data[ri] + 0.587 * data[ri + 1] + 0.114 * data[ri + 2];
                count++;
            }
        }
        assert.ok(rightSum / count > leftSum / count, `expected right half brighter than left half`);
    });

    it("applies tone curve effect via CLI flags", async () => {
        const outPath = join(tmpDir, "curve.png");
        const res = runCli([
            "edit",
            "-i",
            inputPng,
            "-o",
            outPath,
            "-e",
            "curve:rgb=0:0/128:165/255:255,b=0:15/255:245",
        ]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(outPath);
        assert.equal(img.width, SRC_W);
        assert.equal(img.height, SRC_H);
    });

    it("hides histogram overlays by default and shows 1 for edit / 2 for compare with -d hist", async () => {
        const editPlain = join(tmpDir, "edit-plain.png");
        const editHist = join(tmpDir, "edit-hist.png");
        assert.equal(runCli(["edit", "-i", inputPng, "-o", editPlain]).status, 0);
        assert.equal(runCli(["edit", "-i", inputPng, "-o", editHist, "-d", "hist"]).status, 0);

        const loadPixels = async (path) => {
            const img = await loadImage(path);
            const canvas = createCanvas(img.width, img.height);
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            return ctx.getImageData(0, 0, img.width, img.height);
        };

        const diffRegion = (a, b, x0, y0, x1, y1) => {
            let diff = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const ai = (y * a.width + x) * 4;
                    const bi = (y * b.width + x) * 4;
                    diff +=
                        Math.abs(a.data[ai] - b.data[bi]) +
                        Math.abs(a.data[ai + 1] - b.data[bi + 1]) +
                        Math.abs(a.data[ai + 2] - b.data[bi + 2]);
                }
            }
            return diff;
        };

        const pPlain = await loadPixels(editPlain);
        const pHist = await loadPixels(editHist);
        assert.ok(diffRegion(pPlain, pHist, SRC_W - 70, SRC_H - 40, SRC_W - 10, SRC_H - 10) > 100);
        assert.equal(diffRegion(pPlain, pHist, 0, 0, 40, 40), 0);

        const cmpNoHist = join(tmpDir, "cmp-no-hist.png");
        const cmpWithHist = join(tmpDir, "cmp-with-hist.png");
        assert.equal(runCli(["compare", "-i", inputPng, "-o", cmpNoHist]).status, 0);
        assert.equal(runCli(["compare", "-i", inputPng, "-o", cmpWithHist, "--debug", "hist"]).status, 0);

        const cPlain = await loadPixels(cmpNoHist);
        const cHist = await loadPixels(cmpWithHist);
        assert.equal(diffRegion(cPlain, pPlain, SRC_W - 70, SRC_H - 40, SRC_W - 10, SRC_H - 10), 0);
        assert.ok(diffRegion(cPlain, cHist, SRC_W - 70, SRC_H - 40, SRC_W - 10, SRC_H - 10) > 100);
        assert.ok(diffRegion(cPlain, cHist, SRC_W * 2 - 70, SRC_H - 40, SRC_W * 2 - 10, SRC_H - 10) > 100);
    });

    it("parses standalone effect flags without value as true", () => {
        assert.deepEqual(parseEffect("rotate:auto"), { type: "rotate", auto: true });
        assert.deepEqual(parseEffect("crop:auto,ratio=4/5"), { type: "crop", auto: true, ratio: "4/5" });
        assert.deepEqual(parseEffect("rotate:auto=false"), { type: "rotate", auto: false });
        assert.deepEqual(parseEffect("balance"), { type: "balance" });
    });

    it("supports -e rotate:auto and -d face flags via YuNet", async () => {
        const outPath = join(tmpDir, "auto-rotate-face.png");
        const res = runCli(["edit", "-i", inputPng, "-o", outPath, "-e", "rotate:auto", "-d", "hist,face"]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(outPath);
        assert.equal(img.width, SRC_W);
        assert.equal(img.height, SRC_H);
    });

    it("supports -e crop:auto with ratio and -d crop only when a crop was applied", async () => {
        const outPath = join(tmpDir, "auto-crop.png");
        const res = runCli(["edit", "-i", inputPng, "-o", outPath, "-e", "crop:auto,ratio=1/1", "-d", "crop"]);
        assert.equal(res.status, 0, res.stderr);
        const img = await loadImage(outPath);
        assert.ok(Math.abs(img.width / img.height - 1) < 0.05, `expected square crop, got ${img.width}x${img.height}`);

        const plainPath = join(tmpDir, "no-crop-plain.png");
        const noCropDebugPath = join(tmpDir, "no-crop-debug.png");
        assert.equal(runCli(["edit", "-i", inputPng, "-o", plainPath]).status, 0);
        assert.equal(runCli(["edit", "-i", inputPng, "-o", noCropDebugPath, "-d", "crop"]).status, 0);
        const pPlain = await readFile(plainPath);
        const pNoCrop = await readFile(noCropDebugPath);
        assert.equal(Buffer.compare(pPlain, pNoCrop), 0);

        const cmpManualPath = join(tmpDir, "compare-manual-crop.png");
        const resManual = runCli([
            "compare",
            "-i",
            inputPng,
            "-o",
            cmpManualPath,
            "-e",
            "crop:x=10,y=10,width=50,height=50",
            "-d",
            "crop",
        ]);
        assert.equal(resManual.status, 0, resManual.stderr);
        const imgManual = await loadImage(cmpManualPath);
        assert.equal(imgManual.width, SRC_W + Math.round(SRC_W * 0.5));
        assert.equal(imgManual.height, SRC_H);

        const cmpCropPath = join(tmpDir, "compare-crop.png");
        const res3 = runCli(["compare", "-i", inputPng, "-o", cmpCropPath, "-e", "crop:auto,ratio=1/1", "-d", "crop"]);
        assert.equal(res3.status, 0, res3.stderr);
        const img3 = await loadImage(cmpCropPath);
        assert.ok(img3.width > SRC_W && img3.width < SRC_W * 2, `expected left uncropped + right cropped, got ${img3.width}`);
        assert.equal(img3.height, SRC_H);
    });
});

describe("frotos CLI analyze", () => {
    it("prints text report to stdout without creating output.png", async () => {
        const analyzeCwd = await mkdtemp(join(tmpDir, "analyze-cwd-"));
        const res = runCli(["analyze", "-i", inputPng], analyzeCwd);
        assert.equal(res.status, 0, res.stderr);

        for (const label of ["File:", "Score:", "Sharpness:", "Exposure:", "Noise:", "Composition:", "dHash:"]) {
            assert.ok(res.stdout.includes(label), `missing label "${label}" in:\n${res.stdout}`);
        }
        assert.equal(await fileExists(join(analyzeCwd, "output.png")), false);
    });

    it("prints valid JSON with documented fields when --json is passed", () => {
        const res = runCli(["analyze", "-i", inputPng, "--json"]);
        assert.equal(res.status, 0, res.stderr);
        const data = JSON.parse(res.stdout);
        assert.equal(data.width, SRC_W);
        assert.equal(data.height, SRC_H);
        assert.ok(data.sharpness && data.exposure && data.noise && data.composition);
        assert.match(data.dhash, /^[0-9a-f]{16}$/);
        assert.equal(typeof data.score, "number");
    });

    it("writes JSON for .json -o path and text for .txt -o path", async () => {
        const jsonPath = join(tmpDir, "report.json");
        const resJson = runCli(["analyze", "-i", inputPng, "-o", jsonPath]);
        assert.equal(resJson.status, 0, resJson.stderr);
        const parsed = JSON.parse(await readFile(jsonPath, "utf8"));
        assert.equal(parsed.width, SRC_W);

        const txtPath = join(tmpDir, "report.txt");
        const resTxt = runCli(["analyze", "-i", inputPng, "-o", txtPath]);
        assert.equal(resTxt.status, 0, resTxt.stderr);
        const txt = await readFile(txtPath, "utf8");
        assert.ok(txt.includes("Score:"));
        assert.ok(txt.includes("Sharpness:"));
    });

    it("applies -e effects before analyzing", () => {
        const base = JSON.parse(runCli(["analyze", "-i", inputPng, "--json"]).stdout);
        const blurred = JSON.parse(runCli(["analyze", "-i", inputPng, "-e", "blur:radius=10", "--json"]).stdout);
        assert.ok(
            blurred.sharpness.focusPeak < base.sharpness.focusPeak,
            `expected blurred focusPeak (${blurred.sharpness.focusPeak}) < base (${base.sharpness.focusPeak})`
        );
    });

    it("accepts positional arguments and lets --json override .txt extension", async () => {
        const resPosJson = runCli(["analyze", inputPng, "--json"]);
        assert.equal(resPosJson.status, 0, resPosJson.stderr);
        assert.equal(JSON.parse(resPosJson.stdout).width, SRC_W);

        const posOutJson = join(tmpDir, "pos-report.json");
        const resPosFile = runCli(["analyze", inputPng, posOutJson]);
        assert.equal(resPosFile.status, 0, resPosFile.stderr);
        assert.equal(JSON.parse(await readFile(posOutJson, "utf8")).width, SRC_W);

        const overrideTxt = join(tmpDir, "override.txt");
        const resOverride = runCli(["analyze", "-i", inputPng, "--json", "-o", overrideTxt]);
        assert.equal(resOverride.status, 0, resOverride.stderr);
        assert.equal(JSON.parse(await readFile(overrideTxt, "utf8")).width, SRC_W);
    });
});

describe("frotos CLI error handling", () => {
    it("exits non-zero with usage message when input is missing", () => {
        const res = runCli(["analyze"]);
        assert.notEqual(res.status, 0);
        assert.ok(res.stderr.includes("Usage:"), `expected Usage in stderr, got: ${res.stderr}`);
    });

    it("exits non-zero when input file does not exist", () => {
        const res = runCli(["analyze", "-i", join(tmpDir, "does-not-exist.png")]);
        assert.notEqual(res.status, 0);
    });
});
