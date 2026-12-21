import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeAutoCrop } from "../src/engine/autocrop.js";
import { apply } from "../src/engine/index.js";

function makeCanvasData(width, height, r = 120, g = 120, b = 120) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
    }
    return { width, height, data };
}

function drawRect(img, x0, y0, x1, y1, r, g, b) {
    for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
            const i = (y * img.width + x) * 4;
            img.data[i] = r;
            img.data[i + 1] = g;
            img.data[i + 2] = b;
        }
    }
}

describe("autocrop", () => {
    it("keeps an off-center high-contrast subject inside a square crop", () => {
        const img = makeCanvasData(300, 150, 200, 200, 200);
        for (let y = 30; y < 110; y += 6) {
            for (let x = 210; x < 280; x += 6) {
                drawRect(img, x, y, x + 3, y + 3, 20, 40, 220);
            }
        }

        const crop = computeAutoCrop(img, { ratio: "1/1" });
        const cx0 = (crop.x / 100) * img.width;
        const cx1 = cx0 + (crop.width / 100) * img.width;
        assert.ok(cx0 <= 210 && cx1 >= 280, `expected crop [${cx0}, ${cx1}] to include subject [210, 280]`);
        const out = apply(img, [{ type: "crop", ...crop }]);
        assert.ok(Math.abs(out.width / out.height - 1) < 0.05);
    });

    it("protects face bounding box from being clipped during crop", () => {
        const img = makeCanvasData(320, 180, 180, 180, 180);
        for (let y = 0; y < 180; y += 4) {
            for (let x = 250; x < 320; x += 4) {
                drawRect(img, x, y, x + 2, y + 2, 20, 20, 20);
            }
        }
        const face = {
            x: 40,
            y: 40,
            width: 60,
            height: 70,
            score: 0.95,
            landmarks: [
                { x: 56, y: 65 },
                { x: 84, y: 65 },
                { x: 70, y: 80 },
                { x: 58, y: 95 },
                { x: 82, y: 95 },
            ],
        };

        const crop = computeAutoCrop(img, { ratio: "1/1", faces: [face] });
        const cx0 = (crop.x / 100) * img.width;
        const cx1 = cx0 + (crop.width / 100) * img.width;
        const cy0 = (crop.y / 100) * img.height;
        const cy1 = cy0 + (crop.height / 100) * img.height;
        assert.ok(cx0 <= face.x && cx1 >= face.x + face.width);
        assert.ok(cy0 <= face.y && cy1 >= face.y + face.height);
    });

    it("leaves looking room in front of a face turned to the right", () => {
        const img = makeCanvasData(400, 200, 150, 150, 150);
        const faceLookingRight = {
            x: 170,
            y: 50,
            width: 60,
            height: 70,
            score: 0.95,
            landmarks: [
                { x: 185, y: 74 },
                { x: 215, y: 74 },
                { x: 210, y: 90 },
                { x: 190, y: 105 },
                { x: 212, y: 105 },
            ],
        };

        const crop = computeAutoCrop(img, { ratio: "1/1", faces: [faceLookingRight] });
        const cx0 = (crop.x / 100) * img.width;
        const cw = (crop.width / 100) * img.width;
        const faceCenterInCrop = (faceLookingRight.x + faceLookingRight.width / 2 - cx0) / cw;
        assert.ok(faceCenterInCrop < 0.48, `expected face on left side for right-looking room, got ${faceCenterInCrop}`);
    });

    it("centers and includes a group of faces without clipping any head", () => {
        const img = makeCanvasData(500, 300, 150, 150, 150);
        const f1 = {
            x: 110,
            y: 90,
            width: 55,
            height: 60,
            score: 0.95,
            landmarks: [
                { x: 125, y: 110 },
                { x: 150, y: 110 },
                { x: 137, y: 125 },
                { x: 126, y: 138 },
                { x: 148, y: 138 },
            ],
        };
        const f2 = {
            x: 260,
            y: 110,
            width: 45,
            height: 50,
            score: 0.9,
            landmarks: [
                { x: 272, y: 128 },
                { x: 294, y: 128 },
                { x: 283, y: 140 },
                { x: 274, y: 150 },
                { x: 292, y: 150 },
            ],
        };

        const crop = computeAutoCrop(img, { faces: [f1, f2] });
        const cx0 = (crop.x / 100) * img.width;
        const cx1 = cx0 + (crop.width / 100) * img.width;
        const cy0 = (crop.y / 100) * img.height;
        const cy1 = cy0 + (crop.height / 100) * img.height;
        assert.ok(cx0 <= f1.x && cx1 >= f2.x + f2.width, `expected crop [${cx0}, ${cx1}] to cover both faces`);
        assert.ok(cy0 <= f1.y && cy1 >= f2.y + f2.height, `expected crop [${cy0}, ${cy1}] to cover both faces vertically`);
        const groupCenterInCrop = ((f1.x + f2.x + f2.width) / 2 - cx0) / (cx1 - cx0);
        assert.ok(
            Math.abs(groupCenterInCrop - 0.5) < 0.15,
            `expected group roughly centered horizontally, got ${groupCenterInCrop}`
        );
    });

    it("handles flat, tiny, and zero-sized images safely", () => {
        const flat = makeCanvasData(100, 80, 128, 128, 128);
        const c1 = computeAutoCrop(flat, { ratio: "4/5" });
        assert.ok(c1.width > 0 && c1.height > 0 && c1.x >= 0 && c1.y >= 0);
        assert.ok(Number.isFinite(c1.score));

        const tiny = makeCanvasData(1, 1, 10, 20, 30);
        const c2 = computeAutoCrop(tiny);
        assert.equal(c2.width, 100);
        assert.equal(c2.height, 100);

        const empty = { width: 0, height: 0, data: new Uint8ClampedArray(0) };
        const c3 = computeAutoCrop(empty);
        assert.equal(c3.width, 100);
        assert.equal(c3.height, 100);
    });
});
