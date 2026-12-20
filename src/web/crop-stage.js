import { parseRatio } from "../engine/math.js";
import { ensureOrigImage, imageToCanvas } from "./canvas.js";
import { runInWorker } from "./worker-client.js";

export async function drawCropStage({
    item,
    mainArea,
    activeLayerIndex,
    isStillActive,
    updateStatusBadge,
    onSyncInputs,
    onCommit
}) {
    if (!mainArea) return;
    const orig = await ensureOrigImage(item);
    const priorEffects = activeLayerIndex >= 0
        ? item.effectsList.slice(0, activeLayerIndex).map((ef) => ({ ...ef }))
        : item.effectsList.map((ef) => ({ ...ef }));

    updateStatusBadge("Preparing crop...");
    const res = priorEffects.length > 0
        ? await runInWorker(orig, priorEffects, { persist: false, key: `crop:${item.id}` })
        : { result: orig, elapsedMs: 0 };
    if (!res || !isStillActive()) return;

    const baseImage = res.result;
    const canvas = imageToCanvas(baseImage);
    canvas.style.cursor = "crosshair";
    const ctx = canvas.getContext("2d");
    const offscreen = imageToCanvas(baseImage);

    const layer = item.effectsList[activeLayerIndex];
    let dragging = false;
    let startX = 0;
    let startY = 0;

    function getRectFromLayer() {
        const x = Math.max(0, Math.round((layer.x / 100) * canvas.width));
        const y = Math.max(0, Math.round((layer.y / 100) * canvas.height));
        const maxW = canvas.width - x;
        const maxH = canvas.height - y;
        let w = Math.max(1, Math.min(maxW, Math.round((layer.width / 100) * canvas.width)));
        let h = Math.max(1, Math.min(maxH, Math.round((layer.height / 100) * canvas.height)));
        const r = parseRatio(layer.ratio);
        if (r > 0) {
            h = Math.round(w / r);
            if (h > maxH) {
                h = maxH;
                w = Math.round(h * r);
            }
            w = Math.max(1, Math.min(maxW, w));
            h = Math.max(1, Math.min(maxH, h));
        }
        return { x, y, w, h };
    }

    function redraw() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(offscreen, 0, 0);
        const rect = getRectFromLayer();
        if (rect.w > 0 && rect.h > 0) {
            ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(offscreen, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = Math.max(2, canvas.width / 300);
            ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        }
    }

    function getPos(e) {
        const bounds = canvas.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(canvas.width, ((e.clientX - bounds.left) / bounds.width) * canvas.width)),
            y: Math.max(0, Math.min(canvas.height, ((e.clientY - bounds.top) / bounds.height) * canvas.height))
        };
    }

    canvas.addEventListener("pointerdown", (e) => {
        dragging = true;
        canvas.setPointerCapture(e.pointerId);
        const pos = getPos(e);
        startX = pos.x;
        startY = pos.y;
    });

    canvas.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const pos = getPos(e);
        const r = parseRatio(layer.ratio);
        const dx = pos.x - startX;
        const dy = pos.y - startY;
        const maxW = dx >= 0 ? canvas.width - startX : startX;
        const maxH = dy >= 0 ? canvas.height - startY : startY;

        let w = Math.min(Math.abs(dx), maxW);
        let h = Math.min(Math.abs(dy), maxH);
        if (r > 0) {
            w = Math.min(Math.max(w, h * r), maxW, maxH * r);
            h = w / r;
        }
        const rx = dx >= 0 ? startX : startX - w;
        const ry = dy >= 0 ? startY : startY - h;

        layer.x = Math.max(0, Math.min(99, Math.round((rx / canvas.width) * 100)));
        layer.y = Math.max(0, Math.min(99, Math.round((ry / canvas.height) * 100)));
        layer.width = Math.max(1, Math.min(100 - layer.x, Math.round((w / canvas.width) * 100)));
        layer.height = Math.max(1, Math.min(100 - layer.y, Math.round((h / canvas.height) * 100)));
        onSyncInputs(layer);
        redraw();
    });

    canvas.addEventListener("pointerup", async () => {
        if (!dragging) return;
        dragging = false;
        redraw();
        await onCommit();
    });

    mainArea.innerHTML = "";
    mainArea.appendChild(canvas);
    const badge = document.createElement("div");
    badge.className = "status-badge";
    badge.textContent = `Crop · ${baseImage.width}x${baseImage.height}`;
    mainArea.appendChild(badge);
    redraw();
    canvas._redrawCrop = redraw;
}
