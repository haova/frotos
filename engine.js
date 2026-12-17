function parseRatio(ratio) {
    if (typeof ratio === "number") return ratio;
    if (typeof ratio === "string") {
        const parts = ratio.split(/[:/]/);
        if (parts.length === 2) {
            const w = Number(parts[0]);
            const h = Number(parts[1]);
            if (w > 0 && h > 0) return w / h;
        }
        const num = Number(ratio);
        return Number.isNaN(num) ? 0 : num;
    }
    return 0;
}

function applyCrop(image, x = 0, y = 0, width = 100, height = 100, ratio) {
    const { width: srcW, height: srcH, data: src } = image;
    const sx = Math.max(0, Math.round((x / 100) * srcW));
    const sy = Math.max(0, Math.round((y / 100) * srcH));
    const maxW = srcW - sx;
    const maxH = srcH - sy;

    let sw = Math.max(1, Math.min(maxW, Math.round((width / 100) * srcW)));
    let sh = Math.max(1, Math.min(maxH, Math.round((height / 100) * srcH)));

    const r = parseRatio(ratio);
    if (r > 0) {
        sh = Math.round(sw / r);
        if (sh > maxH) {
            sh = maxH;
            sw = Math.round(sh * r);
        }
        sw = Math.max(1, Math.min(maxW, sw));
        sh = Math.max(1, Math.min(maxH, sh));
    }

    const data = new Uint8ClampedArray(sw * sh * 4);
    for (let row = 0; row < sh; row++) {
        const srcStart = ((sy + row) * srcW + sx) * 4;
        const dstStart = row * sw * 4;
        data.set(src.subarray(srcStart, srcStart + sw * 4), dstStart);
    }
    return { width: sw, height: sh, data };
}

function applyScale(image, value = 100) {
    const factor = value / 100;
    if (factor === 1) return image;

    const { width: srcW, height: srcH, data: src } = image;
    const dstW = Math.max(1, Math.round(srcW * factor));
    const dstH = Math.max(1, Math.round(srcH * factor));
    const data = new Uint8ClampedArray(dstW * dstH * 4);

    for (let y = 0; y < dstH; y++) {
        const sy = Math.min(srcH - 1, Math.floor(y / factor));
        for (let x = 0; x < dstW; x++) {
            const sx = Math.min(srcW - 1, Math.floor(x / factor));
            const si = (sy * srcW + sx) * 4;
            const di = (y * dstW + x) * 4;
            data[di] = src[si];
            data[di + 1] = src[si + 1];
            data[di + 2] = src[si + 2];
            data[di + 3] = src[si + 3];
        }
    }
    return { width: dstW, height: dstH, data };
}

function clamp(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clampRange(v, min, max) {
    return v < min ? min : v > max ? max : v;
}

function findPercentile(hist, total, pct) {
    const target = total * pct;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc >= target) return i;
    }
    return 255;
}

function applyAuto(image, strength = 100) {
    const s = clampRange(strength, 0, 100) / 100;
    if (s === 0) return image;

    const { width, height, data: src } = image;
    const histL = new Uint32Array(256);
    let wbSumR = 0;
    let wbSumG = 0;
    let wbSumB = 0;
    let wbCount = 0;
    let count = 0;

    for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const r = src[i];
        const g = src[i + 1];
        const b = src[i + 2];
        histL[Math.round(0.299 * r + 0.587 * g + 0.114 * b)]++;
        count++;

        // Skip clipped pixels for WB estimation
        if (r > 8 && r < 247 && g > 8 && g < 247 && b > 8 && b < 247) {
            wbSumR += r;
            wbSumG += g;
            wbSumB += b;
            wbCount++;
        }
    }

    if (count === 0) return image;

    let wbR = 1;
    let wbG = 1;
    let wbB = 1;
    if (wbCount > 0) {
        const avgR = wbSumR / wbCount;
        const avgG = wbSumG / wbCount;
        const avgB = wbSumB / wbCount;
        const avg = (avgR + avgG + avgB) / 3;
        wbR = clampRange(1 + 0.6 * (avg / Math.max(1, avgR) - 1), 0.85, 1.2);
        wbG = clampRange(1 + 0.6 * (avg / Math.max(1, avgG) - 1), 0.85, 1.2);
        wbB = clampRange(1 + 0.6 * (avg / Math.max(1, avgB) - 1), 0.85, 1.2);
    }

    const lowL = findPercentile(histL, count, 0.001);
    const highL = findPercentile(histL, count, 0.999);
    const midL = findPercentile(histL, count, 0.5);

    const blackPt = lowL > 8 ? lowL - 4 : 0;
    const whitePt = highL < 247 ? highL + 4 : 255;
    const span = Math.max(1, whitePt - blackPt);
    const toneScale = 255 / span;

    const midNorm = clampRange((midL - blackPt) / span, 0.05, 0.95);
    const rawGamma = midNorm >= 0.42 && midNorm <= 0.58 ? 1 : Math.log(0.5) / Math.log(midNorm);
    const gamma = clampRange(rawGamma, 0.85, 1.2);
    const useGamma = Math.abs(gamma - 1) > 0.01;
    const useDither = toneScale > 1.02 || useGamma;

    const data = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
        const sr = src[i];
        const sg = src[i + 1];
        const sb = src[i + 2];

        // Keep highlights neutral
        const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        const hlFade = lum > 220 ? Math.max(0, 1 - (lum - 220) / 35) : 1;
        const effR = 1 + (wbR - 1) * hlFade;
        const effG = 1 + (wbG - 1) * hlFade;
        const effB = 1 + (wbB - 1) * hlFade;

        let r = (sr * effR - blackPt) * toneScale;
        let g = (sg * effG - blackPt) * toneScale;
        let b = (sb * effB - blackPt) * toneScale;

        if (useGamma) {
            r = 255 * Math.pow(clamp(r) / 255, gamma);
            g = 255 * Math.pow(clamp(g) / 255, gamma);
            b = 255 * Math.pow(clamp(b) / 255, gamma);
        }

        if (useDither) {
            const d = (((Math.sin(i * 12.9898) * 43758.5453) % 1) + 1) % 1 - 0.5;
            r += d;
            g += d;
            b += d;
        }

        data[i] = clamp(sr + (clamp(r) - sr) * s);
        data[i + 1] = clamp(sg + (clamp(g) - sg) * s);
        data[i + 2] = clamp(sb + (clamp(b) - sb) * s);
        data[i + 3] = src[i + 3];
    }

    return { width, height, data };
}

function applyAdjust(
    image,
    exp = 100,
    con = 100,
    sat = 100,
    temp = 0,
    tint = 0,
    hl = 0,
    sh = 0,
    wh = 0,
    bl = 0,
    vib = 0
) {
    const { width, height, data: src } = image;
    const data = new Uint8ClampedArray(src.length);

    const expF = exp / 100;
    const conF = con / 100;
    const satF = sat / 100;

    for (let i = 0; i < src.length; i += 4) {
        // 1. White Balance (Temperature & Tint)
        let r = src[i] + temp * 0.5;
        let g = src[i + 1] + tint * 0.5;
        let b = src[i + 2] - temp * 0.5;

        // 2. Exposure (linear)
        r *= expF;
        g *= expF;
        b *= expF;

        // 3. Contrast (tone)
        r = (r - 128) * conF + 128;
        g = (g - 128) * conF + 128;
        b = (b - 128) * conF + 128;

        // 4. Highlights, Shadows, Whites, Blacks
        const lum = Math.max(0, Math.min(1, (0.299 * r + 0.587 * g + 0.114 * b) / 255));
        const hlD = hl * 0.6 * (lum * lum);
        const shD = sh * 0.6 * ((1 - lum) * (1 - lum));
        const wbD = wh * 0.4 * lum + bl * 0.4 * (1 - lum);
        const toneDelta = hlD + shD + wbD;
        r += toneDelta;
        g += toneDelta;
        b += toneDelta;

        // 5. Vibrance
        if (vib !== 0) {
            const maxC = Math.max(r, g, b);
            const minC = Math.min(r, g, b);
            const satLevel = Math.max(0, Math.min(1, (maxC - minC) / 255));
            const vibF = 1 + (vib / 100) * (1 - satLevel);
            const vGray = 0.299 * r + 0.587 * g + 0.114 * b;
            r = vGray + (r - vGray) * vibF;
            g = vGray + (g - vGray) * vibF;
            b = vGray + (b - vGray) * vibF;
        }

        // 6. Saturation
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray + (r - gray) * satF;
        g = gray + (g - gray) * satF;
        b = gray + (b - gray) * satF;

        // 7. Clamp to 8-bit at the end
        data[i] = clamp(r);
        data[i + 1] = clamp(g);
        data[i + 2] = clamp(b);
        data[i + 3] = src[i + 3];
    }

    return { width, height, data };
}

function applyRotate(image, angle = 0) {
    const deg = ((angle % 360) + 360) % 360;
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

function blurAxis(src, dst, lines, lineLen, step, lineStride, r, channels) {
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

function boxBlur(src, width, height, r, channels, passes = 2) {
    const buf = new Float32Array(src);
    const tmp = new Float32Array(src.length);
    for (let pass = 0; pass < passes; pass++) {
        blurAxis(buf, tmp, height, width, channels, width * channels, r, channels);
        blurAxis(tmp, buf, width, height, width * channels, channels, r, channels);
    }
    return buf;
}

function applyBlur(image, radius = 5) {
    const r = Math.max(0, Math.round(radius));
    if (r === 0) return image;

    const { width, height, data: src } = image;
    const buf = boxBlur(src, width, height, r, 4);
    const data = new Uint8ClampedArray(src.length);
    for (let i = 0; i < buf.length; i++) {
        data[i] = clamp(Math.round(buf[i]));
    }
    return { width, height, data };
}

function applyDetail(image, tex = 0, clar = 0) {
    if (tex === 0 && clar === 0) return image;

    const { width, height, data: src } = image;
    const count = width * height;
    const lum = new Float32Array(count);
    for (let p = 0, i = 0; p < count; p++, i += 4) {
        lum[p] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    }

    const blurTex = tex !== 0 ? boxBlur(lum, width, height, 3, 1) : null;
    const blurClar = clar !== 0 ? boxBlur(lum, width, height, 24, 1) : null;
    const texF = (tex / 100) * 0.8;
    const clarF = (clar / 100) * 0.7;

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

export function apply(image, effects = []) {
    let current = image;
    for (const effect of effects) {
        switch (effect.type) {
            case "crop":
                current = applyCrop(current, effect.x, effect.y, effect.width, effect.height, effect.ratio);
                break;
            case "scale":
                current = applyScale(current, effect.value);
                break;
            case "rotate":
                current = applyRotate(current, effect.angle);
                break;
            case "auto":
                current = applyAuto(current, effect.strength);
                break;
            case "blur":
                current = applyBlur(current, effect.radius);
                break;
            case "detail":
                current = applyDetail(current, effect.tex, effect.clar);
                break;
            case "adjust":
                current = applyAdjust(
                    current,
                    effect.exp,
                    effect.con,
                    effect.sat,
                    effect.temp,
                    effect.tint,
                    effect.hl,
                    effect.sh,
                    effect.wh,
                    effect.bl,
                    effect.vib
                );
                break;
        }
    }
    return current;
}

const isWorker =
    (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) ||
    (typeof Bun !== "undefined" && !Bun.isMainThread);

if (isWorker) {
    self.onmessage = (e) => {
        const { image, effects } = e.data;
        const result = apply(image, effects);
        self.postMessage(result, [result.data.buffer]);
    };
}
