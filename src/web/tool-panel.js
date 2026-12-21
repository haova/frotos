import { EFFECT_SPECS } from "./specs.js";
import { renderCurveEditor } from "./curve-editor.js";

export function syncCropInputs(sidebar, layer) {
    if (!sidebar) return;
    for (const key of ["x", "y", "width", "height"]) {
        const input = sidebar.querySelector(`[data-control-key="${key}"]`);
        const valSpan = sidebar.querySelector(`[data-control-val="${key}"]`);
        if (input) input.value = layer[key];
        if (valSpan) valSpan.textContent = `${layer[key]}%`;
    }
}

export function renderToolPanel({
    sidebar,
    mainArea,
    item,
    activeTool,
    activeLayerIndex,
    onAddNewLayer,
    onDone,
    onPresetSelect,
    onRatioChange,
    onControlReset,
    onControlInput,
    onControlChange,
    onResetLayer,
    onRemoveLayer,
    activeCurveChannel = "rgb",
    onCurveChannelChange,
    onCurveInput,
    onCurveCommit
}) {
    if (!sidebar || !item || !activeTool) return false;
    const spec = EFFECT_SPECS[activeTool];
    const layer = item.effectsList[activeLayerIndex];
    if (!spec || !layer) return false;

    sidebar.innerHTML = "";

    const header = document.createElement("div");
    header.className = "panel-header";
    const title = document.createElement("h3");
    title.textContent = `${spec.label} #${activeLayerIndex + 1}`;
    const actions = document.createElement("div");
    actions.className = "panel-actions";

    const addBtn = document.createElement("button");
    addBtn.className = "btn";
    addBtn.type = "button";
    addBtn.textContent = "+ New";
    addBtn.title = `Add another ${spec.label} layer`;
    addBtn.addEventListener("click", onAddNewLayer);

    const doneBtn = document.createElement("button");
    doneBtn.className = "btn active";
    doneBtn.type = "button";
    doneBtn.textContent = "Done";
    doneBtn.addEventListener("click", () => onDone(item));

    actions.append(addBtn, doneBtn);
    header.append(title, actions);
    sidebar.appendChild(header);

    const panel = document.createElement("div");
    panel.className = "adjust-panel";

    if (spec.presets) {
        const presetRow = document.createElement("div");
        presetRow.className = "preset-row";
        for (const preset of spec.presets) {
            const pBtn = document.createElement("button");
            pBtn.className = "btn" + (layer[preset.key] === preset.value ? " active" : "");
            pBtn.type = "button";
            pBtn.textContent = preset.label;
            pBtn.addEventListener("click", () => onPresetSelect(item, layer, preset));
            presetRow.appendChild(pBtn);
        }
        panel.appendChild(presetRow);
    }

    if (activeTool === "crop") {
        const ratioRow = document.createElement("div");
        ratioRow.className = "adjust-row";
        const ratioLabel = document.createElement("label");
        ratioLabel.textContent = "Aspect Ratio";
        const presetRow = document.createElement("div");
        presetRow.className = "preset-row";

        const ratioInput = document.createElement("input");
        ratioInput.type = "text";
        ratioInput.className = "text-input";
        ratioInput.placeholder = "e.g. 16/9, 16:9, or 1.6";
        ratioInput.value = layer.ratio || "";

        const updateRatio = (val) => onRatioChange(item, layer, val);

        for (const rVal of spec.ratioPresets) {
            const rBtn = document.createElement("button");
            rBtn.className = "btn" + ((layer.ratio || "") === rVal ? " active" : "");
            rBtn.type = "button";
            rBtn.textContent = rVal || "Free";
            rBtn.addEventListener("click", async () => {
                ratioInput.value = rVal;
                presetRow.querySelectorAll(".btn").forEach((b) => b.classList.toggle("active", b === rBtn));
                await updateRatio(rVal);
            });
            presetRow.appendChild(rBtn);
        }

        ratioInput.addEventListener("change", () => {
            presetRow.querySelectorAll(".btn").forEach((b) => {
                b.classList.toggle("active", (b.textContent === "Free" ? "" : b.textContent) === ratioInput.value.trim());
            });
            updateRatio(ratioInput.value.trim());
        });

        ratioRow.append(ratioLabel, presetRow, ratioInput);
        panel.appendChild(ratioRow);
    }

    if (activeTool === "curve") {
        renderCurveEditor({
            container: panel,
            item,
            layer,
            activeChannel: activeCurveChannel,
            onChannelChange: (ch) => onCurveChannelChange?.(ch),
            onInput: () => onCurveInput?.(item, layer),
            onCommit: () => onCurveCommit?.(item, layer)
        });
    }

    for (const ctrl of spec.controls) {
        const row = document.createElement("div");
        row.className = "adjust-row";

        const val = layer[ctrl.key] ?? ctrl.default;
        const label = document.createElement("label");
        const nameSpan = document.createElement("span");
        nameSpan.textContent = ctrl.label;
        const valSpan = document.createElement("span");
        valSpan.dataset.controlVal = ctrl.key;
        valSpan.title = "Click to reset";
        valSpan.textContent = `${val}${ctrl.unit}`;

        const input = document.createElement("input");
        input.type = "range";
        input.min = ctrl.min;
        input.max = ctrl.max;
        input.value = val;
        input.dataset.controlKey = ctrl.key;

        valSpan.addEventListener("click", () => {
            input.value = ctrl.default;
            valSpan.textContent = `${ctrl.default}${ctrl.unit}`;
            onControlReset(item, layer, ctrl);
        });

        input.addEventListener("input", () => {
            const nextVal = Number(input.value);
            valSpan.textContent = `${nextVal}${ctrl.unit}`;
            onControlInput(item, layer, ctrl, nextVal);
        });

        input.addEventListener("change", () => {
            onControlChange(item);
        });

        label.append(nameSpan, valSpan);
        row.append(label, input);
        panel.appendChild(row);
    }

    const footer = document.createElement("div");
    footer.className = "preset-row";

    const resetBtn = document.createElement("button");
    resetBtn.className = "btn";
    resetBtn.type = "button";
    resetBtn.textContent = "Reset layer";
    resetBtn.addEventListener("click", () => onResetLayer(item, layer, spec));

    const removeBtn = document.createElement("button");
    removeBtn.className = "btn btn-danger";
    removeBtn.type = "button";
    removeBtn.textContent = "Remove layer";
    removeBtn.addEventListener("click", () => onRemoveLayer(item, activeLayerIndex));

    footer.append(resetBtn, removeBtn);
    panel.appendChild(footer);
    sidebar.appendChild(panel);
    return true;
}
