export function formatAnalyzeReport(r, elapsedMs) {
    const s = r.sharpness;
    const e = r.exposure;
    const n = r.noise;
    const c = r.composition;
    const tiltStr = `${c.tiltDeg > 0 ? "+" : ""}${c.tiltDeg.toFixed(1)}°`;
    return [
        `File:        ${r.file} (${r.width}x${r.height})`,
        `Score:       ${r.score}/100`,
        `Sharpness:   focusPeak=${s.focusPeak.toFixed(1)} global=${s.global.toFixed(1)} focusPoint=(${s.focusPoint.x.toFixed(2)}, ${s.focusPoint.y.toFixed(2)}) blurry=${s.blurry}`,
        `Exposure:    status=${e.status} mean=${e.mean.toFixed(1)} median=${e.median.toFixed(1)} contrast=${e.contrast.toFixed(1)} range=${e.range.toFixed(1)} clippedHi=${(e.clippedHi * 100).toFixed(2)}% clippedLo=${(e.clippedLo * 100).toFixed(2)}% sat=${(e.saturation * 100).toFixed(1)}%`,
        `Noise:       sigma=${n.sigma.toFixed(2)} noisy=${n.noisy}`,
        `Composition: thirds=${c.thirdsScore.toFixed(2)} balance=${c.balance.toFixed(2)} tilt=${tiltStr} edgeClip=${c.edgeClip} center=(${c.center.x.toFixed(2)}, ${c.center.y.toFixed(2)})`,
        `dHash:       ${r.dhash}`,
        `Elapsed:     ${elapsedMs}ms`,
    ].join("\n");
}
