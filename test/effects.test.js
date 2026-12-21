import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { apply } from "../src/engine/index.js";
import {
    cloneImage,
    edgeEnergy,
    lumaStdDev,
    makeCheckerboard,
    makeImage,
    makeSolid,
    meanChroma,
    meanLuma,
    meanRGB,
    pixelAt,
} from "./helpers.js";

describe("apply general contracts", () => {
    it("returns identical dimensions and pixels when given no effects", () => {
        const src = makeImage(40, 30, (x, y) => [x * 5, y * 7, (x + y) * 3, 255]);
        const out = apply(src, []);
        assert.equal(out.width, src.width);
        assert.equal(out.height, src.height);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("behaves identically when effects argument is omitted", () => {
        const src = makeImage(24, 18, (x, y) => [x * 9, y * 11, 100, 255]);
        const omitted = apply(src);
        const empty = apply(src, []);
        assert.equal(omitted.width, empty.width);
        assert.equal(omitted.height, empty.height);
        assert.deepEqual(Array.from(omitted.data), Array.from(empty.data));
    });

    it("ignores unknown effect types without crashing", () => {
        const src = makeImage(20, 20, (x, y) => [x * 10, y * 10, 80, 255]);
        const out = apply(src, [{ type: "unknown-effect", foo: 123 }]);
        assert.equal(out.width, src.width);
        assert.equal(out.height, src.height);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("safely skips null and non-object entries in effects", () => {
        const src = makeSolid(12, 12, 90, 120, 150, 255);
        const out = apply(src, [null, undefined, "blur", 42, { type: "adjust", exp: 100 }]);
        assert.equal(out.width, src.width);
        assert.equal(out.height, src.height);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("is deterministic across repeated calls on identical inputs", () => {
        const src = makeImage(40, 30, (x, y) => [40 + x * 4, 60 + y * 5, 110, 255]);
        const chain = [
            { type: "balance", strength: 80 },
            { type: "detail", tex: 25, clar: 15 },
            { type: "adjust", exp: 110, con: 115, temp: 10, vib: 20 },
            { type: "curve", rgb: "0:0/64:48/192:208/255:255", b: "0:15/255:245" },
            { type: "grain", amount: 30, size: 25, roughness: 50, color: 20 },
        ];
        const a = apply(cloneImage(src), chain);
        const b = apply(cloneImage(src), chain);
        assert.equal(a.width, b.width);
        assert.equal(a.height, b.height);
        assert.deepEqual(Array.from(a.data), Array.from(b.data));
    });

    it("handles 1x1, extreme-aspect, and fully transparent images safely", () => {
        const allEffects = [
            { type: "crop", x: 10, y: 10, width: 80, height: 80 },
            { type: "scale", value: 50 },
            { type: "rotate", angle: 90 },
            { type: "balance", strength: 100 },
            { type: "blur", radius: 4 },
            { type: "detail", tex: 30, clar: 30 },
            { type: "grain", amount: 30, size: 25, roughness: 50, color: 20 },
            { type: "adjust", exp: 120, con: 115, sat: 120, vib: 30 },
            { type: "curve", rgb: "0:0/64:48/192:208/255:255", b: "0:15/255:245" },
        ];
        const edgeImages = [
            makeSolid(1, 1, 100, 120, 140, 255),
            makeSolid(200, 4, 80, 110, 150, 255),
            makeSolid(4, 200, 80, 110, 150, 255),
            makeSolid(32, 24, 120, 120, 120, 0),
        ];

        for (const img of edgeImages) {
            for (const effect of allEffects) {
                const out = apply(img, [effect]);
                assert.ok(out.width >= 1, `${effect.type} on ${img.width}x${img.height} produced width ${out.width}`);
                assert.ok(out.height >= 1, `${effect.type} on ${img.width}x${img.height} produced height ${out.height}`);
                assert.equal(out.data.length, out.width * out.height * 4);
                if (img.data[3] === 0 && img.width === 32) {
                    for (let i = 3; i < out.data.length; i += 4) {
                        assert.equal(out.data[i], 0, `${effect.type} altered transparent alpha channel`);
                    }
                }
            }
        }
    });

    it("does not mutate the caller input image data", () => {
        const effectCases = [
            { type: "crop", x: 10, y: 10, width: 80, height: 80 },
            { type: "scale", value: 50 },
            { type: "rotate", angle: 90 },
            { type: "balance", strength: 100 },
            { type: "blur", radius: 4 },
            { type: "detail", tex: 40, clar: 40 },
            { type: "grain", amount: 30, size: 25, roughness: 50, color: 20 },
            { type: "adjust", exp: 130, con: 120, sat: 140, temp: 25, tint: -15, vib: 30 },
            { type: "curve", rgb: "0:0/64:48/192:208/255:255", b: "0:15/255:245" },
        ];

        for (const effect of effectCases) {
            const src = makeImage(40, 32, (x, y) => [
                40 + x * 4,
                50 + y * 5,
                80 + ((x * 7 + y * 3) % 120),
                255,
            ]);
            const snapshot = cloneImage(src);
            apply(src, [effect]);
            assert.deepEqual(
                Array.from(src.data),
                Array.from(snapshot.data),
                `effect "${effect.type}" mutated input image data`
            );
        }
    });

    it("applies effects in the exact order given", () => {
        const src = makeImage(100, 60, (x, y) => {
            if (x < 50 && y < 30) return [240, 30, 30, 255];
            return [20, 40, 200, 255];
        });

        const cropThenRotate = apply(src, [
            { type: "crop", x: 0, y: 0, width: 50, height: 50 },
            { type: "rotate", angle: 90 },
        ]);
        const rotateThenCrop = apply(src, [
            { type: "rotate", angle: 90 },
            { type: "crop", x: 0, y: 0, width: 50, height: 50 },
        ]);

        // crop(50%x50%) => 50x30, rotate(90) => 30x50
        assert.equal(cropThenRotate.width, 30);
        assert.equal(cropThenRotate.height, 50);

        // rotate(90) => 60x100, crop(50%x50%) => 30x50, different pixel content
        assert.equal(rotateThenCrop.width, 30);
        assert.equal(rotateThenCrop.height, 50);

        // Top-left of cropThenRotate is red; top-left of rotateThenCrop is blue
        const p1 = pixelAt(cropThenRotate, 5, 5);
        const p2 = pixelAt(rotateThenCrop, 5, 5);
        assert.ok(p1[0] > p1[2], `expected red-dominant pixel, got ${p1}`);
        assert.ok(p2[2] > p2[0], `expected blue-dominant pixel, got ${p2}`);
    });
});

describe("crop effect", () => {
    it("crops by percentage x, y, width, height", () => {
        const src = makeImage(100, 100, (x, y) => [x * 2, y * 2, 100, 255]);
        const out = apply(src, [{ type: "crop", x: 10, y: 20, width: 50, height: 40 }]);
        assert.equal(out.width, 50);
        assert.equal(out.height, 40);
        assert.deepEqual(pixelAt(out, 0, 0), pixelAt(src, 10, 20));
    });

    it("overrides height using ratio string slash, colon, and numeric formats", () => {
        const src = makeSolid(160, 160, 100, 120, 140);
        const cases = [
            { ratio: "16/9", expected: 16 / 9 },
            { ratio: "16:9", expected: 16 / 9 },
            { ratio: 1.6, expected: 1.6 },
        ];
        for (const { ratio, expected } of cases) {
            const out = apply(src, [{ type: "crop", x: 0, y: 0, width: 100, ratio }]);
            assert.equal(out.width, 160);
            const expectedHeight = Math.round(out.width / expected);
            assert.ok(
                Math.abs(out.height - expectedHeight) <= 1,
                `ratio=${ratio}: expected height ~${expectedHeight}, got ${out.height}`
            );
        }
    });

    it("preserves dimensions and pixels with default parameters", () => {
        const src = makeImage(40, 30, (x, y) => [x * 4, y * 6, 90, 255]);
        const out = apply(src, [{ type: "crop" }]);
        assert.equal(out.width, src.width);
        assert.equal(out.height, src.height);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("clamps out-of-bounds crop parameters to valid positive dimensions", () => {
        const src = makeSolid(100, 100, 120, 130, 140);
        const out = apply(src, [{ type: "crop", x: 95, y: 95, width: 50, height: 50 }]);
        assert.ok(out.width >= 1 && out.height >= 1);
        assert.ok(out.width <= src.width && out.height <= src.height);
        assert.equal(out.data.length, out.width * out.height * 4);
    });

    it("clamps crop x=100, y=100, and x=99/y=99 on small images without reading out of bounds", () => {
        const src = makeSolid(10, 10, 200, 150, 100, 255);
        for (const params of [
            { type: "crop", x: 100, y: 0, width: 50, height: 50 },
            { type: "crop", x: 0, y: 100, width: 50, height: 50 },
            { type: "crop", x: 100, y: 100, width: 50, height: 50 },
            { type: "crop", x: 99, y: 99, width: 50, height: 50 },
        ]) {
            const out = apply(src, [params]);
            assert.ok(out.width >= 1 && out.height >= 1, `${JSON.stringify(params)} produced ${out.width}x${out.height}`);
            assert.equal(out.data.length, out.width * out.height * 4);
            assert.deepEqual(pixelAt(out, 0, 0), [200, 150, 100, 255]);
        }
    });

    it("falls back safely on invalid crop parameters and ratio strings", () => {
        const src = makeSolid(20, 16, 80, 140, 200, 255);
        const out = apply(src, [{ type: "crop", x: "abc", y: NaN, width: "", height: Infinity, ratio: "bad" }]);
        assert.equal(out.width, src.width);
        assert.equal(out.height, src.height);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });
});

describe("scale effect", () => {
    it("resizes dimensions by percentage", () => {
        const src = makeSolid(100, 80, 120, 150, 180);

        const half = apply(src, [{ type: "scale", value: 50 }]);
        assert.equal(half.width, 50);
        assert.equal(half.height, 40);

        const same = apply(src, [{ type: "scale", value: 100 }]);
        assert.equal(same.width, 100);
        assert.equal(same.height, 80);

        const dbl = apply(src, [{ type: "scale", value: 200 }]);
        assert.equal(dbl.width, 200);
        assert.equal(dbl.height, 160);
    });

    it("preserves solid color after scaling", () => {
        const src = makeSolid(60, 40, 45, 135, 210);
        const out = apply(src, [{ type: "scale", value: 50 }]);
        assert.deepEqual(pixelAt(out, 15, 10), [45, 135, 210, 255]);
    });

    it("keeps at least 1x1 dimensions for very small scale values", () => {
        const src = makeSolid(10, 10, 50, 100, 150);
        const out = apply(src, [{ type: "scale", value: 1 }]);
        assert.ok(out.width >= 1 && out.height >= 1);
        assert.equal(out.data.length, out.width * out.height * 4);
    });

    it("returns image unchanged for zero, negative, NaN, or non-numeric scale values", () => {
        const src = makeSolid(10, 10, 50, 100, 150, 255);
        for (const value of [0, -50, NaN, Infinity, "abc", ""]) {
            const out = apply(src, [{ type: "scale", value }]);
            assert.equal(out.width, 10, `scale value=${String(value)}`);
            assert.equal(out.height, 10, `scale value=${String(value)}`);
            assert.deepEqual(Array.from(out.data), Array.from(src.data));
        }
    });

    it("interpolates smoothly when upscaling instead of duplicating pixel blocks", () => {
        const src = makeImage(20, 4, (x) => {
            const v = x * 12;
            return [v, v, v, 255];
        });
        const out = apply(src, [{ type: "scale", value: 200 }]);
        assert.equal(out.width, 40);
        assert.equal(out.height, 8);
        // Adjacent output pixels across a ramp must advance smoothly rather than repeating identical pairs
        let equalPairs = 0;
        for (let x = 2; x < out.width - 2; x += 2) {
            if (pixelAt(out, x, 2)[0] === pixelAt(out, x + 1, 2)[0]) {
                equalPairs++;
            }
        }
        assert.equal(equalPairs, 0, `expected smooth ramp without duplicated pixel pairs, got ${equalPairs}`);
    });

    it("anti-aliases high-frequency checkerboard when downscaling", () => {
        const src = makeCheckerboard(40, 40, 1, [0, 0, 0], [255, 255, 255]);
        const out = apply(src, [{ type: "scale", value: 50 }]);
        assert.equal(out.width, 20);
        assert.equal(out.height, 20);
        const mid = pixelAt(out, 10, 10)[0];
        assert.ok(mid > 60 && mid < 195, `expected anti-aliased mid-tone when downscaling checkerboard, got ${mid}`);
    });

    it("premultiplies alpha during scaling to avoid dark fringe from transparent pixels", () => {
        const src = makeImage(20, 10, (x) => (x < 10 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
        const out = apply(src, [{ type: "scale", value: 200 }]);
        for (let x = 0; x < out.width; x++) {
            const [r, g, b, a] = pixelAt(out, x, 5);
            if (a > 0) {
                assert.ok(r >= 240 && g >= 240 && b >= 240, `unexpected dark fringe at x=${x}: [${r},${g},${b},${a}]`);
            }
        }
    });
});

describe("rotate effect", () => {
    const asymmetric = () =>
        makeImage(80, 40, (x, y) => {
            if (x < 16 && y < 12) return [240, 20, 20, 255]; // distinct red block top-left
            return [30, 30, 40, 255];
        });

    it("preserves dimensions and pixels at angle 0", () => {
        const src = asymmetric();
        const out = apply(src, [{ type: "rotate", angle: 0 }]);
        assert.equal(out.width, src.width);
        assert.equal(out.height, src.height);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("falls back to angle 0 for NaN or non-numeric rotate angles", () => {
        const src = asymmetric();
        for (const angle of [NaN, Infinity, "abc", ""]) {
            const out = apply(src, [{ type: "rotate", angle }]);
            assert.equal(out.width, src.width, `rotate angle=${String(angle)}`);
            assert.equal(out.height, src.height, `rotate angle=${String(angle)}`);
            assert.deepEqual(Array.from(out.data), Array.from(src.data));
        }
    });

    it("rotates 90 degrees clockwise moving top-left block to top-right", () => {
        const out = apply(asymmetric(), [{ type: "rotate", angle: 90 }]);
        assert.equal(out.width, 40);
        assert.equal(out.height, 80);
        const topRight = pixelAt(out, out.width - 6, 6);
        assert.ok(topRight[0] > 200 && topRight[1] < 60, `expected red at top-right, got ${topRight}`);
    });

    it("rotates 180 degrees moving top-left block to bottom-right", () => {
        const out = apply(asymmetric(), [{ type: "rotate", angle: 180 }]);
        assert.equal(out.width, 80);
        assert.equal(out.height, 40);
        const bottomRight = pixelAt(out, out.width - 6, out.height - 6);
        assert.ok(bottomRight[0] > 200 && bottomRight[1] < 60, `expected red at bottom-right, got ${bottomRight}`);
    });

    it("produces identical result for 270 and -90 degrees moving top-left block to bottom-left", () => {
        const r270 = apply(asymmetric(), [{ type: "rotate", angle: 270 }]);
        const rNeg90 = apply(asymmetric(), [{ type: "rotate", angle: -90 }]);
        assert.equal(r270.width, 40);
        assert.equal(r270.height, 80);
        assert.equal(rNeg90.width, r270.width);
        assert.equal(rNeg90.height, r270.height);
        assert.deepEqual(Array.from(r270.data), Array.from(rNeg90.data));
        const bottomLeft = pixelAt(r270, 6, r270.height - 6);
        assert.ok(bottomLeft[0] > 200 && bottomLeft[1] < 60, `expected red at bottom-left, got ${bottomLeft}`);
    });

    it("expands bounding box for diagonal rotation (45 degrees)", () => {
        const sq = makeSolid(60, 60, 120, 120, 120);
        const out = apply(sq, [{ type: "rotate", angle: 45 }]);
        assert.ok(out.width > 60 && out.height > 60, `expected expanded size, got ${out.width}x${out.height}`);
    });

    it("respects angle periodicity (360, -180, 450, and 4x90)", () => {
        const src = asymmetric();

        const r360 = apply(src, [{ type: "rotate", angle: 360 }]);
        assert.equal(r360.width, src.width);
        assert.equal(r360.height, src.height);
        assert.deepEqual(Array.from(r360.data), Array.from(src.data));

        const r180 = apply(src, [{ type: "rotate", angle: 180 }]);
        const rNeg180 = apply(src, [{ type: "rotate", angle: -180 }]);
        assert.deepEqual(Array.from(rNeg180.data), Array.from(r180.data));

        const r90 = apply(src, [{ type: "rotate", angle: 90 }]);
        const r450 = apply(src, [{ type: "rotate", angle: 450 }]);
        assert.equal(r450.width, r90.width);
        assert.equal(r450.height, r90.height);
        assert.deepEqual(Array.from(r450.data), Array.from(r90.data));

        const r4x90 = apply(src, [
            { type: "rotate", angle: 90 },
            { type: "rotate", angle: 90 },
            { type: "rotate", angle: 90 },
            { type: "rotate", angle: 90 },
        ]);
        assert.equal(r4x90.width, src.width);
        assert.equal(r4x90.height, src.height);
        assert.deepEqual(Array.from(r4x90.data), Array.from(src.data));
    });
});

describe("balance effect", () => {
    const lowContrastTinted = () =>
        makeImage(80, 80, (x, y) => {
            const t = (x + y) / 158;
            // Narrow dark-mid luminance with strong blue cast
            return [40 + t * 35, 50 + t * 35, 95 + t * 40, 255];
        });

    it("expands contrast range and reduces color cast spread", () => {
        const src = lowContrastTinted();
        const out = apply(src, [{ type: "balance", strength: 100 }]);

        const srcMean = meanRGB(src);
        const outMean = meanRGB(out);
        const srcSpread = Math.max(srcMean.r, srcMean.g, srcMean.b) - Math.min(srcMean.r, srcMean.g, srcMean.b);
        const outSpread = Math.max(outMean.r, outMean.g, outMean.b) - Math.min(outMean.r, outMean.g, outMean.b);

        assert.ok(
            lumaStdDev(out) > lumaStdDev(src),
            `expected higher contrast after balance: ${lumaStdDev(out)} vs ${lumaStdDev(src)}`
        );
        assert.ok(
            outSpread < srcSpread,
            `expected reduced color cast spread: ${outSpread} vs ${srcSpread}`
        );
    });

    it("blends according to strength (0 = unchanged, 50 = between 0 and 100)", () => {
        const src = lowContrastTinted();
        const s0 = apply(src, [{ type: "balance", strength: 0 }]);
        const s50 = apply(src, [{ type: "balance", strength: 50 }]);
        const s100 = apply(src, [{ type: "balance", strength: 100 }]);

        assert.deepEqual(Array.from(s0.data), Array.from(src.data));

        const std0 = lumaStdDev(s0);
        const std50 = lumaStdDev(s50);
        const std100 = lumaStdDev(s100);
        assert.ok(std50 > std0 && std50 < std100, `expected std0 < std50 < std100, got ${std0}, ${std50}, ${std100}`);
    });

    it("falls back to default strength for non-numeric balance values", () => {
        const src = lowContrastTinted();
        const defOut = apply(src, [{ type: "balance" }]);
        const badOut = apply(src, [{ type: "balance", strength: "abc" }]);
        assert.deepEqual(Array.from(badOut.data), Array.from(defOut.data));
    });

    it("keeps near-neutral areas balanced when a red background dominates the frame", () => {
        const src = makeImage(100, 100, (x, y) => {
            if (y >= 70) return [225, 210, 214, 255];
            return [110, 45, 55, 255];
        });
        const out = apply(src, [{ type: "balance", strength: 100 }]);
        const p = pixelAt(out, 50, 85);
        assert.ok(
            Math.abs(p[1] - p[0]) < 12 && Math.abs(p[2] - p[0]) < 12,
            `expected neutral pixel without green/cyan cast, got ${p}`
        );
    });
});

describe("blur effect", () => {
    it("reduces edge energy and blurs more at larger radius", () => {
        const src = makeCheckerboard(80, 80, 4);
        const r2 = apply(src, [{ type: "blur", radius: 2 }]);
        const r10 = apply(src, [{ type: "blur", radius: 10 }]);

        const eSrc = edgeEnergy(src);
        const eR2 = edgeEnergy(r2);
        const eR10 = edgeEnergy(r10);

        assert.ok(eR2 < eSrc, `expected radius=2 to soften edges: ${eR2} vs ${eSrc}`);
        assert.ok(eR10 < eR2, `expected radius=10 softer than radius=2: ${eR10} vs ${eR2}`);
    });

    it("leaves a solid color image unchanged", () => {
        const src = makeSolid(50, 50, 80, 140, 200);
        const out = apply(src, [{ type: "blur", radius: 6 }]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("is a no-op when radius is 0", () => {
        const src = makeCheckerboard(40, 40, 4);
        const out = apply(src, [{ type: "blur", radius: 0 }]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("falls back to default radius for NaN or non-numeric blur values", () => {
        const src = makeSolid(16, 16, 100, 150, 200, 255);
        const out = apply(src, [{ type: "blur", radius: "abc" }]);
        assert.equal(out.width, src.width);
        assert.equal(out.height, src.height);
        assert.deepEqual(pixelAt(out, 8, 8), [100, 150, 200, 255]);
    });
});

describe("detail effect", () => {
    it("is a no-op when tex=0 and clar=0", () => {
        const src = makeCheckerboard(60, 60, 6, [90, 90, 90], [160, 160, 160]);
        const out = apply(src, [{ type: "detail", tex: 0, clar: 0 }]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("adjusts fine local detail energy with positive and negative tex", () => {
        const src = makeCheckerboard(80, 80, 3, [100, 100, 100], [155, 155, 155]);
        const pos = apply(src, [{ type: "detail", tex: 60, clar: 0 }]);
        const neg = apply(src, [{ type: "detail", tex: -60, clar: 0 }]);

        assert.ok(edgeEnergy(pos) > edgeEnergy(src), "positive tex should increase edge energy");
        assert.ok(edgeEnergy(neg) < edgeEnergy(src), "negative tex should decrease edge energy");
    });

    it("adjusts midtone local contrast with positive and negative clar", () => {
        const src = makeCheckerboard(120, 120, 12, [95, 95, 95], [160, 160, 160]);
        const pos = apply(src, [{ type: "detail", tex: 0, clar: 60 }]);
        const neg = apply(src, [{ type: "detail", tex: 0, clar: -60 }]);

        assert.ok(lumaStdDev(pos) > lumaStdDev(src), "positive clar should increase local contrast");
        assert.ok(lumaStdDev(neg) < lumaStdDev(src), "negative clar should decrease local contrast");
    });

    it("treats non-numeric detail parameters as 0", () => {
        const src = makeCheckerboard(40, 40, 5, [90, 90, 90], [160, 160, 160]);
        const out = apply(src, [{ type: "detail", tex: "abc", clar: NaN }]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });
});

describe("grain effect", () => {
    it("is a no-op when amount is 0", () => {
        const src = makeSolid(64, 64, 128, 128, 128);
        const out = apply(src, [{ type: "grain", amount: 0 }]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("increases luminance variation with higher amount", () => {
        const src = makeSolid(80, 80, 128, 128, 128);
        const low = apply(src, [{ type: "grain", amount: 20 }]);
        const high = apply(src, [{ type: "grain", amount: 80 }]);
        const stdLow = lumaStdDev(low);
        const stdHigh = lumaStdDev(high);
        assert.ok(stdLow > 0, `expected grain amount=20 to add variation, got ${stdLow}`);
        assert.ok(stdHigh > stdLow, `expected amount=80 (${stdHigh}) > amount=20 (${stdLow})`);
    });

    it("applies grain strongly to midtones while keeping pure black and white clean", () => {
        const black = apply(makeSolid(60, 60, 0, 0, 0), [{ type: "grain", amount: 60 }]);
        const mid = apply(makeSolid(60, 60, 128, 128, 128), [{ type: "grain", amount: 60 }]);
        const white = apply(makeSolid(60, 60, 255, 255, 255), [{ type: "grain", amount: 60 }]);
        assert.equal(lumaStdDev(black), 0);
        assert.equal(lumaStdDev(white), 0);
        assert.ok(lumaStdDev(mid) > 5, `expected midtone grain stdDev > 5, got ${lumaStdDev(mid)}`);
    });

    it("keeps gray pixels monochrome at color=0 and adds chroma at color=80", () => {
        const src = makeSolid(64, 64, 128, 128, 128);
        const mono = apply(src, [{ type: "grain", amount: 40, color: 0 }]);
        const chroma = apply(src, [{ type: "grain", amount: 40, color: 80 }]);
        for (let i = 0; i < mono.data.length; i += 4) {
            assert.equal(mono.data[i], mono.data[i + 1]);
            assert.equal(mono.data[i + 1], mono.data[i + 2]);
        }
        assert.ok(meanChroma(chroma) > 0, `expected color=80 to introduce chroma, got ${meanChroma(chroma)}`);
    });

    it("produces coarser clumps for larger size and finer edge energy for higher roughness", () => {
        const src = makeSolid(120, 120, 128, 128, 128);
        const small = apply(src, [{ type: "grain", amount: 50, size: 0, roughness: 0 }]);
        const large = apply(src, [{ type: "grain", amount: 50, size: 80, roughness: 0 }]);
        assert.ok(
            edgeEnergy(large) < edgeEnergy(small),
            `expected larger grain (${edgeEnergy(large)}) softer than small (${edgeEnergy(small)})`
        );

        const smooth = apply(src, [{ type: "grain", amount: 50, size: 60, roughness: 0 }]);
        const rough = apply(src, [{ type: "grain", amount: 50, size: 60, roughness: 100 }]);
        assert.ok(
            edgeEnergy(rough) > edgeEnergy(smooth),
            `expected rough grain (${edgeEnergy(rough)}) > smooth (${edgeEnergy(smooth)})`
        );
    });

    it("falls back to defaults for non-numeric parameters and preserves alpha", () => {
        const src = makeImage(32, 32, (x) => [128, 128, 128, x < 16 ? 128 : 255]);
        const defOut = apply(src, [{ type: "grain" }]);
        const badOut = apply(src, [{ type: "grain", amount: "abc", size: NaN, roughness: Infinity, color: "" }]);
        assert.deepEqual(Array.from(badOut.data), Array.from(defOut.data));
        assert.equal(pixelAt(badOut, 4, 4)[3], 128);
        assert.equal(pixelAt(badOut, 24, 4)[3], 255);
    });
});

describe("adjust effect", () => {
    it("leaves image unchanged with neutral defaults", () => {
        const src = makeImage(40, 40, (x, y) => [30 + x * 4, 40 + y * 4, 120, 255]);
        const out = apply(src, [
            { type: "adjust", exp: 100, con: 100, sat: 100, temp: 0, tint: 0, hl: 0, sh: 0, wh: 0, bl: 0, vib: 0 },
        ]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });

    it("brightens and darkens exposure", () => {
        const src = makeSolid(20, 20, 120, 120, 120);
        const brighter = apply(src, [{ type: "adjust", exp: 150 }]);
        const darker = apply(src, [{ type: "adjust", exp: 50 }]);

        assert.ok(meanLuma(brighter) > meanLuma(src));
        assert.ok(meanLuma(darker) < meanLuma(src));
    });

    it("increases and decreases contrast", () => {
        const src = makeCheckerboard(40, 40, 10, [80, 80, 80], [180, 180, 180]);
        const high = apply(src, [{ type: "adjust", con: 150 }]);
        const low = apply(src, [{ type: "adjust", con: 50 }]);

        assert.ok(lumaStdDev(high) > lumaStdDev(src));
        assert.ok(lumaStdDev(low) < lumaStdDev(src));
    });

    it("desaturates to grayscale at sat=0 and increases chroma at sat=150", () => {
        const src = makeSolid(20, 20, 180, 110, 90);
        const gray = apply(src, [{ type: "adjust", sat: 0 }]);
        const vivid = apply(src, [{ type: "adjust", sat: 150 }]);

        for (let i = 0; i < gray.data.length; i += 4) {
            assert.equal(gray.data[i], gray.data[i + 1]);
            assert.equal(gray.data[i + 1], gray.data[i + 2]);
        }
        assert.ok(meanChroma(vivid) > meanChroma(src));
    });

    it("shifts warm/cool balance with temperature", () => {
        const src = makeSolid(20, 20, 128, 128, 128);
        const warm = meanRGB(apply(src, [{ type: "adjust", temp: 50 }]));
        const cool = meanRGB(apply(src, [{ type: "adjust", temp: -50 }]));

        assert.ok(warm.r - warm.b > 0, `expected warm R > B, got ${JSON.stringify(warm)}`);
        assert.ok(cool.r - cool.b < 0, `expected cool R < B, got ${JSON.stringify(cool)}`);
    });

    it("shifts green relative to red/blue in opposite directions with tint", () => {
        const src = makeSolid(20, 20, 128, 128, 128);
        const pos = meanRGB(apply(src, [{ type: "adjust", tint: 50 }]));
        const neg = meanRGB(apply(src, [{ type: "adjust", tint: -50 }]));

        const posDelta = pos.g - (pos.r + pos.b) / 2;
        const negDelta = neg.g - (neg.r + neg.b) / 2;
        assert.ok(posDelta * negDelta < 0, `expected opposite tint shifts: ${posDelta} vs ${negDelta}`);
    });

    it("targets highlights and shadows separately", () => {
        const bright = makeSolid(10, 10, 210, 210, 210);
        const dark = makeSolid(10, 10, 45, 45, 45);

        const hlBrightDelta = Math.abs(meanLuma(apply(bright, [{ type: "adjust", hl: 60 }])) - 210);
        const hlDarkDelta = Math.abs(meanLuma(apply(dark, [{ type: "adjust", hl: 60 }])) - 45);
        assert.ok(hlBrightDelta > hlDarkDelta, `hl should affect bright more than dark: ${hlBrightDelta} vs ${hlDarkDelta}`);

        const shDarkDelta = Math.abs(meanLuma(apply(dark, [{ type: "adjust", sh: 60 }])) - 45);
        const shBrightDelta = Math.abs(meanLuma(apply(bright, [{ type: "adjust", sh: 60 }])) - 210);
        assert.ok(shDarkDelta > shBrightDelta, `sh should affect dark more than bright: ${shDarkDelta} vs ${shBrightDelta}`);
    });

    it("targets whites and blacks more than mid-gray", () => {
        const nearWhite = makeSolid(10, 10, 235, 235, 235);
        const midGray = makeSolid(10, 10, 128, 128, 128);
        const nearBlack = makeSolid(10, 10, 25, 25, 25);

        const whWhiteGain = meanLuma(apply(nearWhite, [{ type: "adjust", wh: 60 }])) - 235;
        const whMidGain = meanLuma(apply(midGray, [{ type: "adjust", wh: 60 }])) - 128;
        assert.ok(whWhiteGain > whMidGain, `wh should brighten near-white more than mid-gray: ${whWhiteGain} vs ${whMidGain}`);

        const blBlackDrop = 25 - meanLuma(apply(nearBlack, [{ type: "adjust", bl: -60 }]));
        const blMidDrop = 128 - meanLuma(apply(midGray, [{ type: "adjust", bl: -60 }]));
        assert.ok(blBlackDrop > blMidDrop, `bl should darken near-black more than mid-gray: ${blBlackDrop} vs ${blMidDrop}`);
    });

    it("boosts muted colors more than highly saturated colors and keeps gray neutral with vibrance", () => {
        const gray = apply(makeSolid(10, 10, 128, 128, 128), [{ type: "adjust", vib: 60 }]);
        const [gr, gg, gb] = pixelAt(gray, 0, 0);
        assert.equal(gr, gg);
        assert.equal(gg, gb);

        const muted = makeSolid(10, 10, 145, 120, 115);
        const saturated = makeSolid(10, 10, 230, 40, 40);

        const mutedChroma = meanChroma(muted);
        const satChroma = meanChroma(saturated);
        const mutedGain = meanChroma(apply(muted, [{ type: "adjust", vib: 60 }])) - mutedChroma;
        const satGain = meanChroma(apply(saturated, [{ type: "adjust", vib: 60 }])) - satChroma;
        const mutedRel = mutedGain / mutedChroma;
        const satRel = satGain / satChroma;
        assert.ok(mutedGain > 0, `expected muted chroma gain > 0, got ${mutedGain}`);
        assert.ok(
            mutedRel > satRel,
            `expected muted relative gain (${mutedRel.toFixed(3)}) > saturated relative gain (${satRel.toFixed(3)})`
        );
    });

    it("handles boundary tone/color parameters cleanly", () => {
        const src = makeSolid(16, 16, 120, 150, 180);
        const black = apply(src, [{ type: "adjust", exp: 0 }]);
        assert.equal(meanLuma(black), 0);

        const checker = makeCheckerboard(32, 32, 4, [60, 60, 60], [200, 200, 200]);
        const flat = apply(checker, [{ type: "adjust", con: 0 }]);
        assert.ok(lumaStdDev(flat) < 1, `expected near-zero contrast at con=0, got ${lumaStdDev(flat)}`);

        const gray = apply(makeSolid(10, 10, 128, 128, 128), [{ type: "adjust", vib: -60 }]);
        const [gr, gg, gb] = pixelAt(gray, 0, 0);
        assert.equal(gr, gg);
        assert.equal(gg, gb);

        const mutedColor = makeSolid(10, 10, 180, 110, 90);
        assert.ok(meanChroma(apply(mutedColor, [{ type: "adjust", vib: -60 }])) < meanChroma(mutedColor));

        const maxOut = apply(src, [
            { type: "adjust", exp: 200, con: 200, sat: 200, temp: 100, tint: 100, hl: 100, sh: 100, wh: 100, bl: 100, vib: 100 },
        ]);
        const minOut = apply(src, [
            { type: "adjust", exp: 0, con: 0, sat: 0, temp: -100, tint: -100, hl: -100, sh: -100, wh: -100, bl: -100, vib: -100 },
        ]);
        assert.equal(maxOut.data.length, src.data.length);
        assert.equal(minOut.data.length, src.data.length);
    });

    it("preserves alpha channel values", () => {
        const src = makeImage(16, 16, (x) => [100, 140, 180, x < 8 ? 128 : 255]);
        const out = apply(src, [{ type: "adjust", exp: 120, con: 115, sat: 130, temp: 20 }]);
        assert.equal(pixelAt(out, 2, 2)[3], 128);
        assert.equal(pixelAt(out, 12, 2)[3], 255);
    });

    it("falls back to neutral defaults for NaN or non-numeric adjust values", () => {
        const src = makeSolid(10, 10, 120, 140, 160, 255);
        const out = apply(src, [
            {
                type: "adjust",
                exp: "abc",
                con: NaN,
                sat: Infinity,
                temp: "",
                tint: "bad",
                hl: NaN,
                sh: null,
                wh: undefined,
                bl: "x",
                vib: NaN,
            },
        ]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
    });
});

describe("curve effect", () => {
    it("is a no-op with default or identity curves", () => {
        const src = makeImage(40, 30, (x, y) => [x * 6, y * 8, (x + y) * 3, 255]);
        assert.deepEqual(Array.from(apply(src, [{ type: "curve" }]).data), Array.from(src.data));
        assert.deepEqual(
            Array.from(apply(src, [{ type: "curve", rgb: "0:0/255:255", r: "0:0/255:255", g: "0:0/255:255", b: "0:0/255:255" }]).data),
            Array.from(src.data)
        );
    });

    it("inverts all color channels with rgb invert curve", () => {
        const src = makeImage(32, 16, (x, y) => [x * 8, y * 16, 90, 255]);
        const out = apply(src, [{ type: "curve", rgb: "0:255/255:0" }]);
        for (let i = 0; i < src.data.length; i += 4) {
            assert.equal(out.data[i], 255 - src.data[i]);
            assert.equal(out.data[i + 1], 255 - src.data[i + 1]);
            assert.equal(out.data[i + 2], 255 - src.data[i + 2]);
            assert.equal(out.data[i + 3], 255);
        }
    });

    it("applies S-curve contrast while preserving endpoints", () => {
        const ramp = makeImage(256, 1, (x) => [x, x, x, 255]);
        const out = apply(ramp, [{ type: "curve", rgb: "0:0/64:48/192:208/255:255" }]);
        assert.equal(pixelAt(out, 0, 0)[0], 0);
        assert.equal(pixelAt(out, 255, 0)[0], 255);
        assert.ok(pixelAt(out, 64, 0)[0] < 64);
        assert.ok(pixelAt(out, 192, 0)[0] > 192);
        assert.ok(lumaStdDev(out) > lumaStdDev(ramp));
    });

    it("stays monotone without overshooting on flat plateaus", () => {
        const ramp = makeImage(256, 1, (x) => [x, x, x, 255]);
        const out = apply(ramp, [{ type: "curve", rgb: "0:30/64:30/255:255" }]);
        for (let x = 0; x < 256; x++) {
            assert.ok(pixelAt(out, x, 0)[0] >= 30, `overshoot below plateau at x=${x}: ${pixelAt(out, x, 0)[0]}`);
        }
    });

    it("applies per-channel curves independently and composes with rgb", () => {
        const src = makeSolid(10, 10, 100, 100, 100, 255);
        const redOnly = apply(src, [{ type: "curve", r: "0:0/100:180/255:255" }]);
        assert.equal(pixelAt(redOnly, 0, 0)[0], 180);
        assert.equal(pixelAt(redOnly, 0, 0)[1], 100);
        assert.equal(pixelAt(redOnly, 0, 0)[2], 100);

        const composed = apply(src, [{ type: "curve", rgb: "0:255/255:0", b: "0:0/100:160/255:255" }]);
        assert.deepEqual(pixelAt(composed, 0, 0), [155, 155, 95, 255]);
    });

    it("accepts slash, semicolon, and array control point formats identically", () => {
        const src = makeImage(64, 1, (x) => [x * 4, x * 4, x * 4, 255]);
        const slash = apply(src, [{ type: "curve", rgb: "0:0/64:40/192:220/255:255" }]);
        const semi = apply(src, [{ type: "curve", rgb: "0:0;64:40;192:220;255:255" }]);
        const arr = apply(src, [{ type: "curve", rgb: [[0, 0], [64, 40], [192, 220], [255, 255]] }]);
        assert.deepEqual(Array.from(semi.data), Array.from(slash.data));
        assert.deepEqual(Array.from(arr.data), Array.from(slash.data));
    });

    it("falls back safely to identity on malformed inputs and preserves alpha", () => {
        const src = makeImage(16, 16, (x) => [100, 140, 180, x < 8 ? 128 : 255]);
        const out = apply(src, [{ type: "curve", rgb: "bad", r: "10:20", g: [], b: null }]);
        assert.deepEqual(Array.from(out.data), Array.from(src.data));
        assert.equal(pixelAt(out, 2, 2)[3], 128);
        assert.equal(pixelAt(out, 12, 2)[3], 255);
    });
});
