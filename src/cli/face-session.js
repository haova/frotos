import { ensureModel } from "./models.js";

let cachedRuntime = null;

export async function loadFaceRuntime(customModelPath = process.env.FROTOS_FACE_MODEL) {
    const modelPath = await ensureModel("yunet", customModelPath);

    if (cachedRuntime && cachedRuntime.modelPath === modelPath) {
        return cachedRuntime;
    }

    let ort;
    try {
        ort = await import("onnxruntime-node");
    } catch {
        throw new Error(
            "Face detection requires the optional 'onnxruntime-node' package. Install it with: npm install onnxruntime-node (or bun add onnxruntime-node)"
        );
    }

    const session = await ort.InferenceSession.create(modelPath, {
        logSeverityLevel: 3,
    });

    cachedRuntime = { ort, session, modelPath };
    return cachedRuntime;
}
