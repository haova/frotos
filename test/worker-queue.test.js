import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createWorkerQueue } from "../src/web/worker-client.js";

function makeFakeWorker() {
    const messages = [];
    const worker = {
        onmessage: null,
        onerror: null,
        postMessage(payload) {
            messages.push(payload);
        },
        completeNext(result) {
            const msg = messages.shift();
            if (!msg) throw new Error("No in-flight worker message");
            worker.onmessage?.({ data: result ?? msg.image });
        },
        failNext(err) {
            const msg = messages.shift();
            if (!msg) throw new Error("No in-flight worker message");
            worker.onerror?.(err);
        },
        get inFlight() {
            return messages;
        },
    };
    return worker;
}

function makeImg(marker) {
    return { width: 2, height: 2, data: new Uint8ClampedArray([marker, 0, 0, 255]) };
}

describe("createWorkerQueue", () => {
    it("coalesces burst updates for the same key and preserves persist=true", async () => {
        const worker = makeFakeWorker();
        const queue = createWorkerQueue(worker);

        const pActive = queue.run(makeImg(1), [{ type: "adjust", exp: 101 }], { key: "a", persist: false });
        const pPersist = queue.run(makeImg(2), [{ type: "adjust", exp: 120 }], { key: "a", persist: true });
        const pBurst = queue.run(makeImg(3), [{ type: "adjust", exp: 130 }], { key: "a", persist: false });

        assert.equal(worker.inFlight.length, 1);
        assert.equal(await pPersist, null);

        worker.completeNext({ id: "active" });
        const rActive = await pActive;
        assert.equal(rActive.persist, false);
        assert.deepEqual(rActive.result, { id: "active" });

        assert.equal(worker.inFlight.length, 1);
        assert.equal(worker.inFlight[0].effects[0].exp, 130);

        worker.completeNext({ id: "burst" });
        const rBurst = await pBurst;
        assert.equal(rBurst.persist, true);
        assert.deepEqual(rBurst.result, { id: "burst" });
    });

    it("preserves queued persist=true job for photo A when photo B enqueues persist=false", async () => {
        const worker = makeFakeWorker();
        const queue = createWorkerQueue(worker);

        const pActive = queue.run(makeImg(1), [{ type: "balance" }], { key: "init", persist: false });
        const pPhotoA = queue.run(makeImg(2), [{ type: "adjust", exp: 140 }], { key: "photo-a", persist: true });
        const pPhotoB = queue.run(makeImg(3), [{ type: "adjust", exp: 110 }], { key: "photo-b", persist: false });

        worker.completeNext({ id: "init" });
        await pActive;

        assert.equal(worker.inFlight.length, 1);
        assert.equal(worker.inFlight[0].image.data[0], 2);
        assert.equal(worker.inFlight[0].effects[0].exp, 140);

        worker.completeNext({ id: "a" });
        const rA = await pPhotoA;
        assert.equal(rA.persist, true);
        assert.deepEqual(rA.result, { id: "a" });

        assert.equal(worker.inFlight.length, 1);
        assert.equal(worker.inFlight[0].image.data[0], 3);
        assert.equal(worker.inFlight[0].effects[0].exp, 110);

        worker.completeNext({ id: "b" });
        const rB = await pPhotoB;
        assert.equal(rB.persist, false);
        assert.deepEqual(rB.result, { id: "b" });
    });

    it("cancels stale queued persist=false preview jobs for another key while keeping persist=true", async () => {
        const worker = makeFakeWorker();
        const queue = createWorkerQueue(worker);

        const pActive = queue.run(makeImg(1), [], { key: "init", persist: false });
        const pPreviewA = queue.run(makeImg(2), [{ type: "blur", radius: 2 }], { key: "photo-a", persist: false });
        const pPersistB = queue.run(makeImg(3), [{ type: "blur", radius: 4 }], { key: "photo-b", persist: true });
        const pPreviewC = queue.run(makeImg(4), [{ type: "blur", radius: 6 }], { key: "photo-c", persist: false });

        assert.equal(await pPreviewA, null);

        worker.completeNext({ id: "init" });
        await pActive;

        assert.equal(worker.inFlight[0].image.data[0], 3);
        worker.completeNext({ id: "b" });
        const rB = await pPersistB;
        assert.equal(rB.persist, true);

        assert.equal(worker.inFlight[0].image.data[0], 4);
        worker.completeNext({ id: "c" });
        const rC = await pPreviewC;
        assert.equal(rC.persist, false);
    });

    it("recovers cleanly and dispatches queued jobs after worker.onerror", async () => {
        const worker = makeFakeWorker();
        const queue = createWorkerQueue(worker);

        const pFail = queue.run(makeImg(1), [], { key: "a", persist: false });
        const pNext = queue.run(makeImg(2), [{ type: "balance" }], { key: "b", persist: true });

        const boom = new Error("worker crash");
        worker.failNext(boom);
        await assert.rejects(pFail, (err) => err === boom);

        assert.equal(worker.inFlight.length, 1);
        assert.equal(worker.inFlight[0].image.data[0], 2);

        worker.completeNext({ id: "recovered" });
        const rNext = await pNext;
        assert.equal(rNext.persist, true);
        assert.deepEqual(rNext.result, { id: "recovered" });
    });

    it("dispatches analyze and autocrop actions with their options", async () => {
        const worker = makeFakeWorker();
        const queue = createWorkerQueue(worker);

        const pAnalyze = queue.run(makeImg(1), [], { key: "analyze:a", action: "analyze", taskOptions: { fast: true } });
        assert.equal(worker.inFlight[0].action, "analyze");
        assert.deepEqual(worker.inFlight[0].options, { fast: true });
        worker.completeNext({ score: 88 });
        assert.deepEqual((await pAnalyze).result, { score: 88 });

        const pCrop = queue.run(makeImg(2), [], { key: "autocrop:a", action: "autocrop", taskOptions: { ratio: "16/9" } });
        assert.equal(worker.inFlight[0].action, "autocrop");
        assert.deepEqual(worker.inFlight[0].options, { ratio: "16/9" });
        worker.completeNext({ x: 5, y: 10, width: 90, height: 50 });
        assert.deepEqual((await pCrop).result, { x: 5, y: 10, width: 90, height: 50 });
    });

    it("dispatches initFaceModel, autorotate, and detectFaces actions", async () => {
        const worker = makeFakeWorker();
        const queue = createWorkerQueue(worker);

        const buf = new ArrayBuffer(16);
        const pInit = queue.run(null, [], {
            persist: true,
            key: "initFaceModel",
            action: "initFaceModel",
            taskOptions: { modelBuffer: buf, wasmPaths: "/ort/" }
        });
        assert.equal(worker.inFlight[0].action, "initFaceModel");
        assert.equal(worker.inFlight[0].options.wasmPaths, "/ort/");
        worker.completeNext({ ready: true, provider: "wasm" });
        assert.deepEqual((await pInit).result, { ready: true, provider: "wasm" });

        const pRot = queue.run(makeImg(1), [], { key: "rot:a", action: "autorotate", taskOptions: {} });
        assert.equal(worker.inFlight[0].action, "autorotate");
        worker.completeNext({ angle: 90, confidence: 0.94, faces: [] });
        assert.equal((await pRot).result.angle, 90);

        const pFaces = queue.run(makeImg(2), [], { key: "faces:a", action: "detectFaces", taskOptions: {} });
        assert.equal(worker.inFlight[0].action, "detectFaces");
        worker.completeNext({ faces: [{ x: 1, y: 1, width: 10, height: 10, score: 0.9 }] });
        assert.equal((await pFaces).result.faces.length, 1);
    });

    it("rejects job and recovers queue when worker returns __error payload", async () => {
        const worker = makeFakeWorker();
        const queue = createWorkerQueue(worker);

        const pBad = queue.run(makeImg(1), [], { key: "faces:bad", action: "detectFaces" });
        const pNext = queue.run(makeImg(2), [{ type: "balance" }], { key: "ok", persist: true });

        worker.completeNext({ __error: "Face model is not loaded yet." });
        await assert.rejects(pBad, /Face model is not loaded yet/);

        assert.equal(worker.inFlight.length, 1);
        assert.equal(worker.inFlight[0].image.data[0], 2);
        worker.completeNext({ ok: true });
        assert.deepEqual((await pNext).result, { ok: true });
    });
});
