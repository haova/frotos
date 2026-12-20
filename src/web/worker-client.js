// Keyed FIFO Web Worker queue: keeps at most one in-flight job, coalesces burst updates
// per key, cancels stale preview jobs for other keys, and never drops queued persist jobs.
export function createWorkerQueue(worker) {
    let activeJob = null;
    const queuedJobs = [];

    function dispatchNextWorkerJob() {
        if (activeJob || queuedJobs.length === 0) return;
        activeJob = queuedJobs.shift();

        const { image, effects } = activeJob;
        const copy = new Uint8ClampedArray(image.data);
        activeJob.startedAt = performance.now();
        worker.postMessage(
            { image: { width: image.width, height: image.height, data: copy }, effects },
            [copy.buffer]
        );
    }

    worker.onmessage = (e) => {
        const job = activeJob;
        activeJob = null;
        if (job) {
            const elapsedMs = performance.now() - job.startedAt;
            job.resolve({ result: e.data, elapsedMs, persist: job.persist });
        }
        dispatchNextWorkerJob();
    };

    worker.onerror = (err) => {
        const job = activeJob;
        activeJob = null;
        if (job) job.reject(err);
        dispatchNextWorkerJob();
    };

    function run(image, effects, options = {}) {
        const { persist = false, key = "default" } = options;
        return new Promise((resolve, reject) => {
            let mergedPersist = persist;
            for (let i = queuedJobs.length - 1; i >= 0; i--) {
                const existing = queuedJobs[i];
                if (existing.key === key) {
                    mergedPersist = existing.persist || mergedPersist;
                    existing.resolve(null);
                    queuedJobs.splice(i, 1);
                } else if (!existing.persist) {
                    existing.resolve(null);
                    queuedJobs.splice(i, 1);
                }
            }
            queuedJobs.push({ key, image, effects, persist: mergedPersist, resolve, reject });
            dispatchNextWorkerJob();
        });
    }

    return { run };
}

let defaultQueue = null;

export function runInWorker(image, effects, options = {}) {
    if (!defaultQueue) {
        const worker = new Worker(new URL("../engine/worker.js", import.meta.url), { type: "module" });
        defaultQueue = createWorkerQueue(worker);
    }
    return defaultQueue.run(image, effects, options);
}
