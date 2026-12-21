import { renderHistogramCanvas } from "./histogram.js";

const LANDMARK_COLORS = ["#00e5ff", "#00e5ff", "#ffd600", "#ff4081", "#ff4081"];

export function drawHistOverlay(ctx, imgData, offsetX = 0) {
    const margin = Math.max(6, Math.round(Math.min(imgData.width, imgData.height) * 0.02));
    const histW = Math.min(320, imgData.width - margin * 2, Math.max(80, Math.round(imgData.width * 0.28)));
    const histH = Math.min(160, imgData.height - margin * 2, Math.max(40, Math.round(histW * 0.5)));
    if (histW >= 32 && histH >= 16) {
        const histCanvas = renderHistogramCanvas(imgData, histW, histH, true);
        ctx.drawImage(histCanvas, offsetX + imgData.width - histW - margin, imgData.height - histH - margin);
    }
}

export function drawFaceMarkers(ctx, faces, offsetX = 0) {
    if (!Array.isArray(faces) || faces.length === 0) return;

    ctx.save();
    for (const face of faces) {
        const x = offsetX + face.x;
        const y = face.y;
        const lineWidth = Math.max(2, Math.round(Math.min(face.width, face.height) * 0.025));
        const fontSize = Math.max(11, Math.min(18, Math.round(face.width * 0.14)));

        ctx.strokeStyle = "#00ff88";
        ctx.lineWidth = lineWidth;
        ctx.strokeRect(x, y, face.width, face.height);

        const label = `${Math.round(face.score * 100)}%`;
        ctx.font = `bold ${fontSize}px sans-serif`;
        const textW = ctx.measureText(label).width;
        const padX = 4;
        const labelH = fontSize + 6;
        const labelY = y - labelH >= 0 ? y - labelH : y;

        ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
        ctx.fillRect(x, labelY, textW + padX * 2, labelH);
        ctx.fillStyle = "#00ff88";
        ctx.textBaseline = "middle";
        ctx.fillText(label, x + padX, labelY + labelH / 2);

        if (Array.isArray(face.landmarks)) {
            const radius = Math.max(2, Math.round(Math.min(face.width, face.height) * 0.03));
            for (let i = 0; i < face.landmarks.length; i++) {
                const pt = face.landmarks[i];
                ctx.beginPath();
                ctx.arc(offsetX + pt.x, pt.y, radius, 0, Math.PI * 2);
                ctx.fillStyle = LANDMARK_COLORS[i] ?? "#00ff88";
                ctx.fill();
            }
        }
    }
    ctx.restore();
}
