import { drawHistogram } from "./canvas.js";
import { EFFECT_SPECS, formatLayerSummary } from "./specs.js";

export function renderInspector({
    sidebar,
    item,
    onOpenTool,
    onClearAll,
    onMoveLayer,
    onRemoveLayer
}) {
    if (!sidebar || !item) return;
    sidebar.innerHTML = "";

    const histCanvas = document.createElement("canvas");
    histCanvas.className = "hist-box";
    sidebar.appendChild(histCanvas);
    const histImg = item.renderedImage || item.origImage;
    if (histImg) {
        requestAnimationFrame(() => drawHistogram(histCanvas, histImg));
    }

    const list = document.createElement("dl");
    list.className = "info-list";
    const imgSize = histImg ? `${histImg.width}x${histImg.height}` : "-";
    const fields = [
        ["Name", item.name],
        ["Dimensions", imgSize],
        ["Type", item.type || "unknown"],
        ["Size", `${(item.size / 1024).toFixed(1)} KB`]
    ];
    for (const [k, v] of fields) {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        list.append(dt, dd);
    }
    sidebar.appendChild(list);

    const secHead = document.createElement("div");
    secHead.className = "section-header";
    const secTitle = document.createElement("span");
    secTitle.textContent = `Effects (${item.effectsList.length})`;
    secHead.appendChild(secTitle);

    if (item.effectsList.length > 0) {
        const clearBtn = document.createElement("button");
        clearBtn.className = "btn btn-danger";
        clearBtn.type = "button";
        clearBtn.textContent = "Clear all";
        clearBtn.addEventListener("click", () => onClearAll(item));
        secHead.appendChild(clearBtn);
    }
    sidebar.appendChild(secHead);

    const layersWrap = document.createElement("div");
    layersWrap.className = "effect-layers";

    if (item.effectsList.length === 0) {
        const empty = document.createElement("span");
        empty.className = "empty-hint";
        empty.textContent = "None. Pick a tool above to add a layer.";
        layersWrap.appendChild(empty);
    } else {
        item.effectsList.forEach((layer, idx) => {
            const card = document.createElement("div");
            card.className = "effect-layer";
            card.addEventListener("click", () => {
                onOpenTool(layer.type, idx);
            });

            const head = document.createElement("div");
            head.className = "effect-layer-head";

            const title = document.createElement("strong");
            title.textContent = `${idx + 1}. ${EFFECT_SPECS[layer.type].label}`;

            const btns = document.createElement("div");
            btns.className = "layer-btns";

            const upBtn = document.createElement("button");
            upBtn.type = "button";
            upBtn.title = "Move up";
            upBtn.innerHTML = '<i class="ti ti-arrow-up"></i>';
            upBtn.disabled = idx === 0;
            upBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                onMoveLayer(item, idx, idx - 1);
            });

            const downBtn = document.createElement("button");
            downBtn.type = "button";
            downBtn.title = "Move down";
            downBtn.innerHTML = '<i class="ti ti-arrow-down"></i>';
            downBtn.disabled = idx === item.effectsList.length - 1;
            downBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                onMoveLayer(item, idx, idx + 1);
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.title = "Remove layer";
            delBtn.innerHTML = '<i class="ti ti-x"></i>';
            delBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                onRemoveLayer(item, idx);
            });

            btns.append(upBtn, downBtn, delBtn);
            head.append(title, btns);

            const detail = document.createElement("span");
            detail.className = "effect-layer-detail";
            detail.textContent = formatLayerSummary(layer);

            card.append(head, detail);
            layersWrap.appendChild(card);
        });
    }

    sidebar.appendChild(layersWrap);
}
