import { clampRange, finiteNum, medianOf, parseRatio, round2, round4 } from "./math.js";

function downsampleScene(image, maxDim = 256) {
    const { width: srcW, height: srcH, data: src } = image;
    if (srcW <= 0 || srcH <= 0) {
        return { width: 0, height: 0, r: new Float32Array(0), g: new Float32Array(0), b: new Float32Array(0), luma: new Float32Array(0) };
    }

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    const total = dstW * dstH;
    const r = new Float32Array(total);
    const g = new Float32Array(total);
    const b = new Float32Array(total);
    const luma = new Float32Array(total);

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
            }
        }
    }

    return { width: dstW, height: dstH, r, g, b, luma };
}

function buildSubjectGrid(image, faces, gridW = 24, gridH = 24) {
    const ds = downsampleScene(image, 256);
    const { width: w, height: h, r, g, b, luma } = ds;
    const cellCount = gridW * gridH;
    const map = new Float32Array(cellCount);
    if (w <= 0 || h <= 0) return { map, gridW, gridH, total: 0 };

    const totalPx = w * h;
    let meanR = 0;
    let meanG = 0;
    let meanB = 0;
    for (let i = 0; i < totalPx; i++) {
        meanR += r[i];
        meanG += g[i];
        meanB += b[i];
    }
    meanR /= totalPx;
    meanG /= totalPx;
    meanB /= totalPx;

    const gradSum = new Float64Array(cellCount);
    const colorSum = new Float64Array(cellCount);
    const sharpSum = new Float64Array(cellCount);
    const cnt = new Uint32Array(cellCount);

    for (let y = 0; y < h; y++) {
        const gy = Math.min(gridH - 1, Math.floor((y * gridH) / h));
        const row = y * w;
        for (let x = 0; x < w; x++) {
            const p = row + x;
            const gx = Math.min(gridW - 1, Math.floor((x * gridW) / w));
            const cell = gy * gridW + gx;

            colorSum[cell] += (Math.abs(r[p] - meanR) + Math.abs(g[p] - meanG) + Math.abs(b[p] - meanB)) / 3;
            cnt[cell]++;

            if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
                const sobelX =
                    -luma[p - w - 1] + luma[p - w + 1] - 2 * luma[p - 1] + 2 * luma[p + 1] - luma[p + w - 1] + luma[p + w + 1];
                const sobelY =
                    -luma[p - w - 1] - 2 * luma[p - w] - luma[p - w + 1] + luma[p + w - 1] + 2 * luma[p + w] + luma[p + w + 1];
                gradSum[cell] += Math.hypot(sobelX, sobelY);

                const lap = luma[p - w] + luma[p + w] + luma[p - 1] + luma[p + 1] - 4 * luma[p];
                sharpSum[cell] += Math.abs(lap);
            }
        }
    }

    const raw = new Float32Array(cellCount);
    const nonZero = [];
    for (let i = 0; i < cellCount; i++) {
        if (cnt[i] === 0) continue;
        const v = (gradSum[i] / cnt[i]) * 0.45 + (sharpSum[i] / cnt[i]) * 1.1 + (colorSum[i] / cnt[i]) * 0.55;
        raw[i] = v;
        nonZero.push(v);
    }

    const med = medianOf(nonZero);
    let maxVal = 0;
    for (let i = 0; i < cellCount; i++) {
        const v = Math.max(0, raw[i] - med * 1.05);
        map[i] = v;
        if (v > maxVal) maxVal = v;
    }

    if (maxVal > 0) {
        const inv = 1 / maxVal;
        for (let i = 0; i < cellCount; i++) map[i] *= inv;
    }

    if (faces.length > 0 && image.width > 0 && image.height > 0) {
        const srcW = image.width;
        const srcH = image.height;
        for (let i = 0; i < cellCount; i++) map[i] *= 0.25;
        for (const face of faces) {
            const weight = clampRange(face.score ?? 0.8, 0.3, 1);
            const fx0 = clampRange((face.x / srcW) * gridW, 0, gridW);
            const fy0 = clampRange((face.y / srcH) * gridH, 0, gridH);
            const fx1 = clampRange(((face.x + face.width) / srcW) * gridW, 0, gridW);
            const fy1 = clampRange(((face.y + face.height) / srcH) * gridH, 0, gridH);

            const ix0 = Math.max(0, Math.floor(fx0));
            const iy0 = Math.max(0, Math.floor(fy0));
            const ix1 = Math.min(gridW - 1, Math.floor(fx1));
            const iy1 = Math.min(gridH - 1, Math.floor(fy1));

            for (let gy = iy0; gy <= iy1; gy++) {
                for (let gx = ix0; gx <= ix1; gx++) {
                    const eyeBoost = gy <= fy0 + (fy1 - fy0) * 0.48 ? 1.35 : 1.0;
                    map[gy * gridW + gx] += 3.5 * weight * eyeBoost;
                }
            }
        }
    }

    let total = 0;
    for (let i = 0; i < cellCount; i++) total += map[i];
    return { map, gridW, gridH, total };
}

function buildIntegral(map, gridW, gridH) {
    const stride = gridW + 1;
    const sat = new Float64Array((gridH + 1) * stride);
    for (let y = 0; y < gridH; y++) {
        let rowSum = 0;
        for (let x = 0; x < gridW; x++) {
            rowSum += map[y * gridW + x];
            sat[(y + 1) * stride + x + 1] = sat[y * stride + x + 1] + rowSum;
        }
    }
    return sat;
}

function rectSum(sat, stride, x0, y0, x1, y1) {
    const ax0 = Math.max(0, Math.round(x0));
    const ay0 = Math.max(0, Math.round(y0));
    const ax1 = Math.max(ax0, Math.round(x1));
    const ay1 = Math.max(ay0, Math.round(y1));
    return (
        sat[ay1 * stride + ax1] -
        sat[ay0 * stride + ax1] -
        sat[ay1 * stride + ax0] +
        sat[ay0 * stride + ax0]
    );
}

function overlapArea(ax0, ay0, ax1, ay1, bx0, by0, bx1, by1) {
    const ox = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
    const oy = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
    return ox * oy;
}

function estimateGazeOffsetX(face) {
    const lm = face?.landmarks;
    if (!Array.isArray(lm) || lm.length < 3) return 0;
    const eyeMidX = (lm[0].x + lm[1].x) / 2;
    const eyeDist = Math.abs(lm[1].x - lm[0].x);
    if (eyeDist < 1e-3) return 0;
    return clampRange((lm[2].x - eyeMidX) / eyeDist, -1, 1);
}

function getAnchorPoint(map, gridW, gridH, x0, y0, x1, y1) {
    const ix0 = clampRange(Math.floor(x0), 0, gridW - 1);
    const iy0 = clampRange(Math.floor(y0), 0, gridH - 1);
    const ix1 = clampRange(Math.ceil(x1) - 1, ix0, gridW - 1);
    const iy1 = clampRange(Math.ceil(y1) - 1, iy0, gridH - 1);
    let wSum = 0;
    let wx = 0;
    let wy = 0;
    for (let gy = iy0; gy <= iy1; gy++) {
        for (let gx = ix0; gx <= ix1; gx++) {
            const w = map[gy * gridW + gx];
            if (w <= 0) continue;
            wSum += w;
            wx += w * (gx + 0.5);
            wy += w * (gy + 0.5);
        }
    }
    if (wSum <= 0) return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    return { x: wx / wSum, y: wy / wSum };
}

function getPrimaryFace(faces) {
    if (!faces.length) return null;
    let best = faces[0];
    let bestRank = -1;
    for (const f of faces) {
        const rank = (f.width * f.height) * clampRange(f.score ?? 0.8, 0.2, 1);
        if (rank > bestRank) {
            bestRank = rank;
            best = f;
        }
    }
    return best;
}

function getSignificantFaces(faces) {
    if (faces.length <= 1) return faces;
    const primary = getPrimaryFace(faces);
    const primaryArea = Math.max(1, primary.width * primary.height);
    const kept = faces.filter((f) => f.width * f.height >= primaryArea * 0.18);
    return kept.length > 0 ? kept : [primary];
}

function getGroupMetrics(faces) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let wSum = 0;
    let eyeYSum = 0;
    let gazeSum = 0;
    let faceHSum = 0;

    for (const f of faces) {
        x0 = Math.min(x0, f.x);
        y0 = Math.min(y0, f.y);
        x1 = Math.max(x1, f.x + f.width);
        y1 = Math.max(y1, f.y + f.height);

        const weight = Math.max(1, f.width * f.height) * clampRange(f.score ?? 0.8, 0.2, 1);
        const eyeY =
            f.landmarks?.length >= 2
                ? (f.landmarks[0].y + f.landmarks[1].y) / 2
                : f.y + f.height * 0.38;

        wSum += weight;
        eyeYSum += eyeY * weight;
        gazeSum += estimateGazeOffsetX(f) * weight;
        faceHSum += f.height * weight;
    }

    return {
        x: x0,
        y: y0,
        width: Math.max(1, x1 - x0),
        height: Math.max(1, y1 - y0),
        centerX: (x0 + x1) / 2,
        eyeY: eyeYSum / wSum,
        gazeOffset: gazeSum / wSum,
        avgFaceH: faceHSum / wSum,
    };
}

export function computeAutoCrop(image, options = {}) {
    const { width: srcW, height: srcH } = image;
    if (srcW <= 0 || srcH <= 0) {
        return {
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            ratio: 1,
            score: 0,
            anchor: { x: 0.5, y: 0.5 },
            faces: [],
        };
    }

    const faces = Array.isArray(options.faces) ? options.faces : [];
    const parsedRatio = parseRatio(options.ratio);
    const srcRatio = srcW / srcH;
    const targetRatio = parsedRatio > 0 ? parsedRatio : srcRatio;
    const ratioChanged = Math.abs(targetRatio - srcRatio) / Math.max(srcRatio, 1e-6) > 0.02;
    const minScale = clampRange(finiteNum(options.minScale, 0.55), 0.3, 1);

    const gridW = 24;
    const gridH = 24;
    const { map, total } = buildSubjectGrid(image, faces, gridW, gridH);
    const sat = buildIntegral(map, gridW, gridH);
    const satStride = gridW + 1;

    const maxCropW = srcRatio > targetRatio ? srcH * targetRatio : srcW;
    const maxCropH = srcRatio > targetRatio ? srcH : srcW / targetRatio;

    const scaleCandidates = ratioChanged
        ? [1.0, 0.9, 0.8, 0.7, 0.6]
        : [1.0, 0.92, 0.82, 0.72, 0.62];
    const scales = scaleCandidates.filter((s, idx) => idx === 0 || s >= minScale);

    const significantFaces = getSignificantFaces(faces);
    const isGroup = significantFaces.length > 1;
    const primaryFace = getPrimaryFace(significantFaces);
    const group = primaryFace ? getGroupMetrics(significantFaces) : null;
    const gazeOffset = group ? group.gazeOffset : 0;

    let best = null;
    const steps = 10;

    for (const sc of scales) {
        const cw = clampRange(maxCropW * sc, 1, srcW);
        const ch = clampRange(maxCropH * sc, 1, srcH);
        const maxX = Math.max(0, srcW - cw);
        const maxY = Math.max(0, srcH - ch);

        const xCount = maxX > 1 ? steps : 1;
        const yCount = maxY > 1 ? steps : 1;

        for (let yi = 0; yi < yCount; yi++) {
            const cy = yCount === 1 ? 0 : (maxY * yi) / (yCount - 1);
            for (let xi = 0; xi < xCount; xi++) {
                const cx = xCount === 1 ? 0 : (maxX * xi) / (xCount - 1);
                const cx2 = cx + cw;
                const cy2 = cy + ch;

                const gx0 = (cx / srcW) * gridW;
                const gy0 = (cy / srcH) * gridH;
                const gx1 = (cx2 / srcW) * gridW;
                const gy1 = (cy2 / srcH) * gridH;

                const insideWeight = total > 0 ? rectSum(sat, satStride, gx0, gy0, gx1, gy1) : 1;
                const coverage = total > 0 ? insideWeight / total : 1;

                let facePenalty = 0;
                for (const f of faces) {
                    const fw = Math.max(1, f.width);
                    const fh = Math.max(1, f.height);
                    const weight = clampRange(f.score ?? 0.8, 0.3, 1);

                    const innerArea = fw * fh;
                    const innerOv = overlapArea(cx, cy, cx2, cy2, f.x, f.y, f.x + fw, f.y + fh);
                    const innerMissing = 1 - innerOv / innerArea;
                    if (innerMissing > 0.01) {
                        facePenalty += (1.2 + innerMissing * 2.5) * weight;
                    }

                    const px0 = Math.max(0, f.x - fw * 0.25);
                    const py0 = Math.max(0, f.y - fh * 0.45);
                    const px1 = Math.min(srcW, f.x + fw * 1.25);
                    const py1 = Math.min(srcH, f.y + fh * 1.35);
                    const padArea = Math.max(1, (px1 - px0) * (py1 - py0));
                    const padOv = overlapArea(cx, cy, cx2, cy2, px0, py0, px1, py1);
                    const padMissing = 1 - padOv / padArea;
                    facePenalty += padMissing * 0.65 * weight;
                }

                let anchorNormX;
                let anchorNormY;
                let thirdsScore = 0;
                let lookingScore = 0;
                let headroomScore = 0;

                if (group) {
                    anchorNormX = (group.centerX - cx) / cw;
                    anchorNormY = (group.eyeY - cy) / ch;

                    const eyeThirdDist = Math.abs(anchorNormY - 1 / 3);
                    thirdsScore = clampRange(1 - eyeThirdDist / 0.45, 0, 1);

                    if (isGroup) {
                        const targetX =
                            Math.abs(gazeOffset) > 0.25
                                ? gazeOffset > 0
                                    ? 0.44
                                    : 0.56
                                : 0.5;
                        lookingScore = clampRange(1 - Math.abs(anchorNormX - targetX) / 0.35, 0, 1);
                    } else {
                        const targetX =
                            Math.abs(gazeOffset) > 0.12
                                ? gazeOffset > 0
                                    ? 0.36
                                    : 0.64
                                : 0.5;
                        const xDist = Math.abs(anchorNormX - targetX);
                        lookingScore = clampRange(1 - xDist / 0.45, 0, 1);
                        if (Math.abs(gazeOffset) <= 0.12) {
                            const thirdX = Math.min(Math.abs(anchorNormX - 1 / 3), Math.abs(anchorNormX - 2 / 3));
                            lookingScore = Math.max(lookingScore, clampRange(1 - thirdX / 0.35, 0, 1) * 0.9);
                        }
                    }

                    const headGapRatio = (group.y - cy) / Math.max(1, group.avgFaceH);
                    if (headGapRatio < 0) headroomScore = -0.8;
                    else if (headGapRatio < 0.25) headroomScore = (headGapRatio / 0.25) * 0.5;
                    else if (headGapRatio <= 0.95) headroomScore = 1;
                    else headroomScore = clampRange(1 - (headGapRatio - 0.95) / 1.5, 0, 1);
                } else {
                    const pt = getAnchorPoint(map, gridW, gridH, gx0, gy0, gx1, gy1);
                    anchorNormX = (pt.x - gx0) / Math.max(1e-6, gx1 - gx0);
                    anchorNormY = (pt.y - gy0) / Math.max(1e-6, gy1 - gy0);
                    const thirdsPts = [
                        [1 / 3, 1 / 3],
                        [2 / 3, 1 / 3],
                        [1 / 3, 2 / 3],
                        [2 / 3, 2 / 3],
                    ];
                    let minDist = Infinity;
                    for (const [tx, ty] of thirdsPts) {
                        const d = Math.hypot(anchorNormX - tx, anchorNormY - ty);
                        if (d < minDist) minDist = d;
                    }
                    thirdsScore = clampRange(1 - minDist / 0.42, 0, 1);
                }

                const borderSpan = 1;
                const innerWeight =
                    gx1 - gx0 > borderSpan * 2 && gy1 - gy0 > borderSpan * 2
                        ? rectSum(sat, satStride, gx0 + borderSpan, gy0 + borderSpan, gx1 - borderSpan, gy1 - borderSpan)
                        : insideWeight;
                const edgeRatio = insideWeight > 0 ? Math.max(0, insideWeight - innerWeight) / insideWeight : 0;

                const areaFrac = (cw * ch) / (srcW * srcH);
                const densityScore = total > 0 ? clampRange(coverage / Math.max(0.25, Math.pow(areaFrac, 0.45)), 0, 1.5) : 1;

                let faceFramingScore = 0;
                if (group) {
                    if (isGroup) {
                        const groupWFrac = group.width / cw;
                        if (groupWFrac >= 0.45 && groupWFrac <= 0.82) {
                            faceFramingScore = 1;
                        } else if (groupWFrac < 0.45) {
                            faceFramingScore = clampRange(groupWFrac / 0.45, 0, 1);
                        } else {
                            faceFramingScore = clampRange(1 - (groupWFrac - 0.82) / 0.35, 0, 1);
                        }
                    } else {
                        const faceHeightFrac = group.avgFaceH / ch;
                        const idealLow = 0.24;
                        const idealHigh = 0.46;
                        if (faceHeightFrac >= idealLow && faceHeightFrac <= idealHigh) {
                            faceFramingScore = 1;
                        } else if (faceHeightFrac < idealLow) {
                            faceFramingScore = clampRange(faceHeightFrac / idealLow, 0, 1);
                        } else {
                            faceFramingScore = clampRange(1 - (faceHeightFrac - idealHigh) / 0.45, 0, 1);
                        }
                    }
                }

                const score = group
                    ? coverage * 1.1 +
                      faceFramingScore * 0.9 +
                      thirdsScore * 0.75 +
                      lookingScore * 0.55 +
                      headroomScore * 0.45 -
                      facePenalty * 1.8 -
                      edgeRatio * 0.25
                    : coverage * 1.15 +
                      densityScore * 0.75 +
                      thirdsScore * 0.85 -
                      edgeRatio * 0.35;

                if (!best || score > best.score) {
                    best = {
                        x: round2((cx / srcW) * 100),
                        y: round2((cy / srcH) * 100),
                        width: round2((cw / srcW) * 100),
                        height: round2((ch / srcH) * 100),
                        ratio: round4(cw / ch),
                        score: round4(score),
                        anchor: {
                            x: round4(clampRange((cx + anchorNormX * cw) / srcW, 0, 1)),
                            y: round4(clampRange((cy + anchorNormY * ch) / srcH, 0, 1)),
                        },
                        faces,
                    };
                }
            }
        }
    }

    return best;
}
