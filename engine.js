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
        wbR = clampRange(1 + 0.75 * (avg / Math.max(1, avgR) - 1), 0.65, 1.5);
        wbG = clampRange(1 + 0.75 * (avg / Math.max(1, avgG) - 1), 0.65, 1.5);
        wbB = clampRange(1 + 0.75 * (avg / Math.max(1, avgB) - 1), 0.65, 1.5);
    }

    for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const sr = src[i];
        const sg = src[i + 1];
        const sb = src[i + 2];
        const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        const hlFade = lum > 220 ? Math.max(0, 1 - (lum - 220) / 35) : 1;
        const wr = sr * (1 + (wbR - 1) * hlFade);
        const wg = sg * (1 + (wbG - 1) * hlFade);
        const wb = sb * (1 + (wbB - 1) * hlFade);
        const wL = 0.299 * wr + 0.587 * wg + 0.114 * wb;
        histL[clamp(Math.round(wL))]++;
    }

    const lowL = findPercentile(histL, count, 0.001);
    const highL = findPercentile(histL, count, 0.999);
    const midL = findPercentile(histL, count, 0.5);

    const blackPt = lowL > 8 ? lowL - 4 : 0;
    const whitePt = highL < 247 ? highL + 4 : 255;
    const span = Math.max(1, whitePt - blackPt);
    const toneScale = 255 / span;
    const chromaScale = clampRange(1 + (toneScale - 1) * 0.15, 1, 1.35);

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
        const wr = sr * (1 + (wbR - 1) * hlFade);
        const wg = sg * (1 + (wbG - 1) * hlFade);
        const wb = sb * (1 + (wbB - 1) * hlFade);
        const wL = 0.299 * wr + 0.587 * wg + 0.114 * wb;

        let targetL = clamp((wL - blackPt) * toneScale);
        if (useGamma) {
            targetL = 255 * Math.pow(targetL / 255, gamma);
        }

        const edgeFade = Math.min(1, targetL / 24, (255 - targetL) / 24);
        const effChroma = 1 + (chromaScale - 1) * edgeFade;
        let r = targetL + (wr - wL) * effChroma;
        let g = targetL + (wg - wL) * effChroma;
        let b = targetL + (wb - wL) * effChroma;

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

const POP4 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

export function hammingDistance(hashA, hashB) {
    if (typeof hashA !== "string" || typeof hashB !== "string") return 64;
    const len = Math.max(hashA.length, hashB.length);
    let dist = 0;
    for (let i = 0; i < len; i++) {
        const a = i < hashA.length ? parseInt(hashA[i], 16) : 0;
        const b = i < hashB.length ? parseInt(hashB[i], 16) : 0;
        dist += POP4[((Number.isNaN(a) ? 0 : a) ^ (Number.isNaN(b) ? 0 : b)) & 0xf];
    }
    return dist;
}

function round1(v) {
    return Math.round(v * 10) / 10;
}

function round2(v) {
    return Math.round(v * 100) / 100;
}

function round4(v) {
    return Math.round(v * 10000) / 10000;
}

function downsampleRGBLuma(image, maxDim = 512) {
    const { width: srcW, height: srcH, data: src } = image;
    const maxSrc = Math.max(srcW, srcH);
    if (srcW <= 0 || srcH <= 0 || maxDim <= 0) {
        return {
            width: 0,
            height: 0,
            r: new Float32Array(0),
            g: new Float32Array(0),
            b: new Float32Array(0),
            luma: new Float32Array(0),
            valid: new Uint8Array(0),
            validCount: 0,
        };
    }

    if (maxSrc <= maxDim) {
        const total = srcW * srcH;
        const r = new Float32Array(total);
        const g = new Float32Array(total);
        const b = new Float32Array(total);
        const luma = new Float32Array(total);
        const valid = new Uint8Array(total);
        let validCount = 0;
        for (let p = 0, i = 0; p < total; p++, i += 4) {
            if (src[i + 3] === 0) continue;
            const cr = src[i];
            const cg = src[i + 1];
            const cb = src[i + 2];
            r[p] = cr;
            g[p] = cg;
            b[p] = cb;
            luma[p] = 0.299 * cr + 0.587 * cg + 0.114 * cb;
            valid[p] = 1;
            validCount++;
        }
        return { width: srcW, height: srcH, r, g, b, luma, valid, validCount };
    }

    const scale = maxDim / maxSrc;
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    const total = dstW * dstH;
    const r = new Float32Array(total);
    const g = new Float32Array(total);
    const b = new Float32Array(total);
    const luma = new Float32Array(total);
    const valid = new Uint8Array(total);
    let validCount = 0;

    const xRatio = srcW / dstW;
    const yRatio = srcH / dstH;

    for (let dy = 0; dy < dstH; dy++) {
        const syStart = dy * yRatio;
        const syEnd = (dy + 1) * yRatio;
        const iy0 = Math.floor(syStart);
        const iy1 = Math.min(srcH, Math.ceil(syEnd));

        for (let dx = 0; dx < dstW; dx++) {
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
                    const si = (rowOff + sx) * 4;
                    if (src[si + 3] === 0) continue;
                    const wx = Math.min(sx + 1, sxEnd) - Math.max(sx, sxStart);
                    const w = wx * wy;
                    sumR += src[si] * w;
                    sumG += src[si + 1] * w;
                    sumB += src[si + 2] * w;
                    sumW += w;
                }
            }

            const di = dy * dstW + dx;
            if (sumW > 0) {
                const cr = sumR / sumW;
                const cg = sumG / sumW;
                const cb = sumB / sumW;
                r[di] = cr;
                g[di] = cg;
                b[di] = cb;
                luma[di] = 0.299 * cr + 0.587 * cg + 0.114 * cb;
                valid[di] = 1;
                validCount++;
            }
        }
    }

    return { width: dstW, height: dstH, r, g, b, luma, valid, validCount };
}

function downsampleLumaToGrid(luma, valid, srcW, srcH, dstW, dstH) {
    const out = new Float32Array(dstW * dstH);
    if (srcW <= 0 || srcH <= 0) return out;
    const xRatio = srcW / dstW;
    const yRatio = srcH / dstH;

    for (let dy = 0; dy < dstH; dy++) {
        const syStart = dy * yRatio;
        const syEnd = (dy + 1) * yRatio;
        const iy0 = Math.floor(syStart);
        const iy1 = Math.min(srcH, Math.ceil(syEnd));

        for (let dx = 0; dx < dstW; dx++) {
            const sxStart = dx * xRatio;
            const sxEnd = (dx + 1) * xRatio;
            const ix0 = Math.floor(sxStart);
            const ix1 = Math.min(srcW, Math.ceil(sxEnd));

            let sum = 0;
            let sumW = 0;
            for (let sy = iy0; sy < iy1; sy++) {
                const wy = Math.min(sy + 1, syEnd) - Math.max(sy, syStart);
                const rowOff = sy * srcW;
                for (let sx = ix0; sx < ix1; sx++) {
                    const p = rowOff + sx;
                    if (valid[p] === 0) continue;
                    const wx = Math.min(sx + 1, sxEnd) - Math.max(sx, sxStart);
                    const w = wx * wy;
                    sum += luma[p] * w;
                    sumW += w;
                }
            }
            out[dy * dstW + dx] = sumW > 0 ? sum / sumW : 0;
        }
    }
    return out;
}

function computeDHash(luma, valid, w, h) {
    const grid = downsampleLumaToGrid(luma, valid, w, h, 9, 8);
    let hex = "";
    let nibble = 0;
    let bitCount = 0;
    for (let y = 0; y < 8; y++) {
        const row = y * 9;
        for (let x = 0; x < 8; x++) {
            nibble = (nibble << 1) | (grid[row + x] > grid[row + x + 1] ? 1 : 0);
            bitCount++;
            if (bitCount === 4) {
                hex += nibble.toString(16);
                nibble = 0;
                bitCount = 0;
            }
        }
    }
    return hex;
}

function toSharpnessScore(rms) {
    if (!Number.isFinite(rms) || rms <= 0) return 0;
    return clampRange(round1(100 * (1 - Math.exp(-rms / 18))), 0, 100);
}

function estimateNoise(image) {
    const { width, height, data: src } = image;
    if (width < 3 || height < 3) return { sigma: 0, noisy: false };

    const patchSize = 96;
    const blockSize = 16;
    const patches = [];

    if (width < patchSize || height < patchSize) {
        patches.push({ x0: 0, y0: 0, w: width, h: height });
    } else {
        const centers = [
            [0.5, 0.5],
            [1 / 3, 1 / 3],
            [2 / 3, 1 / 3],
            [1 / 3, 2 / 3],
            [2 / 3, 2 / 3],
        ];
        const half = Math.floor(patchSize / 2);
        for (const [cx, cy] of centers) {
            const x0 = clampRange(Math.round(cx * width) - half, 0, width - patchSize);
            const y0 = clampRange(Math.round(cy * height) - half, 0, height - patchSize);
            patches.push({ x0, y0, w: patchSize, h: patchSize });
        }
    }

    const lumAt = (x, y) => {
        const i = (y * width + x) * 4;
        return 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    };

    const subSigmas = [];
    const factor = Math.sqrt(Math.PI / 2) / 6;

    for (const p of patches) {
        const stepX = p.w >= blockSize ? blockSize : p.w;
        const stepY = p.h >= blockSize ? blockSize : p.h;
        for (let by = p.y0; by + stepY <= p.y0 + p.h; by += stepY) {
            for (let bx = p.x0; bx + stepX <= p.x0 + p.w; bx += stepX) {
                const xStart = bx + 1;
                const xEnd = bx + stepX - 1;
                const yStart = by + 1;
                const yEnd = by + stepY - 1;
                if (xEnd <= xStart || yEnd <= yStart) continue;

                let sumAbs = 0;
                let n = 0;
                for (let y = yStart; y < yEnd; y++) {
                    for (let x = xStart; x < xEnd; x++) {
                        let opaque = true;
                        for (let oy = -1; oy <= 1 && opaque; oy++) {
                            const rowOff = (y + oy) * width;
                            for (let ox = -1; ox <= 1; ox++) {
                                if (src[(rowOff + x + ox) * 4 + 3] === 0) {
                                    opaque = false;
                                    break;
                                }
                            }
                        }
                        if (!opaque) continue;

                        const conv =
                            lumAt(x - 1, y - 1) -
                            2 * lumAt(x, y - 1) +
                            lumAt(x + 1, y - 1) -
                            2 * lumAt(x - 1, y) +
                            4 * lumAt(x, y) -
                            2 * lumAt(x + 1, y) +
                            lumAt(x - 1, y + 1) -
                            2 * lumAt(x, y + 1) +
                            lumAt(x + 1, y + 1);
                        sumAbs += Math.abs(conv);
                        n++;
                    }
                }
                if (n > 0) {
                    subSigmas.push((sumAbs / n) * factor);
                }
            }
        }
    }

    if (subSigmas.length === 0) return { sigma: 0, noisy: false };
    subSigmas.sort((a, b) => a - b);
    const idx = Math.floor((subSigmas.length - 1) * 0.25);
    const sigma = round2(subSigmas[idx]);
    return { sigma, noisy: sigma > 8 };
}

function medianOf(values) {
    if (values.length === 0) return 0;
    const sorted = Array.from(values).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function smoothLumaForTilt(luma, valid, w, h, radius = 3, passes = 2) {
    const r = Math.max(1, Math.min(radius, Math.floor((Math.min(w, h) - 1) / 2)));
    let src = luma;
    let tmp = new Float32Array(w * h);
    let dst = new Float32Array(w * h);

    for (let pass = 0; pass < passes; pass++) {
        // Horizontal pass
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
                const p = row + x;
                if (valid[p] === 0) {
                    tmp[p] = src[p];
                    continue;
                }
                const x0 = Math.max(0, x - r);
                const x1 = Math.min(w - 1, x + r);
                let sum = 0;
                let cnt = 0;
                for (let xx = x0; xx <= x1; xx++) {
                    const idx = row + xx;
                    if (valid[idx]) {
                        sum += src[idx];
                        cnt++;
                    }
                }
                tmp[p] = cnt > 0 ? sum / cnt : src[p];
            }
        }
        // Vertical pass
        for (let y = 0; y < h; y++) {
            const y0 = Math.max(0, y - r);
            const y1 = Math.min(h - 1, y + r);
            for (let x = 0; x < w; x++) {
                const p = y * w + x;
                if (valid[p] === 0) {
                    dst[p] = tmp[p];
                    continue;
                }
                let sum = 0;
                let cnt = 0;
                for (let yy = y0; yy <= y1; yy++) {
                    const idx = yy * w + x;
                    if (valid[idx]) {
                        sum += tmp[idx];
                        cnt++;
                    }
                }
                dst[p] = cnt > 0 ? sum / cnt : tmp[p];
            }
        }
        src = dst;
        if (pass + 1 < passes) dst = new Float32Array(w * h);
    }

    return dst;
}

export function analyze(image, options = {}) {
    const maxDim = options.maxDim ?? 512;
    const { width, height } = image;

    const ds = downsampleRGBLuma(image, maxDim);
    const { width: w, height: h, r, g, b, luma, valid, validCount } = ds;

    if (validCount === 0) {
        return {
            width,
            height,
            sharpness: { global: 0, focusPeak: 0, focusPoint: { x: 0.5, y: 0.5 }, blurry: true },
            exposure: {
                mean: 0,
                median: 0,
                contrast: 0,
                range: 0,
                clippedHi: 0,
                clippedLo: 0,
                saturation: 0,
                status: "underexposed",
            },
            noise: { sigma: 0, noisy: false },
            composition: { thirdsScore: 0, balance: 1, tiltDeg: 0, edgeClip: false, center: { x: 0.5, y: 0.5 } },
            dhash: "0000000000000000",
            score: 0,
        };
    }

    const histL = new Uint32Array(256);
    let sumL = 0;
    let sumL2 = 0;
    let sumSat = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let hiCount = 0;
    let loCount = 0;
    const total = w * h;

    for (let i = 0; i < total; i++) {
        if (valid[i] === 0) continue;
        const lum = luma[i];
        const cr = r[i];
        const cg = g[i];
        const cb = b[i];
        histL[Math.min(255, Math.max(0, Math.round(lum)))]++;
        sumL += lum;
        sumL2 += lum * lum;
        const maxC = Math.max(cr, cg, cb);
        const minC = Math.min(cr, cg, cb);
        sumSat += (maxC - minC) / 255;
        sumR += cr;
        sumG += cg;
        sumB += cb;
        if (lum >= 250) hiCount++;
        if (lum <= 5) loCount++;
    }

    const meanL = sumL / validCount;
    const meanR = sumR / validCount;
    const meanG = sumG / validCount;
    const meanB = sumB / validCount;
    const variance = Math.max(0, sumL2 / validCount - meanL * meanL);
    const contrast = Math.sqrt(variance);
    const clippedHi = hiCount / validCount;
    const clippedLo = loCount / validCount;
    const saturation = sumSat / validCount;
    const medianL = findPercentile(histL, validCount, 0.5);
    const range = findPercentile(histL, validCount, 0.98) - findPercentile(histL, validCount, 0.02);

    let status = "good";
    if (meanL < 55 || clippedLo > 0.25) status = "underexposed";
    else if (meanL > 205 || clippedHi > 0.15) status = "overexposed";
    else if (range < 90) status = "low-contrast";

    const exposure = {
        mean: round1(meanL),
        median: round1(medianL),
        contrast: round1(contrast),
        range: round1(range),
        clippedHi: round4(clippedHi),
        clippedLo: round4(clippedLo),
        saturation: round4(saturation),
        status,
    };

    const TILE_N = 5;
    const tileSum = new Float64Array(TILE_N * TILE_N);
    const tileCnt = new Uint32Array(TILE_N * TILE_N);
    let sumLapSq = 0;
    let lapCount = 0;

    if (w >= 3 && h >= 3) {
        for (let y = 1; y < h - 1; y++) {
            const row = y * w;
            const ty = Math.min(TILE_N - 1, Math.floor((y * TILE_N) / h));
            for (let x = 1; x < w - 1; x++) {
                const p = row + x;
                if (
                    valid[p] === 0 ||
                    valid[p - 1] === 0 ||
                    valid[p + 1] === 0 ||
                    valid[p - w] === 0 ||
                    valid[p + w] === 0
                ) {
                    continue;
                }
                const lap = luma[p - w] + luma[p + w] + luma[p - 1] + luma[p + 1] - 4 * luma[p];
                const lapSq = lap * lap;
                sumLapSq += lapSq;
                lapCount++;
                const tx = Math.min(TILE_N - 1, Math.floor((x * TILE_N) / w));
                const ti = ty * TILE_N + tx;
                tileSum[ti] += lapSq;
                tileCnt[ti]++;
            }
        }
    }

    const globalSharp = lapCount > 0 ? toSharpnessScore(Math.sqrt(sumLapSq / lapCount)) : 0;
    const activeTiles = [];
    for (let t = 0; t < TILE_N * TILE_N; t++) {
        if (tileCnt[t] > 0) {
            activeTiles.push({ idx: t, meanSq: tileSum[t] / tileCnt[t] });
        }
    }
    activeTiles.sort((a, b) => b.meanSq - a.meanSq);
    const topK = Math.max(1, Math.ceil(activeTiles.length * 0.2));
    let focusPeak = 0;
    let focusPoint = { x: 0.5, y: 0.5 };
    if (activeTiles.length > 0) {
        let topSum = 0;
        for (let i = 0; i < topK; i++) topSum += activeTiles[i].meanSq;
        focusPeak = toSharpnessScore(Math.sqrt(topSum / topK));
        const bestIdx = activeTiles[0].idx;
        const bestX = bestIdx % TILE_N;
        const bestY = Math.floor(bestIdx / TILE_N);
        focusPoint = { x: round2((bestX + 0.5) / TILE_N), y: round2((bestY + 0.5) / TILE_N) };
    }
    const sharpness = {
        global: globalSharp,
        focusPeak,
        focusPoint,
        blurry: focusPeak < 25,
    };

    const noise = estimateNoise(image);

    const GRID = 15;
    const salSum = new Float64Array(GRID * GRID);
    const salCnt = new Uint32Array(GRID * GRID);
    const lumSum = new Float64Array(GRID * GRID);
    const lumCnt = new Uint32Array(GRID * GRID);

    const BINS = 61;
    const angleHist = new Float64Array(BINS);
    let strongWeight = 0;
    let strongCount = 0;
    const tiltLuma = w >= 5 && h >= 5 ? smoothLumaForTilt(luma, valid, w, h, 3, 2) : luma;

    for (let y = 0; y < h; y++) {
        const gyCell = Math.min(GRID - 1, Math.floor((y * GRID) / h));
        const row = y * w;
        for (let x = 0; x < w; x++) {
            const p = row + x;
            if (valid[p] === 0) continue;
            const gxCell = Math.min(GRID - 1, Math.floor((x * GRID) / w));
            const cell = gyCell * GRID + gxCell;
            lumSum[cell] += luma[p];
            lumCnt[cell]++;

            const colorDev = (Math.abs(r[p] - meanR) + Math.abs(g[p] - meanG) + Math.abs(b[p] - meanB)) / 3;
            let gradMag = 0;

            if (w >= 3 && h >= 3 && x > 0 && x < w - 1 && y > 0 && y < h - 1) {
                const tl = p - w - 1;
                const tc = p - w;
                const tr = p - w + 1;
                const ml = p - 1;
                const mr = p + 1;
                const bl = p + w - 1;
                const bc = p + w;
                const br = p + w + 1;
                if (
                    valid[tl] &&
                    valid[tc] &&
                    valid[tr] &&
                    valid[ml] &&
                    valid[mr] &&
                    valid[bl] &&
                    valid[bc] &&
                    valid[br]
                ) {
                    const gx =
                        -luma[tl] + luma[tr] - 2 * luma[ml] + 2 * luma[mr] - luma[bl] + luma[br];
                    const gy =
                        -luma[tl] - 2 * luma[tc] - luma[tr] + luma[bl] + 2 * luma[bc] + luma[br];
                    gradMag = Math.hypot(gx, gy);

                    if (w >= 5 && h >= 5 && x >= 2 && x < w - 2 && y >= 2 && y < h - 2) {
                        const tiltGx =
                            -tiltLuma[tl] +
                            tiltLuma[tr] -
                            2 * tiltLuma[ml] +
                            2 * tiltLuma[mr] -
                            tiltLuma[bl] +
                            tiltLuma[br];
                        const tiltGy =
                            -tiltLuma[tl] -
                            2 * tiltLuma[tc] -
                            tiltLuma[tr] +
                            tiltLuma[bl] +
                            2 * tiltLuma[bc] +
                            tiltLuma[br];
                        const tiltMag = Math.hypot(tiltGx, tiltGy);

                        if (tiltMag > 25) {
                            let deg = (Math.atan2(tiltGy, tiltGx) * 180) / Math.PI;
                            while (deg <= -45) deg += 90;
                            while (deg > 45) deg -= 90;
                            strongWeight += tiltMag;
                            strongCount++;
                            if (deg >= -15 && deg <= 15) {
                                const bin = clampRange(Math.round((deg + 15) * 2), 0, BINS - 1);
                                angleHist[bin] += tiltMag;
                            }
                        }
                    }
                }
            }

            salSum[cell] += gradMag + colorDev;
            salCnt[cell]++;
        }
    }

    const salAvg = new Float64Array(GRID * GRID);
    const activeSal = [];
    for (let i = 0; i < GRID * GRID; i++) {
        if (salCnt[i] > 0) {
            const v = salSum[i] / salCnt[i];
            salAvg[i] = v;
            activeSal.push(v);
        }
    }
    const salMed = medianOf(activeSal);

    let totalSal = 0;
    let borderSal = 0;
    let wxSum = 0;
    let wySum = 0;
    let leftWeight = 0;
    let rightWeight = 0;
    const midCol = (GRID - 1) / 2;

    for (let gyCell = 0; gyCell < GRID; gyCell++) {
        for (let gxCell = 0; gxCell < GRID; gxCell++) {
            const cell = gyCell * GRID + gxCell;
            if (salCnt[cell] === 0) continue;
            const pos = Math.max(0, salAvg[cell] - salMed);
            if (pos > 0) {
                totalSal += pos;
                wxSum += pos * ((gxCell + 0.5) / GRID);
                wySum += pos * ((gyCell + 0.5) / GRID);
                if (gxCell === 0 || gxCell === GRID - 1 || gyCell === 0 || gyCell === GRID - 1) {
                    borderSal += pos;
                }
            }
            const avgLumCell = lumCnt[cell] > 0 ? lumSum[cell] / lumCnt[cell] : meanL;
            const balW = pos + Math.abs(avgLumCell - meanL) * 0.5;
            if (gxCell < midCol) leftWeight += balW;
            else if (gxCell > midCol) rightWeight += balW;
            else {
                leftWeight += balW * 0.5;
                rightWeight += balW * 0.5;
            }
        }
    }

    const cx = totalSal > 0 ? wxSum / totalSal : 0.5;
    const cy = totalSal > 0 ? wySum / totalSal : 0.5;
    const thirdsPts = [
        [1 / 3, 1 / 3],
        [2 / 3, 1 / 3],
        [1 / 3, 2 / 3],
        [2 / 3, 2 / 3],
    ];
    let minThirdsDist = Infinity;
    for (const [tx, ty] of thirdsPts) {
        const d = Math.hypot(cx - tx, cy - ty);
        if (d < minThirdsDist) minThirdsDist = d;
    }
    const thirdsScore = round2(clampRange(1 - minThirdsDist / 0.35, 0, 1));
    const edgeClip = totalSal > 0 && borderSal / totalSal > 0.28;
    const balance = round2(1 - Math.abs(leftWeight - rightWeight) / (leftWeight + rightWeight + 1e-6));

    let tiltDeg = 0;
    if (strongCount >= 20 && strongWeight >= 500) {
        const smoothed = new Float64Array(BINS);
        let histSum = 0;
        let peakVal = 0;
        let peakBin = Math.floor(BINS / 2);
        for (let i = 0; i < BINS; i++) {
            const v0 = i > 0 ? angleHist[i - 1] : 0;
            const v1 = angleHist[i];
            const v2 = i < BINS - 1 ? angleHist[i + 1] : 0;
            const denom = (i > 0 ? 1 : 0) + 1 + (i < BINS - 1 ? 1 : 0);
            const s = (v0 + v1 + v2) / denom;
            smoothed[i] = s;
            histSum += s;
            if (s > peakVal) {
                peakVal = s;
                peakBin = i;
            }
        }
        const avgBin = histSum / BINS;
        if (avgBin > 0 && peakVal >= avgBin * 2.2) {
            tiltDeg = round1(peakBin * 0.5 - 15);
            if (Object.is(tiltDeg, -0)) tiltDeg = 0;
        }
    }

    const composition = {
        thirdsScore,
        balance,
        tiltDeg,
        edgeClip,
        center: { x: round2(cx), y: round2(cy) },
    };

    const dhash = computeDHash(luma, valid, w, h);

    const expPenaltyHi = Math.min(50, clippedHi * 250);
    const expPenaltyLo = Math.min(40, clippedLo * 180);
    const expPenaltyMean = meanL < 75 ? (75 - meanL) * 0.6 : meanL > 185 ? (meanL - 185) * 0.6 : 0;
    const expPenaltyRange = range < 120 ? (120 - range) * 0.35 : 0;
    const expScore = clampRange(100 - expPenaltyHi - expPenaltyLo - expPenaltyMean - expPenaltyRange, 0, 100);
    const noiseScore = clampRange(100 - noise.sigma * 8, 0, 100);
    const compScore = clampRange(
        composition.thirdsScore * 55 +
            composition.balance * 45 -
            (composition.edgeClip ? 15 : 0) -
            Math.min(15, Math.abs(composition.tiltDeg) * 2),
        0,
        100
    );

    let raw = 0.45 * sharpness.focusPeak + 0.3 * expScore + 0.1 * noiseScore + 0.15 * compScore;
    if (sharpness.blurry) {
        raw = Math.min(raw, 20 + sharpness.focusPeak);
    }
    const score = Math.round(clampRange(raw, 0, 100));

    return {
        width,
        height,
        sharpness,
        exposure,
        noise,
        composition,
        dhash,
        score,
    };
}

const isWorker =
    (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) ||
    (typeof Bun !== "undefined" && !Bun.isMainThread);

if (isWorker) {
    self.onmessage = (e) => {
        if (e.data?.action === "analyze") {
            self.postMessage(analyze(e.data.image, e.data.options));
            return;
        }
        const { image, effects } = e.data;
        const result = apply(image, effects);
        self.postMessage(result, [result.data.buffer]);
    };
}
