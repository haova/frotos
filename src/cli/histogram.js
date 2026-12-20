import { createCanvas } from "@napi-rs/canvas";

export function renderHistogramCanvas(image, width = 1024, height = 512, compact = false) {
    const padX = compact ? 6 : 32;
    const padTop = compact ? 6 : 24;
    const padBottom = compact ? 6 : 36;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;

    const histR = new Uint32Array(256);
    const histG = new Uint32Array(256);
    const histB = new Uint32Array(256);

    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        histR[data[i]]++;
        histG[data[i + 1]]++;
        histB[data[i + 2]]++;
    }

    let maxCount = 0;
    for (let i = 1; i < 255; i++) {
        if (histR[i] > maxCount) maxCount = histR[i];
        if (histG[i] > maxCount) maxCount = histG[i];
        if (histB[i] > maxCount) maxCount = histB[i];
    }
    if (maxCount === 0) {
        maxCount = Math.max(1, histR[0], histR[255], histG[0], histG[255], histB[0], histB[255]);
    }

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = compact ? "rgba(20, 20, 20, 0.78)" : "#141414";
    ctx.fillRect(0, 0, width, height);

    // Grid & frame
    ctx.strokeStyle = compact ? "rgba(255, 255, 255, 0.1)" : "#262626";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
        const gx = padX + (plotW * i) / 4;
        const gy = padTop + (plotH * i) / 4;
        ctx.beginPath();
        ctx.moveTo(gx, padTop);
        ctx.lineTo(gx, padTop + plotH);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(padX, gy);
        ctx.lineTo(padX + plotW, gy);
        ctx.stroke();
    }
    ctx.strokeStyle = compact ? "rgba(255, 255, 255, 0.25)" : "#333333";
    ctx.strokeRect(padX, padTop, plotW, plotH);

    if (!compact) {
        ctx.fillStyle = "#888888";
        ctx.font = "12px sans-serif";
        ctx.textAlign = "center";
        for (const tick of [0, 64, 128, 192, 255]) {
            const tx = padX + (tick / 255) * plotW;
            ctx.fillText(String(tick), tx, padTop + plotH + 20);
        }
    }

    const drawLine = (hist, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = compact ? 1.25 : 2;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (let i = 0; i < 256; i++) {
            const x = padX + (i / 255) * plotW;
            const y = padTop + plotH - Math.min(1, hist[i] / maxCount) * plotH;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    };

    drawLine(histR, "#ff4d4d");
    drawLine(histG, "#4dff4d");
    drawLine(histB, "#4d88ff");

    return canvas;
}
