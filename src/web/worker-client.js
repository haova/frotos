// Keyed FIFO Web Worker queue: keeps at most one in-flight job, coalesces burst updates
// per key, cancels stale preview jobs for other keys, and never drops queued persist jobs.
export function createWorkerQueue(worker) {
    let activeJob = null;
    const queuedJobs = [];

    function dispatchNextWorkerJob() {
        if (activeJob || queuedJobs.length === 0) return;
        activeJob = queuedJobs.shift();

        const { image, effects, action, options } = activeJob;
        activeJob.startedAt = performance.now();

        if (action === "initFaceModel") {
            const transfer = options?.modelBuffer instanceof ArrayBuffer ? [options.modelBuffer] : [];
            worker.postMessage({ action, options }, transfer);
            return;
        }

        const copy = new Uint8ClampedArray(image.data);
        if (
            action === "analyze" ||
            action === "autocrop" ||
            action === "autorotate" ||
            action === "detectFaces"
        ) {
            worker.postMessage(
                { action, image: { width: image.width, height: image.height, data: copy }, options },
                [copy.buffer]
            );
        } else {
            worker.postMessage(
                { image: { width: image.width, height: image.height, data: copy }, effects },
                [copy.buffer]
            );
        }
    }

    worker.onmessage = (e) => {
        const job = activeJob;
        activeJob = null;
        if (job) {
            if (e.data && typeof e.data === "object" && e.data.__error) {
                job.reject(new Error(e.data.__error));
            } else {
                const elapsedMs = performance.now() - job.startedAt;
                job.resolve({ result: e.data, elapsedMs, persist: job.persist });
            }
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
        const { persist = false, key = "default", action = "apply", taskOptions } = options;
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
            queuedJobs.push({ key, action, options: taskOptions, image, effects, persist: mergedPersist, resolve, reject });
            dispatchNextWorkerJob();
        });
    }

    return { run };
}

let defaultQueue = null;

export function runInWorker(image, effects, options = {}) {
    if (!defaultQueue) {
        const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
        defaultQueue = createWorkerQueue(worker);
    }
    return defaultQueue.run(image, effects, options);
}

export function initFaceModelInWorker(modelBuffer, wasmPaths) {
    return runInWorker(null, [], {
        persist: true,
        key: "initFaceModel",
        action: "initFaceModel",
        taskOptions: { modelBuffer, wasmPaths }
    });
}

export function analyzeInWorker(image, options = {}, queueOptions = {}) {
    return runInWorker(image, [], { ...queueOptions, action: "analyze", taskOptions: options });
}

export function autoCropInWorker(image, options = {}, queueOptions = {}) {
    return runInWorker(image, [], { ...queueOptions, action: "autocrop", taskOptions: options });
}

export function autoRotateInWorker(image, options = {}, queueOptions = {}) {
    return runInWorker(image, [], { ...queueOptions, action: "autorotate", taskOptions: options });
}

export function detectFacesInWorker(image, options = {}, queueOptions = {}) {
    return runInWorker(image, [], { ...queueOptions, action: "detectFaces", taskOptions: options });
}
