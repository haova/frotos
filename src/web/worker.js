import { detectFaceOrientation, detectFaces } from "../engine/face.js";
import { analyze, apply, computeAutoCrop } from "../engine/index.js";

let ortModule = null;
let faceSession = null;

async function initFaceSession(modelBuffer, wasmPaths) {
    if (!ortModule) {
        ortModule = await import("onnxruntime-web/wasm");
    }
    if (ortModule.env?.wasm) {
        ortModule.env.wasm.wasmPaths = wasmPaths;
        ortModule.env.wasm.numThreads = 1;
        ortModule.env.wasm.proxy = false;
    }
    const modelBytes = modelBuffer instanceof Uint8Array
        ? modelBuffer
        : new Uint8Array(modelBuffer);
    faceSession = await ortModule.InferenceSession.create(modelBytes, {
        executionProviders: ["wasm"]
    });
    return { ready: true, provider: "wasm" };
}

self.onmessage = async (e) => {
    const data = e.data || {};
    const { action, image, effects, options } = data;

    try {
        if (action === "initFaceModel") {
            const res = await initFaceSession(options.modelBuffer, options.wasmPaths);
            self.postMessage(res);
            return;
        }

        if (action === "detectFaces") {
            if (!faceSession || !ortModule) {
                throw new Error("Face model is not loaded yet.");
            }
            const faces = await detectFaces(image, ortModule, faceSession, options);
            self.postMessage({ faces });
            return;
        }

        if (action === "autorotate") {
            if (!faceSession || !ortModule) {
                throw new Error("Face model is not loaded yet.");
            }
            const res = await detectFaceOrientation(image, ortModule, faceSession, options);
            self.postMessage(res);
            return;
        }

        if (action === "autocrop") {
            if (faceSession && ortModule && options?.useFace !== false) {
                const faces = await detectFaces(image, ortModule, faceSession, {
                    scoreThreshold: options?.scoreThreshold ?? 0.5
                });
                const crop = computeAutoCrop(image, { ...options, faces });
                self.postMessage({
                    ...crop,
                    facesCount: faces.length,
                    faces,
                    usedFaceModel: true
                });
            } else {
                const crop = computeAutoCrop(image, options);
                self.postMessage({
                    ...crop,
                    facesCount: 0,
                    faces: [],
                    usedFaceModel: false
                });
            }
            return;
        }

        if (action === "analyze") {
            self.postMessage(analyze(image, options));
            return;
        }

        const result = apply(image, effects);
        self.postMessage(result, [result.data.buffer]);
    } catch (err) {
        self.postMessage({ __error: err?.message || String(err) });
    }
};
