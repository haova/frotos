import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyze, apply, hammingDistance } from "../src/engine/index.js";
import {
    addDeterministicNoise,
    assertAllFiniteNumbers,
    cloneImage,
    makeBalancedScene,
    makeBokehScene,
    makeImage,
    makeSmoothTiltedHorizon,
    makeSolid,
    makeTiltedLines,
} from "./helpers.js";

function flipHorizontal(img) {
    return makeImage(img.width, img.height, (x, y) => {
        const sx = img.width - 1 - x;
        const idx = (y * img.width + sx) * 4;
        return [img.data[idx], img.data[idx + 1], img.data[idx + 2], img.data[idx + 3]];
    });
}

function invert(img) {
    return makeImage(img.width, img.height, (x, y) => {
        const idx = (y * img.width + x) * 4;
        return [255 - img.data[idx], 255 - img.data[idx + 1], 255 - img.data[idx + 2], img.data[idx + 3]];
    });
}

function makeSubjectAt(width, height, cxFrac, cyFrac, boxFrac = 0.16) {
    const cx = width * cxFrac;
    const cy = height * cyFrac;
    const hw = width * boxFrac * 0.5;
    const hh = height * boxFrac * 0.5;
    return makeImage(width, height, (x, y) => {
        if (Math.abs(x - cx) <= hw && Math.abs(y - cy) <= hh) {
            const cell = (Math.floor(x / 3) + Math.floor(y / 3)) % 2;
            return cell === 0 ? [245, 245, 245, 255] : [15, 15, 15, 255];
        }
        return [128, 128, 128, 255];
    });
}

describe("analyze schema and bounds", () => {
    it("returns the documented structure and valid value ranges", () => {
        const scene = makeBalancedScene(300, 200);
        const r = analyze(scene);

        assert.equal(r.width, 300);
        assert.equal(r.height, 200);

        assert.equal(typeof r.sharpness.global, "number");
        assert.equal(typeof r.sharpness.focusPeak, "number");
        assert.equal(typeof r.sharpness.focusPoint.x, "number");
        assert.equal(typeof r.sharpness.focusPoint.y, "number");
        assert.equal(typeof r.sharpness.blurry, "boolean");
        assert.ok(r.sharpness.focusPoint.x >= 0 && r.sharpness.focusPoint.x <= 1);
        assert.ok(r.sharpness.focusPoint.y >= 0 && r.sharpness.focusPoint.y <= 1);

        assert.equal(typeof r.exposure.mean, "number");
        assert.equal(typeof r.exposure.median, "number");
        assert.equal(typeof r.exposure.contrast, "number");
        assert.equal(typeof r.exposure.range, "number");
        assert.ok(r.exposure.clippedHi >= 0 && r.exposure.clippedHi <= 1);
        assert.ok(r.exposure.clippedLo >= 0 && r.exposure.clippedLo <= 1);
        assert.ok(r.exposure.saturation >= 0 && r.exposure.saturation <= 1);
        assert.ok(
            ["good", "underexposed", "overexposed", "low-contrast"].includes(r.exposure.status),
            `unexpected exposure.status: ${r.exposure.status}`
        );

        assert.equal(typeof r.noise.sigma, "number");
        assert.ok(r.noise.sigma >= 0);
        assert.equal(typeof r.noise.noisy, "boolean");

        assert.ok(r.composition.thirdsScore >= 0 && r.composition.thirdsScore <= 1);
        assert.ok(r.composition.balance >= 0 && r.composition.balance <= 1);
        assert.equal(typeof r.composition.tiltDeg, "number");
        assert.equal(typeof r.composition.edgeClip, "boolean");
        assert.ok(r.composition.center.x >= 0 && r.composition.center.x <= 1);
        assert.ok(r.composition.center.y >= 0 && r.composition.center.y <= 1);

        assert.match(r.dhash, /^[0-9a-f]{16}$/);
        assert.equal(typeof r.score, "number");
        assert.ok(r.score >= 0 && r.score <= 100);
        assertAllFiniteNumbers(r);
    });

    it("handles 1x1, tiny, fully transparent, and large images with finite outputs", () => {
        const cases = [
            makeSolid(1, 1, 128, 128, 128, 255),
            makeSolid(4, 4, 80, 120, 160, 255),
            makeSolid(60, 40, 100, 100, 100, 0),
            makeBalancedScene(800, 600),
        ];

        for (const img of cases) {
            const r = analyze(img);
            assert.equal(r.width, img.width);
            assert.equal(r.height, img.height);
            assert.match(r.dhash, /^[0-9a-f]{16}$/);
            assert.ok(r.score >= 0 && r.score <= 100);
            assertAllFiniteNumbers(r);
        }
    });

    it("does not mutate input data and is deterministic", () => {
        const scene = makeBalancedScene(240, 160);
        const snap = cloneImage(scene);
        const r1 = analyze(scene);
        const r2 = analyze(scene);
        assert.deepEqual(Array.from(scene.data), Array.from(snap.data));
        assert.deepEqual(r1, r2);
    });
});

describe("analyze sharpness", () => {
    it("rates sharp scene higher than blurred scene and flags heavy blur", () => {
        const sharp = makeBalancedScene(300, 200);
        const blurred = apply(sharp, [{ type: "blur", radius: 8 }]);
        const veryBlurred = apply(sharp, [{ type: "blur", radius: 12 }]);

        const rSharp = analyze(sharp);
        const rBlur = analyze(blurred);
        const rVeryBlur = analyze(veryBlurred);

        assert.ok(
            rSharp.sharpness.global > rBlur.sharpness.global,
            `expected sharp global (${rSharp.sharpness.global}) > blurred (${rBlur.sharpness.global})`
        );
        assert.ok(
            rSharp.sharpness.focusPeak > rBlur.sharpness.focusPeak,
            `expected sharp focusPeak (${rSharp.sharpness.focusPeak}) > blurred (${rBlur.sharpness.focusPeak})`
        );
        assert.equal(rSharp.sharpness.blurry, false);
        assert.equal(rVeryBlur.sharpness.blurry, true);
    });

    it("detects bokeh scene focus peak and tracks sharp subject location", () => {
        const bokeh = makeBokehScene(300, 200);
        const r = analyze(bokeh);

        assert.ok(
            r.sharpness.focusPeak > r.sharpness.global,
            `expected focusPeak (${r.sharpness.focusPeak}) > global (${r.sharpness.global})`
        );
        assert.equal(r.sharpness.blurry, false);
        assert.ok(
            r.sharpness.focusPoint.x > 0.5 && r.sharpness.focusPoint.y < 0.5,
            `expected focusPoint in upper-right quadrant, got (${r.sharpness.focusPoint.x}, ${r.sharpness.focusPoint.y})`
        );
    });

    it("tracks sharp patch placed in bottom-left quadrant", () => {
        const img = makeImage(300, 200, (x, y) => {
            const cx = 300 * 0.2;
            const cy = 200 * 0.8;
            if (Math.abs(x - cx) <= 28 && Math.abs(y - cy) <= 24) {
                return (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0 ? [245, 245, 245, 255] : [15, 15, 15, 255];
            }
            return [95 + (x / 300) * 35, 105 + (y / 200) * 30, 120, 255];
        });
        const r = analyze(img);
        assert.ok(
            r.sharpness.focusPoint.x < 0.5 && r.sharpness.focusPoint.y > 0.5,
            `expected focusPoint in bottom-left quadrant, got (${r.sharpness.focusPoint.x}, ${r.sharpness.focusPoint.y})`
        );
    });
});

describe("analyze exposure", () => {
    it("classifies underexposed, overexposed, low-contrast, and good scenes", () => {
        const dark = makeImage(160, 120, (x, y) => {
            const v = 10 + (x / 160) * 20;
            return [v, v, v, 255];
        });
        const rDark = analyze(dark);
        assert.equal(rDark.exposure.status, "underexposed");
        assert.ok(rDark.exposure.mean < 50);

        const bright = makeImage(160, 120, (x, y) => {
            const v = 230 + (x / 160) * 20;
            return [v, v, v, 255];
        });
        const rBright = analyze(bright);
        assert.equal(rBright.exposure.status, "overexposed");
        assert.ok(rBright.exposure.mean > 210);

        const flat = makeSolid(160, 120, 128, 128, 128);
        const rFlat = analyze(flat);
        assert.equal(rFlat.exposure.status, "low-contrast");
        assert.ok(rFlat.exposure.contrast < 5);
        assert.ok(rFlat.exposure.range < 5);

        const balanced = makeBalancedScene(300, 200);
        const rBalanced = analyze(balanced);
        assert.equal(rBalanced.exposure.status, "good");
    });

    it("detects highlight and shadow clipping", () => {
        const black = makeSolid(120, 120, 0, 0, 0);
        const white = makeSolid(120, 120, 255, 255, 255);
        assert.ok(analyze(black).exposure.clippedLo > 0.9);
        assert.ok(analyze(white).exposure.clippedHi > 0.9);
    });

    it("distinguishes grayscale from saturated colorful images", () => {
        const gray = makeImage(120, 120, (x) => {
            const v = Math.round((x / 120) * 255);
            return [v, v, v, 255];
        });
        const colorful = makeImage(120, 120, (x, y) => {
            if (x < 60) return [230, 30, 40, 255];
            return y < 60 ? [30, 210, 60, 255] : [30, 70, 235, 255];
        });
        assert.ok(analyze(gray).exposure.saturation < 0.02);
        assert.ok(analyze(colorful).exposure.saturation > 0.4);
    });

    it("separates median and mean on bimodal images and compares luminance range", () => {
        const bimodal = makeImage(200, 100, (x) => {
            const v = x < 160 ? 30 : 230;
            return [v, v, v, 255];
        });
        const rBi = analyze(bimodal);
        assert.ok(rBi.exposure.median < 50, `expected bimodal median < 50, got ${rBi.exposure.median}`);
        assert.ok(rBi.exposure.mean > 60, `expected bimodal mean > 60, got ${rBi.exposure.mean}`);

        const fullRange = makeImage(200, 100, (x) => {
            const v = (x / 199) * 255;
            return [v, v, v, 255];
        });
        const compressed = makeImage(200, 100, (x) => {
            const v = 90 + (x / 199) * 60;
            return [v, v, v, 255];
        });
        assert.ok(analyze(fullRange).exposure.range > analyze(compressed).exposure.range);
    });
});

describe("analyze noise", () => {
    it("distinguishes clean gradient from heavily noisy image", () => {
        const clean = makeImage(240, 180, (x, y) => {
            const v = 80 + (x / 240) * 90 + (y / 180) * 20;
            return [v, v, v, 255];
        });
        const noisy = addDeterministicNoise(clean, 45, 42);

        const rClean = analyze(clean);
        const rNoisy = analyze(noisy);

        assert.equal(rClean.noise.noisy, false);
        assert.equal(rNoisy.noise.noisy, true);
        assert.ok(
            rNoisy.noise.sigma > rClean.noise.sigma,
            `expected noisy sigma (${rNoisy.noise.sigma}) > clean sigma (${rClean.noise.sigma})`
        );
    });

    it("increases estimated sigma monotonically with noise amplitude", () => {
        const clean = makeImage(240, 180, (x, y) => {
            const v = 90 + (x / 240) * 60 + (y / 180) * 20;
            return [v, v, v, 255];
        });
        const low = addDeterministicNoise(clean, 10, 11);
        const high = addDeterministicNoise(clean, 50, 11);

        const sClean = analyze(clean).noise.sigma;
        const sLow = analyze(low).noise.sigma;
        const sHigh = analyze(high).noise.sigma;
        assert.ok(
            sClean < sLow && sLow < sHigh,
            `expected monotonic sigma: ${sClean} < ${sLow} < ${sHigh}`
        );
    });
});

describe("analyze composition", () => {
    it("scores subject on rule-of-thirds intersection higher than far corner", () => {
        const onThirds = makeSubjectAt(300, 200, 1 / 3, 1 / 3);
        const atCorner = makeSubjectAt(300, 200, 0.05, 0.05);

        const rThirds = analyze(onThirds);
        const rCorner = analyze(atCorner);

        assert.ok(
            rThirds.composition.thirdsScore > rCorner.composition.thirdsScore,
            `expected thirds (${rThirds.composition.thirdsScore}) > corner (${rCorner.composition.thirdsScore})`
        );
    });

    it("scores symmetric image more balanced than heavily one-sided image", () => {
        const symmetric = makeImage(240, 180, (x, y) => {
            const distFromCenter = Math.abs(x - 120);
            if (distFromCenter > 40 && distFromCenter < 70 && y > 50 && y < 130) {
                return (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? [240, 240, 240, 255] : [20, 20, 20, 255];
            }
            return [128, 128, 128, 255];
        });
        const oneSided = makeSubjectAt(240, 180, 0.14, 0.5, 0.22);

        const rSym = analyze(symmetric);
        const rSide = analyze(oneSided);

        assert.ok(rSym.composition.balance > 0.85, `expected symmetric balance > 0.85, got ${rSym.composition.balance}`);
        assert.ok(rSide.composition.balance < 0.6, `expected one-sided balance < 0.6, got ${rSide.composition.balance}`);
    });

    it("detects horizontal level lines vs tilted lines", () => {
        const level = makeTiltedLines(320, 240, 0);
        const tilted = makeTiltedLines(320, 240, 8);

        const rLevel = analyze(level);
        const rTilted = analyze(tilted);

        assert.ok(Math.abs(rLevel.composition.tiltDeg) <= 1.5, `expected near-0 tilt, got ${rLevel.composition.tiltDeg}`);
        assert.ok(Math.abs(rTilted.composition.tiltDeg) >= 3, `expected tilted line >= 3 deg, got ${rTilted.composition.tiltDeg}`);
    });

    it("flags edge clipping when high-contrast subject touches the border", () => {
        const clipped = makeImage(240, 180, (x, y) => {
            if (x < 35 && y > 40 && y < 140) {
                return (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? [245, 245, 245, 255] : [15, 15, 15, 255];
            }
            return [128, 128, 128, 255];
        });
        const centered = makeSubjectAt(240, 180, 0.5, 0.5, 0.2);

        assert.equal(analyze(clipped).composition.edgeClip, true);
        assert.equal(analyze(centered).composition.edgeClip, false);
    });

    it("tracks composition center across opposite quadrants", () => {
        const topLeft = makeSubjectAt(300, 200, 0.2, 0.2, 0.16);
        const bottomRight = makeSubjectAt(300, 200, 0.8, 0.8, 0.16);

        const rTL = analyze(topLeft);
        const rBR = analyze(bottomRight);
        assert.ok(
            rTL.composition.center.x < 0.5 && rTL.composition.center.y < 0.5,
            `expected top-left center, got (${rTL.composition.center.x}, ${rTL.composition.center.y})`
        );
        assert.ok(
            rBR.composition.center.x > 0.5 && rBR.composition.center.y > 0.5,
            `expected bottom-right center, got (${rBR.composition.center.x}, ${rBR.composition.center.y})`
        );
    });

    it("detects smooth anti-aliased tilted horizons with opposite signs", () => {
        const pos = makeSmoothTiltedHorizon(320, 240, 8, 4);
        const neg = makeSmoothTiltedHorizon(320, 240, -8, 4);

        const rPos = analyze(pos);
        const rNeg = analyze(neg);
        assert.ok(
            Math.abs(rPos.composition.tiltDeg) >= 3,
            `expected +8 deg smooth horizon |tiltDeg| >= 3, got ${rPos.composition.tiltDeg}`
        );
        assert.ok(
            Math.abs(rNeg.composition.tiltDeg) >= 3,
            `expected -8 deg smooth horizon |tiltDeg| >= 3, got ${rNeg.composition.tiltDeg}`
        );
        assert.ok(
            rPos.composition.tiltDeg * rNeg.composition.tiltDeg < 0,
            `expected opposite signs for +8 and -8 deg, got ${rPos.composition.tiltDeg} and ${rNeg.composition.tiltDeg}`
        );
    });
});

describe("dhash and hammingDistance", () => {
    it("satisfies basic hammingDistance contract", () => {
        assert.equal(hammingDistance("0000000000000000", "0000000000000000"), 0);
        assert.equal(hammingDistance("0000000000000000", "ffffffffffffffff"), 64);
        assert.equal(hammingDistance("0000000000000000", "0000000000000001"), 1);
        assert.equal(
            hammingDistance("0123456789abcdef", "fedcba9876543210"),
            hammingDistance("fedcba9876543210", "0123456789abcdef")
        );
    });

    it("produces identical, near, and distant hashes as expected", () => {
        const scene = makeBalancedScene(300, 200);
        const slightExp = apply(scene, [{ type: "adjust", exp: 108 }]);
        const flipped = flipHorizontal(scene);
        const inverted = invert(scene);

        const hBase = analyze(scene).dhash;
        const hSame = analyze(scene).dhash;
        const hSlight = analyze(slightExp).dhash;
        const hFlip = analyze(flipped).dhash;
        const hInv = analyze(inverted).dhash;

        assert.equal(hammingDistance(hBase, hSame), 0);
        assert.ok(hammingDistance(hBase, hSlight) <= 10, `expected small distance for slight exp tweak`);
        assert.ok(
            hammingDistance(hBase, hFlip) >= 12,
            `expected large distance for flipped scene, got ${hammingDistance(hBase, hFlip)}`
        );
        assert.ok(
            hammingDistance(hBase, hInv) >= 12,
            `expected large distance for inverted scene, got ${hammingDistance(hBase, hInv)}`
        );
    });

    it("is stable under scaling (50% resize produces small distance)", () => {
        const scene = makeBalancedScene(300, 200);
        const half = apply(scene, [{ type: "scale", value: 50 }]);
        const dist = hammingDistance(analyze(scene).dhash, analyze(half).dhash);
        assert.ok(dist <= 8, `expected small dHash distance under 50% scale, got ${dist}`);
    });
});

describe("analyze composite score", () => {
    it("scores clean sharp balanced scene higher than blurred or blown-out/noisy images", () => {
        const good = makeBalancedScene(300, 200);
        const blurred = apply(good, [{ type: "blur", radius: 12 }]);
        const blownNoisy = addDeterministicNoise(makeSolid(300, 200, 255, 255, 255), 50, 7);

        const sGood = analyze(good).score;
        const sBlur = analyze(blurred).score;
        const sBad = analyze(blownNoisy).score;

        assert.ok(sGood > sBlur, `expected good (${sGood}) > blurred (${sBlur})`);
        assert.ok(sGood > sBad, `expected good (${sGood}) > blown/noisy (${sBad})`);
    });
});
