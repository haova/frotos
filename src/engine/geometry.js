import { clamp, clampRange, finiteNum, parseRatio } from "./math.js";

export function applyCrop(image, x = 0, y = 0, width = 100, height = 100, ratio) {
    const { width: srcW, height: srcH, data: src } = image;
    if (srcW <= 0 || srcH <= 0) return image;

    const xPct = finiteNum(x, 0);
    const yPct = finiteNum(y, 0);
    const wPct = finiteNum(width, 100);
    const hPct = finiteNum(height, 100);

    const sx = clampRange(Math.round((xPct / 100) * srcW), 0, srcW - 1);
    const sy = clampRange(Math.round((yPct / 100) * srcH), 0, srcH - 1);
    const maxW = srcW - sx;
    const maxH = srcH - sy;

    let sw = clampRange(Math.round((wPct / 100) * srcW), 1, maxW);
    let sh = clampRange(Math.round((hPct / 100) * srcH), 1, maxH);

    const r = parseRatio(ratio);
    if (r > 0) {
        sh = Math.round(sw / r);
        if (sh > maxH) {
            sh = maxH;
            sw = Math.round(sh * r);
        }
        sw = clampRange(sw, 1, maxW);
        sh = clampRange(sh, 1, maxH);
    }

    const data = new Uint8ClampedArray(sw * sh * 4);
    for (let row = 0; row < sh; row++) {
        const srcStart = ((sy + row) * srcW + sx) * 4;
        const dstStart = row * sw * 4;
        data.set(src.subarray(srcStart, srcStart + sw * 4), dstStart);
    }
    return { width: sw, height: sh, data };
}

function cubicWeight(x) {
    const ax = Math.abs(x);
    if (ax >= 2) return 0;
    if (ax < 1) return (1.5 * ax - 2.5) * ax * ax + 1;
    return ((-0.5 * ax + 2.5) * ax - 4) * ax + 2;
}

function buildResampleTable(srcLen, dstLen) {
    const factor = dstLen / srcLen;
    const invScale = factor < 1 ? factor : 1;
    const support = 2 / invScale;
    const table = new Array(dstLen);

    for (let d = 0; d < dstLen; d++) {
        const center = (d + 0.5) / factor - 0.5;
        const left = Math.ceil(center - support);
        const right = Math.floor(center + support);
        const tmpIdx = [];
        const tmpW = [];
        let sum = 0;

        for (let s = left; s <= right; s++) {
            const w = cubicWeight((s - center) * invScale);
            if (w === 0) continue;
            tmpIdx.push(clampRange(s, 0, srcLen - 1));
            tmpW.push(w);
            sum += w;
        }

        if (tmpIdx.length === 0) {
            table[d] = {
                indices: Int32Array.of(clampRange(Math.round(center), 0, srcLen - 1)),
                weights: Float32Array.of(1),
            };
            continue;
        }

        const weights = Float32Array.from(tmpW);
        if (sum !== 0 && sum !== 1) {
            const invSum = 1 / sum;
            for (let k = 0; k < weights.length; k++) {
                weights[k] *= invSum;
            }
        }

        table[d] = { indices: Int32Array.from(tmpIdx), weights };
    }
    return table;
}

export function applyScale(image, value = 100) {
    const { width: srcW, height: srcH, data: src } = image;
    const pct = finiteNum(value, 100);
    if (pct <= 0 || pct === 100 || srcW <= 0 || srcH <= 0) return image;

    const factor = pct / 100;
    const dstW = Math.max(1, Math.round(srcW * factor));
    const dstH = Math.max(1, Math.round(srcH * factor));
    if (dstW === srcW && dstH === srcH) {
        return { width: srcW, height: srcH, data: new Uint8ClampedArray(src) };
    }

    const xTable = buildResampleTable(srcW, dstW);
    const yTable = buildResampleTable(srcH, dstH);

    // Pass 1: horizontal resample into premultiplied float buffer
    const tmp = new Float32Array(dstW * srcH * 4);
    for (let y = 0; y < srcH; y++) {
        const srcRow = y * srcW * 4;
        const dstRow = y * dstW * 4;
        for (let x = 0; x < dstW; x++) {
            const { indices, weights } = xTable[x];
            let r = 0;
            let g = 0;
            let b = 0;
            let a = 0;
            for (let k = 0; k < indices.length; k++) {
                const si = srcRow + indices[k] * 4;
                const w = weights[k];
                const alpha = src[si + 3] / 255;
                const wa = w * alpha;
                r += src[si] * wa;
                g += src[si + 1] * wa;
                b += src[si + 2] * wa;
                a += wa;
            }
            const ti = dstRow + x * 4;
            tmp[ti] = r;
            tmp[ti + 1] = g;
            tmp[ti + 2] = b;
            tmp[ti + 3] = a;
        }
    }

    // Pass 2: vertical resample and unpremultiply back to 8-bit RGBA
    const data = new Uint8ClampedArray(dstW * dstH * 4);
    for (let y = 0; y < dstH; y++) {
        const { indices, weights } = yTable[y];
        const dstRow = y * dstW * 4;
        for (let x = 0; x < dstW; x++) {
            let r = 0;
            let g = 0;
            let b = 0;
            let a = 0;
            const xOff = x * 4;
            for (let k = 0; k < indices.length; k++) {
                const ti = indices[k] * dstW * 4 + xOff;
                const w = weights[k];
                r += tmp[ti] * w;
                g += tmp[ti + 1] * w;
                b += tmp[ti + 2] * w;
                a += tmp[ti + 3] * w;
            }
            const di = dstRow + xOff;
            const outA = clampRange(a, 0, 1);
            const alphaByte = clamp(Math.round(outA * 255));
            if (alphaByte === 0) {
                data[di] = 0;
                data[di + 1] = 0;
                data[di + 2] = 0;
                data[di + 3] = 0;
            } else {
                const invA = 1 / outA;
                data[di] = clamp(Math.round(r * invA));
                data[di + 1] = clamp(Math.round(g * invA));
                data[di + 2] = clamp(Math.round(b * invA));
                data[di + 3] = alphaByte;
            }
        }
    }
    return { width: dstW, height: dstH, data };
}

export function applyRotate(image, angle = 0) {
    const a = finiteNum(angle, 0);
    const deg = ((a % 360) + 360) % 360;
    if (deg === 0) return image;

    const { width: srcW, height: srcH, data: src } = image;

    if (deg === 90 || deg === 270) {
        const dstW = srcH;
        const dstH = srcW;
        const data = new Uint8ClampedArray(dstW * dstH * 4);
        for (let y = 0; y < srcH; y++) {
            for (let x = 0; x < srcW; x++) {
                const si = (y * srcW + x) * 4;
                const dx = deg === 90 ? srcH - 1 - y : y;
                const dy = deg === 90 ? x : srcW - 1 - x;
                const di = (dy * dstW + dx) * 4;
                data[di] = src[si];
                data[di + 1] = src[si + 1];
                data[di + 2] = src[si + 2];
                data[di + 3] = src[si + 3];
            }
        }
        return { width: dstW, height: dstH, data };
    }

    if (deg === 180) {
        const data = new Uint8ClampedArray(src.length);
        for (let y = 0; y < srcH; y++) {
            for (let x = 0; x < srcW; x++) {
                const si = (y * srcW + x) * 4;
                const di = ((srcH - 1 - y) * srcW + (srcW - 1 - x)) * 4;
                data[di] = src[si];
                data[di + 1] = src[si + 1];
                data[di + 2] = src[si + 2];
                data[di + 3] = src[si + 3];
            }
        }
        return { width: srcW, height: srcH, data };
    }

    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dstW = Math.max(1, Math.round(Math.abs(srcW * cos) + Math.abs(srcH * sin)));
    const dstH = Math.max(1, Math.round(Math.abs(srcW * sin) + Math.abs(srcH * cos)));
    const data = new Uint8ClampedArray(dstW * dstH * 4);

    const cx = srcW / 2;
    const cy = srcH / 2;
    const dcx = dstW / 2;
    const dcy = dstH / 2;

    for (let y = 0; y < dstH; y++) {
        for (let x = 0; x < dstW; x++) {
            const dx = x - dcx;
            const dy = y - dcy;
            const sx = Math.round(dx * cos + dy * sin + cx);
            const sy = Math.round(-dx * sin + dy * cos + cy);
            if (sx >= 0 && sx < srcW && sy >= 0 && sy < srcH) {
                const si = (sy * srcW + sx) * 4;
                const di = (y * dstW + x) * 4;
                data[di] = src[si];
                data[di + 1] = src[si + 1];
                data[di + 2] = src[si + 2];
                data[di + 3] = src[si + 3];
            }
        }
    }
    return { width: dstW, height: dstH, data };
}
