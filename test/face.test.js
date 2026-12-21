import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    computeIoU,
    decodeYuNetOutputs,
    detectFaceOrientation,
    isFaceUpright,
    nms,
    preprocessYuNet,
} from "../src/engine/face.js";

function makeSolidRGBA(width, height, r, g, b, a = 255) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
    }
    return { width, height, data };
}

function makeEmptyYuNetOutputs(inputW = 64, inputH = 64) {
    const outputs = {};
    for (const stride of [8, 16, 32]) {
        const count = (inputW / stride) * (inputH / stride);
        outputs[`cls_${stride}`] = { data: new Float32Array(count) };
        outputs[`obj_${stride}`] = { data: new Float32Array(count) };
        outputs[`bbox_${stride}`] = { data: new Float32Array(count * 4) };
        outputs[`kps_${stride}`] = { data: new Float32Array(count * 10) };
    }
    return outputs;
}

describe("face.js (YuNet)", () => {
    it("preprocesses RGBA into letterboxed BGR NCHW in [0..255]", () => {
        const img = makeSolidRGBA(4, 2, 200, 100, 50);
        const prep = preprocessYuNet(img, 8, 8);
        assert.equal(prep.scale, 2);
        assert.equal(prep.width, 8);
        assert.equal(prep.height, 8);
        const plane = 8 * 8;
        assert.ok(Math.abs(prep.data[0] - 50) < 1e-3);
        assert.ok(Math.abs(prep.data[plane] - 100) < 1e-3);
        assert.ok(Math.abs(prep.data[2 * plane] - 200) < 1e-3);
        const padIdx = 5 * 8;
        assert.equal(prep.data[padIdx], 0);
        assert.equal(prep.data[plane + padIdx], 0);
        assert.equal(prep.data[2 * plane + padIdx], 0);
    });

    it("downsamples high-res images cleanly with area averaging", () => {
        const img = makeSolidRGBA(16, 16, 200, 100, 50);
        const prep = preprocessYuNet(img, 4, 4);
        assert.equal(prep.scale, 0.25);
        assert.ok(Math.abs(prep.data[0] - 50) < 1e-3);
        assert.ok(Math.abs(prep.data[16] - 100) < 1e-3);
        assert.ok(Math.abs(prep.data[32] - 200) < 1e-3);
    });

    it("computes IoU and applies greedy NMS", () => {
        const a = { x: 10, y: 10, width: 20, height: 20, score: 0.9 };
        const b = { x: 12, y: 12, width: 20, height: 20, score: 0.8 };
        const c = { x: 100, y: 100, width: 20, height: 20, score: 0.7 };
        assert.ok(computeIoU(a, b) > 0.5);
        assert.equal(computeIoU(a, c), 0);
        const kept = nms([b, c, a], 0.3);
        assert.equal(kept.length, 2);
        assert.equal(kept[0].score, 0.9);
        assert.equal(kept[1].score, 0.7);
    });

    it("decodes YuNet outputs back to source pixel coordinates with 5 landmarks", () => {
        const outputs = makeEmptyYuNetOutputs(64, 64);
        const stride = 16;
        const cols = 64 / stride;
        const r = 2;
        const c = 1;
        const idx = r * cols + c;

        outputs.cls_16.data[idx] = 0.81;
        outputs.obj_16.data[idx] = 1.0;
        outputs.bbox_16.data[idx * 4 + 0] = 0;
        outputs.bbox_16.data[idx * 4 + 1] = 0;
        outputs.bbox_16.data[idx * 4 + 2] = Math.log(1);
        outputs.bbox_16.data[idx * 4 + 3] = Math.log(2);

        const kps = [-0.2, -0.3, 0.2, -0.3, 0.0, 0.0, -0.15, 0.4, 0.15, 0.4];
        for (let i = 0; i < 10; i++) {
            outputs.kps_16.data[idx * 10 + i] = kps[i];
        }

        const faces = decodeYuNetOutputs(outputs, {
            inputW: 64,
            inputH: 64,
            scale: 0.5,
            srcWidth: 128,
            srcHeight: 128,
            scoreThreshold: 0.5,
        });

        assert.equal(faces.length, 1);
        const f = faces[0];
        assert.ok(Math.abs(f.score - 0.9) < 1e-3);
        assert.ok(Math.abs(f.x - 16) < 1e-3);
        assert.ok(Math.abs(f.y - 32) < 1e-3);
        assert.ok(Math.abs(f.width - 32) < 1e-3);
        assert.ok(Math.abs(f.height - 64) < 1e-3);
        assert.equal(f.landmarks.length, 5);
        assert.equal(isFaceUpright(f), true);
    });

    it("distinguishes upright, upside-down, and sideways faces via landmarks", () => {
        const upright = {
            landmarks: [
                { x: 40, y: 40 },
                { x: 60, y: 40 },
                { x: 50, y: 55 },
                { x: 42, y: 70 },
                { x: 58, y: 70 },
            ],
        };
        const upsideDown = {
            landmarks: [
                { x: 40, y: 70 },
                { x: 60, y: 70 },
                { x: 50, y: 55 },
                { x: 42, y: 40 },
                { x: 58, y: 40 },
            ],
        };
        const sideways = {
            landmarks: [
                { x: 40, y: 40 },
                { x: 40, y: 60 },
                { x: 55, y: 50 },
                { x: 70, y: 42 },
                { x: 70, y: 58 },
            ],
        };

        assert.equal(isFaceUpright(upright), true);
        assert.equal(isFaceUpright(upsideDown), false);
        assert.equal(isFaceUpright(sideways), false);
    });

    it("detectFaceOrientation selects the angle with an upright high-confidence face", async () => {
        let callIdx = 0;
        const fakeOrt = {
            Tensor: class {
                constructor(type, data, dims) {
                    this.type = type;
                    this.data = data;
                    this.dims = dims;
                }
            },
        };
        const fakeSession = {
            inputNames: ["input"],
            async run() {
                const outputs = makeEmptyYuNetOutputs(64, 64);
                if (callIdx === 1) {
                    const idx = 2 * 4 + 2;
                    outputs.cls_16.data[idx] = 0.9;
                    outputs.obj_16.data[idx] = 0.9;
                    outputs.bbox_16.data[idx * 4 + 2] = Math.log(1);
                    outputs.bbox_16.data[idx * 4 + 3] = Math.log(1.2);
                    const kps = [-0.2, -0.3, 0.2, -0.3, 0, 0, -0.2, 0.3, 0.2, 0.3];
                    for (let i = 0; i < 10; i++) outputs.kps_16.data[idx * 10 + i] = kps[i];
                }
                callIdx++;
                return outputs;
            },
        };

        const img = makeSolidRGBA(64, 64, 128, 128, 128);
        const res = await detectFaceOrientation(img, fakeOrt, fakeSession, { inputSize: 64, minConfidence: 0.7 });
        assert.equal(res.angle, 90);
        assert.ok(res.confidence >= 0.85);
        assert.equal(res.faces.length, 1);
    });
});
