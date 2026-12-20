import { clamp, clampRange, finiteNum } from "./math.js";

export function blurAxis(src, dst, lines, lineLen, step, lineStride, r, channels) {
    const inv = 1 / (2 * r + 1);
    const acc = new Float32Array(channels);

    for (let l = 0; l < lines; l++) {
        const base = l * lineStride;
        for (let c = 0; c < channels; c++) {
            acc[c] = src[base + c] * (r + 1);
        }
        for (let k = 1; k <= r; k++) {
            const idx = base + Math.min(lineLen - 1, k) * step;
            for (let c = 0; c < channels; c++) {
                acc[c] += src[idx + c];
            }
        }
        for (let i = 0; i < lineLen; i++) {
            const di = base + i * step;
            for (let c = 0; c < channels; c++) {
                dst[di + c] = acc[c] * inv;
            }
            const addIdx = base + Math.min(lineLen - 1, i + r + 1) * step;
            const subIdx = base + Math.max(0, i - r) * step;
            for (let c = 0; c < channels; c++) {
                acc[c] += src[addIdx + c] - src[subIdx + c];
            }
        }
    }
}

export function boxBlur(src, width, height, r, channels, passes = 2) {
    const buf = new Float32Array(src);
    const tmp = new Float32Array(src.length);
    for (let pass = 0; pass < passes; pass++) {
        blurAxis(buf, tmp, height, width, channels, width * channels, r, channels);
        blurAxis(tmp, buf, width, height, width * channels, channels, r, channels);
    }
    return buf;
}

export function applyBlur(image, radius = 5) {
    const r = Math.max(0, Math.round(finiteNum(radius, 5)));
    if (r === 0) return image;

    const { width, height, data: src } = image;
    const buf = boxBlur(src, width, height, r, 4);
    const data = new Uint8ClampedArray(src.length);
    for (let i = 0; i < buf.length; i++) {
        data[i] = clamp(Math.round(buf[i]));
    }
    return { width, height, data };
}

export function applyDetail(image, tex = 0, clar = 0) {
    const texVal = finiteNum(tex, 0);
    const clarVal = finiteNum(clar, 0);
    if (texVal === 0 && clarVal === 0) return image;

    const { width, height, data: src } = image;
    const count = width * height;
    const lum = new Float32Array(count);
    for (let p = 0, i = 0; p < count; p++, i += 4) {
        lum[p] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    }

    const blurTex = texVal !== 0 ? boxBlur(lum, width, height, 3, 1) : null;
    const blurClar = clarVal !== 0 ? boxBlur(lum, width, height, 24, 1) : null;
    const texF = (texVal / 100) * 0.8;
    const clarF = (clarVal / 100) * 0.7;

    const data = new Uint8ClampedArray(src.length);
    for (let p = 0, i = 0; p < count; p++, i += 4) {
        const l = lum[p];
        let delta = 0;
        if (blurTex) delta += texF * (l - blurTex[p]);
        if (blurClar) {
            const norm = clampRange(l / 255, 0, 1);
            const midW = 4 * norm * (1 - norm);
            delta += clarF * midW * (l - blurClar[p]);
        }

        data[i] = clamp(src[i] + delta);
        data[i + 1] = clamp(src[i + 1] + delta);
        data[i + 2] = clamp(src[i + 2] + delta);
        data[i + 3] = src[i + 3];
    }
    return { width, height, data };
}
