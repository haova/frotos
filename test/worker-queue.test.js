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
});
