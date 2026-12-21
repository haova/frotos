import { analyze, apply, computeAutoCrop } from "./index.js";

const isWorker =
    (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) ||
    (typeof Bun !== "undefined" && !Bun.isMainThread);

if (isWorker) {
    self.onmessage = (e) => {
        if (e.data?.action === "analyze") {
            self.postMessage(analyze(e.data.image, e.data.options));
            return;
        }
        if (e.data?.action === "autocrop") {
            self.postMessage(computeAutoCrop(e.data.image, e.data.options));
            return;
        }
        const { image, effects } = e.data;
        const result = apply(image, effects);
        self.postMessage(result, [result.data.buffer]);
    };
}
