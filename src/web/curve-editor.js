import { buildCurveLut, parseCurvePoints } from "../engine/tone.js";

const IDENTITY = "0:0/255:255";

const CHANNELS = [
    { key: "rgb", label: "RGB", color: "#ffffff", hist: "rgba(255, 255, 255, 0.24)" },
    { key: "r", label: "R", color: "#ff5252", hist: "rgba(255, 82, 82, 0.28)" },
    { key: "g", label: "G", color: "#4caf50", hist: "rgba(76, 175, 80, 0.28)" },
    { key: "b", label: "B", color: "#4da6ff", hist: "rgba(77, 166, 255, 0.28)" }
];

const PRESETS = [
    { label: "Linear", value: "0:0/255:255" },
    { label: "Contrast", value: "0:0/64:48/192:208/255:255" },
    { label: "Fade", value: "0:24/64:62/192:198/255:244" },
    { label: "Brighten", value: "0:0/128:156/255:255" },
    { label: "Darken", value: "0:0/128:100/255:255" },
    { label: "Invert", value: "0:255/255:0" }
];

function serializePoints(pts) {
    return pts.map(([x, y]) => `${Math.round(x)}:${Math.round(y)}`).join("/");
}

function getPoints(raw) {
    const parsed = parseCurvePoints(raw);
    return parsed ? parsed.map(([x, y]) => [Math.round(x), Math.round(y)]) : [[0, 0], [255, 255]];
}

function isModified(raw) {
    const pts = getPoints(raw);
    return serializePoints(pts) !== IDENTITY;
}

function computeHistograms(image) {
    if (!image) return null;
    const rgb = new Uint32Array(256);
    const r = new Uint32Array(256);
    const g = new Uint32Array(256);
    const b = new Uint32Array(256);
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const rv = data[i];
        const gv = data[i + 1];
        const bv = data[i + 2];
        const lum = Math.min(255, Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv));
        rgb[lum]++;
        r[rv]++;
        g[gv]++;
        b[bv]++;
    }
    return { rgb, r, g, b };
}

export function renderCurveEditor({
    container,
    item,
    layer,
    activeChannel = "rgb",
    onChannelChange,
    onInput,
    onCommit
}) {
    if (!container || !layer) return;

    const wrap = document.createElement("div");
    wrap.className = "curve-editor";

    const channelRow = document.createElement("div");
    channelRow.className = "curve-channels";

    const channelBtns = new Map();
    for (const ch of CHANNELS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn curve-channel-btn" + (ch.key === activeChannel ? " active" : "");
        btn.textContent = ch.label;
        const dot = document.createElement("span");
        dot.className = "curve-dot";
        dot.style.background = ch.color;
        dot.hidden = !isModified(layer[ch.key]);
        btn.appendChild(dot);
        btn.addEventListener("click", () => {
            if (ch.key === activeChannel) return;
            onChannelChange?.(ch.key);
        });
        channelBtns.set(ch.key, { btn, dot });
        channelRow.appendChild(btn);
    }

    const canvas = document.createElement("canvas");
    canvas.className = "curve-canvas";

    const meta = document.createElement("div");
    meta.className = "curve-meta";
    const readout = document.createElement("span");
    readout.textContent = "Click to add · Double-click to remove";
    const resetChBtn = document.createElement("button");
    resetChBtn.type = "button";
    resetChBtn.className = "btn";
    resetChBtn.textContent = "Reset channel";
    meta.append(readout, resetChBtn);

    const presetRow = document.createElement("div");
    presetRow.className = "preset-row";

    wrap.append(channelRow, canvas, meta, presetRow);
    container.appendChild(wrap);

    const histData = computeHistograms(item?.origImage || item?.renderedImage);
    const activeSpec = CHANNELS.find((c) => c.key === activeChannel) || CHANNELS[0];
    let pts = getPoints(layer[activeChannel]);
    let selectedIdx = -1;
    let hoverIdx = -1;
    let dragging = false;

    const updateDots = () => {
        for (const ch of CHANNELS) {
            const entry = channelBtns.get(ch.key);
            if (entry) entry.dot.hidden = !isModified(layer[ch.key]);
        }
    };

    const updateReadout = () => {
        if (selectedIdx >= 0 && selectedIdx < pts.length) {
            const [px, py] = pts[selectedIdx];
            readout.textContent = `In: ${Math.round(px)} · Out: ${Math.round(py)}`;
        } else {
            readout.textContent = "Click to add · Double-click to remove";
        }
    };

    const getMetrics = () => {
        const rect = canvas.getBoundingClientRect();
        const cssW = Math.max(120, rect.width || canvas.clientWidth || 240);
        const cssH = Math.max(120, rect.height || canvas.clientHeight || cssW);
        const pad = 10;
        return { cssW, cssH, pad, plotW: cssW - pad * 2, plotH: cssH - pad * 2 };
    };

    const toCanvasXY = (vx, vy, m) => [
        m.pad + (vx / 255) * m.plotW,
        m.pad + (1 - vy / 255) * m.plotH
    ];

    const toValueXY = (clientX, clientY) => {
        const rect = canvas.getBoundingClientRect();
        const m = getMetrics();
        const lx = clientX - rect.left;
        const ly = clientY - rect.top;
        const vx = Math.max(0, Math.min(255, ((lx - m.pad) / m.plotW) * 255));
        const vy = Math.max(0, Math.min(255, (1 - (ly - m.pad) / m.plotH) * 255));
        return { lx, ly, vx, vy, m };
    };

    const hitTest = (lx, ly, m) => {
        let best = -1;
        let bestDist = 11;
        for (let i = 0; i < pts.length; i++) {
            const [cx, cy] = toCanvasXY(pts[i][0], pts[i][1], m);
            const d = Math.hypot(lx - cx, ly - cy);
            if (d <= bestDist) {
                bestDist = d;
                best = i;
            }
        }
        return best;
    };

    const drawCurvePath = (ctx, lut, m, color, alpha, lineWidth) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        for (let x = 0; x < 256; x++) {
            const [cx, cy] = toCanvasXY(x, lut[x], m);
            if (x === 0) ctx.moveTo(cx, cy);
            else ctx.lineTo(cx, cy);
        }
        ctx.stroke();
        ctx.restore();
    };

    const draw = () => {
        const dpr = window.devicePixelRatio || 1;
        const m = getMetrics();
        canvas.width = Math.round(m.cssW * dpr);
        canvas.height = Math.round(m.cssH * dpr);

        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const histBg = getComputedStyle(document.documentElement).getPropertyValue("--color-hist-bg").trim() || "#121212";
        ctx.fillStyle = histBg;
        ctx.fillRect(0, 0, m.cssW, m.cssH);

        ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
        ctx.lineWidth = 1;
        for (let i = 0; i <= 4; i++) {
            const gx = m.pad + (i / 4) * m.plotW;
            const gy = m.pad + (i / 4) * m.plotH;
            ctx.beginPath();
            ctx.moveTo(gx, m.pad);
            ctx.lineTo(gx, m.pad + m.plotH);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(m.pad, gy);
            ctx.lineTo(m.pad + m.plotW, gy);
            ctx.stroke();
        }

        if (histData) {
            const hist = histData[activeChannel];
            let max = 1;
            for (let i = 1; i < 255; i++) {
                if (hist[i] > max) max = hist[i];
            }
            ctx.fillStyle = activeSpec.hist;
            ctx.beginPath();
            ctx.moveTo(m.pad, m.pad + m.plotH);
            for (let i = 0; i < 256; i++) {
                const x = m.pad + (i / 255) * m.plotW;
                const norm = Math.min(1, hist[i] / max);
                const y = m.pad + m.plotH - norm * m.plotH * 0.92;
                ctx.lineTo(x, y);
            }
            ctx.lineTo(m.pad + m.plotW, m.pad + m.plotH);
            ctx.closePath();
            ctx.fill();
        }

        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(m.pad, m.pad + m.plotH);
        ctx.lineTo(m.pad + m.plotW, m.pad);
        ctx.stroke();
        ctx.restore();

        for (const ch of CHANNELS) {
            if (ch.key === activeChannel) continue;
            if (!isModified(layer[ch.key])) continue;
            if (activeChannel !== "rgb" && ch.key !== "rgb") continue;
            drawCurvePath(ctx, buildCurveLut(layer[ch.key]), m, ch.color, 0.35, 1.25);
        }

        drawCurvePath(ctx, buildCurveLut(pts), m, activeSpec.color, 1, 2);

        for (let i = 0; i < pts.length; i++) {
            const [cx, cy] = toCanvasXY(pts[i][0], pts[i][1], m);
            const active = i === selectedIdx || i === hoverIdx;
            ctx.beginPath();
            ctx.arc(cx, cy, active ? 5.5 : 4, 0, Math.PI * 2);
            ctx.fillStyle = active ? activeSpec.color : "#181818";
            ctx.fill();
            ctx.lineWidth = 1.75;
            ctx.strokeStyle = activeSpec.color;
            ctx.stroke();
        }
    };

    const syncLayer = () => {
        layer[activeChannel] = serializePoints(pts);
        updateDots();
        updateReadout();
    };

    for (const preset of PRESETS) {
        const pBtn = document.createElement("button");
        pBtn.type = "button";
        pBtn.className = "btn";
        pBtn.textContent = preset.label;
        pBtn.addEventListener("click", () => {
            pts = getPoints(preset.value);
            selectedIdx = -1;
            syncLayer();
            draw();
            onCommit?.();
        });
        presetRow.appendChild(pBtn);
    }

    resetChBtn.addEventListener("click", () => {
        pts = [[0, 0], [255, 255]];
        selectedIdx = -1;
        syncLayer();
        draw();
        onCommit?.();
    });

    canvas.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const { lx, ly, vx, vy, m } = toValueXY(e.clientX, e.clientY);
        const hit = hitTest(lx, ly, m);
        if (hit !== -1) {
            selectedIdx = hit;
            dragging = true;
            canvas.setPointerCapture(e.pointerId);
            updateReadout();
            draw();
            return;
        }

        const nx = Math.round(vx);
        const ny = Math.round(vy);
        if (pts.some(([px]) => Math.round(px) === nx)) return;

        let insertIdx = pts.findIndex(([px]) => nx < px);
        if (insertIdx === -1) insertIdx = pts.length;
        pts.splice(insertIdx, 0, [nx, ny]);
        selectedIdx = insertIdx;
        dragging = true;
        canvas.setPointerCapture(e.pointerId);
        syncLayer();
        draw();
        onInput?.();
    });

    canvas.addEventListener("pointermove", (e) => {
        const { lx, ly, vx, vy, m } = toValueXY(e.clientX, e.clientY);
        if (!dragging || selectedIdx < 0) {
            const nextHover = hitTest(lx, ly, m);
            if (nextHover !== hoverIdx) {
                hoverIdx = nextHover;
                canvas.style.cursor = hoverIdx !== -1 ? "grab" : "crosshair";
                draw();
            }
            return;
        }

        canvas.style.cursor = "grabbing";
        const minX = selectedIdx > 0 ? pts[selectedIdx - 1][0] + 1 : 0;
        const maxX = selectedIdx < pts.length - 1 ? pts[selectedIdx + 1][0] - 1 : 255;
        const nx = Math.max(minX, Math.min(maxX, Math.round(vx)));
        const ny = Math.max(0, Math.min(255, Math.round(vy)));
        pts[selectedIdx] = [nx, ny];
        syncLayer();
        draw();
        onInput?.();
    });

    const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        canvas.style.cursor = hoverIdx !== -1 ? "grab" : "crosshair";
        if (canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
        }
        onCommit?.();
    };

    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    const removePointAt = (clientX, clientY) => {
        if (pts.length <= 2) return;
        const { lx, ly, m } = toValueXY(clientX, clientY);
        const hit = hitTest(lx, ly, m);
        if (hit === -1) return;
        pts.splice(hit, 1);
        selectedIdx = -1;
        hoverIdx = -1;
        syncLayer();
        draw();
        onCommit?.();
    };

    canvas.addEventListener("dblclick", (e) => {
        removePointAt(e.clientX, e.clientY);
    });

    canvas.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        removePointAt(e.clientX, e.clientY);
    });

    requestAnimationFrame(draw);
}
