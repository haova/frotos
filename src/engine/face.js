import { applyRotate } from "./geometry.js";
import { clampRange, round4 } from "./math.js";

export const YUNET_INPUT_SIZE = 640;
export const YUNET_STRIDES = [8, 16, 32];
export const YUNET_MODEL_URL =
    "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx";

export const LANDMARK_NAMES = ["rightEye", "leftEye", "nose", "rightMouth", "leftMouth"];

export function preprocessYuNet(image, inputW = YUNET_INPUT_SIZE, inputH = YUNET_INPUT_SIZE) {
    const { width: srcW, height: srcH, data: src } = image;
    const plane = inputW * inputH;
    const out = new Float32Array(3 * plane);

    if (srcW <= 0 || srcH <= 0 || inputW <= 0 || inputH <= 0) {
        return { data: out, width: inputW, height: inputH, scale: 1, srcWidth: srcW, srcHeight: srcH };
    }

    const scale = Math.min(inputW / srcW, inputH / srcH);
    const resizedW = Math.max(1, Math.min(inputW, Math.round(srcW * scale)));
    const resizedH = Math.max(1, Math.min(inputH, Math.round(srcH * scale)));

    const xRatio = srcW / resizedW;
    const yRatio = srcH / resizedH;

    if (xRatio > 1 || yRatio > 1) {
        for (let dy = 0; dy < resizedH; dy++) {
            const syStart = dy * yRatio;
            const syEnd = (dy + 1) * yRatio;
            const iy0 = Math.floor(syStart);
            const iy1 = Math.min(srcH, Math.ceil(syEnd));
            const dstRow = dy * inputW;

            for (let dx = 0; dx < resizedW; dx++) {
                const sxStart = dx * xRatio;
                const sxEnd = (dx + 1) * xRatio;
                const ix0 = Math.floor(sxStart);
                const ix1 = Math.min(srcW, Math.ceil(sxEnd));

                let sumR = 0;
                let sumG = 0;
                let sumB = 0;
                let sumW = 0;

                for (let sy = iy0; sy < iy1; sy++) {
                    const wy = Math.min(sy + 1, syEnd) - Math.max(sy, syStart);
                    const rowOff = sy * srcW;
                    for (let sx = ix0; sx < ix1; sx++) {
                        const wx = Math.min(sx + 1, sxEnd) - Math.max(sx, sxStart);
                        const w = wx * wy;
                        const si = (rowOff + sx) * 4;
                        sumR += src[si] * w;
                        sumG += src[si + 1] * w;
                        sumB += src[si + 2] * w;
                        sumW += w;
                    }
                }

                const idx = dstRow + dx;
                if (sumW > 0) {
                    out[idx] = sumB / sumW;
                    out[plane + idx] = sumG / sumW;
                    out[2 * plane + idx] = sumR / sumW;
                }
            }
        }
    } else {
        for (let y = 0; y < resizedH; y++) {
            const sy = Math.min(srcH - 1, Math.max(0, (y + 0.5) * yRatio - 0.5));
            const y0 = Math.floor(sy);
            const y1 = Math.min(srcH - 1, y0 + 1);
            const wy = sy - y0;
            const dstRow = y * inputW;

            for (let x = 0; x < resizedW; x++) {
                const sx = Math.min(srcW - 1, Math.max(0, (x + 0.5) * xRatio - 0.5));
                const x0 = Math.floor(sx);
                const x1 = Math.min(srcW - 1, x0 + 1);
                const wx = sx - x0;

                const i00 = (y0 * srcW + x0) * 4;
                const i10 = (y0 * srcW + x1) * 4;
                const i01 = (y1 * srcW + x0) * 4;
                const i11 = (y1 * srcW + x1) * 4;

                const w00 = (1 - wx) * (1 - wy);
                const w10 = wx * (1 - wy);
                const w01 = (1 - wx) * wy;
                const w11 = wx * wy;

                const r = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
                const g = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
                const b = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;

                const idx = dstRow + x;
                out[idx] = b;
                out[plane + idx] = g;
                out[2 * plane + idx] = r;
            }
        }
    }

    return { data: out, width: inputW, height: inputH, scale, srcWidth: srcW, srcHeight: srcH };
}

export function computeIoU(a, b) {
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.width, b.x + b.width);
    const y2 = Math.min(a.y + a.height, b.y + b.height);
    const interW = Math.max(0, x2 - x1);
    const interH = Math.max(0, y2 - y1);
    const interArea = interW * interH;
    if (interArea <= 0) return 0;
    const unionArea = a.width * a.height + b.width * b.height - interArea;
    return unionArea > 0 ? interArea / unionArea : 0;
}

export function nms(faces, iouThreshold = 0.3) {
    const sorted = [...faces].sort((a, b) => b.score - a.score);
    const kept = [];
    for (const candidate of sorted) {
        let suppressed = false;
        for (const existing of kept) {
            if (computeIoU(candidate, existing) > iouThreshold) {
                suppressed = true;
                break;
            }
        }
        if (!suppressed) kept.push(candidate);
    }
    return kept;
}

export function decodeYuNetOutputs(outputs, options = {}) {
    const inputW = options.inputW ?? YUNET_INPUT_SIZE;
    const inputH = options.inputH ?? YUNET_INPUT_SIZE;
    const scale = options.scale > 0 ? options.scale : 1;
    const srcWidth = options.srcWidth ?? inputW / scale;
    const srcHeight = options.srcHeight ?? inputH / scale;
    const scoreThreshold = options.scoreThreshold ?? 0.5;
    const iouThreshold = options.iouThreshold ?? 0.3;
    const topK = options.topK ?? 5000;

    const candidates = [];

    for (const stride of YUNET_STRIDES) {
        const clsTensor = outputs[`cls_${stride}`];
        const objTensor = outputs[`obj_${stride}`];
        const bboxTensor = outputs[`bbox_${stride}`];
        const kpsTensor = outputs[`kps_${stride}`];
        if (!clsTensor || !objTensor || !bboxTensor || !kpsTensor) continue;

        const cls = clsTensor.data;
        const obj = objTensor.data;
        const bbox = bboxTensor.data;
        const kps = kpsTensor.data;

        const cols = Math.floor(inputW / stride);
        const rows = Math.floor(inputH / stride);

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                const clsScore = clampRange(cls[idx], 0, 1);
                const objScore = clampRange(obj[idx], 0, 1);
                const score = Math.sqrt(clsScore * objScore);
                if (score < scoreThreshold) continue;

                const bOff = idx * 4;
                const cx = (c + bbox[bOff]) * stride;
                const cy = (r + bbox[bOff + 1]) * stride;
                const bw = Math.exp(bbox[bOff + 2]) * stride;
                const bh = Math.exp(bbox[bOff + 3]) * stride;

                const rawX1 = (cx - bw / 2) / scale;
                const rawY1 = (cy - bh / 2) / scale;
                const rawX2 = (cx + bw / 2) / scale;
                const rawY2 = (cy + bh / 2) / scale;

                const x1 = clampRange(rawX1, 0, srcWidth);
                const y1 = clampRange(rawY1, 0, srcHeight);
                const x2 = clampRange(rawX2, 0, srcWidth);
                const y2 = clampRange(rawY2, 0, srcHeight);
                const width = x2 - x1;
                const height = y2 - y1;
                if (width <= 1 || height <= 1) continue;

                const kOff = idx * 10;
                const landmarks = [];
                for (let j = 0; j < 5; j++) {
                    const lx = clampRange(((c + kps[kOff + j * 2]) * stride) / scale, 0, srcWidth);
                    const ly = clampRange(((r + kps[kOff + j * 2 + 1]) * stride) / scale, 0, srcHeight);
                    landmarks.push({ x: lx, y: ly });
                }

                candidates.push({
                    x: x1,
                    y: y1,
                    width,
                    height,
                    score: round4(score),
                    landmarks,
                });
            }
        }
    }

    candidates.sort((a, b) => b.score - a.score);
    const trimmed = candidates.length > topK ? candidates.slice(0, topK) : candidates;
    return nms(trimmed, iouThreshold);
}

export function isFaceUpright(face) {
    const lm = face?.landmarks;
    if (!Array.isArray(lm) || lm.length < 5) return true;
    const eyeMidX = (lm[0].x + lm[1].x) / 2;
    const eyeMidY = (lm[0].y + lm[1].y) / 2;
    const mouthMidX = (lm[3].x + lm[4].x) / 2;
    const mouthMidY = (lm[3].y + lm[4].y) / 2;
    const dx = mouthMidX - eyeMidX;
    const dy = mouthMidY - eyeMidY;
    return dy > 0 && dy >= Math.abs(dx) * 0.5;
}

export async function detectFaces(image, ort, session, options = {}) {
    const inputSize = options.inputSize ?? YUNET_INPUT_SIZE;
    const inputW = options.inputW ?? inputSize;
    const inputH = options.inputH ?? inputSize;
    const prep = preprocessYuNet(image, inputW, inputH);
    const inputName = session.inputNames?.[0] ?? "input";
    const tensor = new ort.Tensor("float32", prep.data, [1, 3, inputH, inputW]);
    const outputs = await session.run({ [inputName]: tensor });
    return decodeYuNetOutputs(outputs, {
        inputW,
        inputH,
        scale: prep.scale,
        srcWidth: image.width,
        srcHeight: image.height,
        scoreThreshold: options.scoreThreshold ?? 0.5,
        iouThreshold: options.iouThreshold ?? 0.3,
        topK: options.topK ?? 5000,
    });
}

export async function detectFaceOrientation(image, ort, session, options = {}) {
    const scoreThreshold = options.scoreThreshold ?? 0.5;
    const minConfidence = options.minConfidence ?? 0.65;
    const angles = [0, 90, 180, 270];

    let bestAngle = 0;
    let bestRank = -1;
    let bestConfidence = 0;
    let bestFaces = [];

    for (const angle of angles) {
        const rotated = angle === 0 ? image : applyRotate(image, angle);
        const faces = await detectFaces(rotated, ort, session, {
            ...options,
            scoreThreshold,
        });
        const upright = faces.filter(isFaceUpright);
        if (upright.length === 0) continue;

        const maxScore = Math.max(...upright.map((f) => f.score));
        const areaSum = upright.reduce((acc, f) => acc + f.width * f.height, 0);
        const normArea = areaSum / Math.max(1, rotated.width * rotated.height);
        const rank = maxScore + Math.min(0.08, normArea * 0.2);

        if (rank > bestRank) {
            bestRank = rank;
            bestAngle = angle;
            bestConfidence = maxScore;
            bestFaces = faces;
        }
    }

    if (bestConfidence < minConfidence) {
        return { angle: 0, confidence: 0, faces: [] };
    }

    return { angle: bestAngle, confidence: bestConfidence, faces: bestFaces };
}
