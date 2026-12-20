export function renderWideSection({ wideSection, loadedFiles, selectedId, onSelect, onRemove }) {
    if (!wideSection) return;
    wideSection.innerHTML = "";

    if (loadedFiles.length === 0) {
        wideSection.textContent = "No photos loaded";
        return;
    }

    for (const item of loadedFiles) {
        const card = document.createElement("div");
        card.className = "thumb-item" + (item.id === selectedId ? " selected" : "");
        card.addEventListener("click", () => onSelect(item));

        const removeBtn = document.createElement("button");
        removeBtn.className = "remove-btn";
        removeBtn.type = "button";
        removeBtn.title = "Remove";
        removeBtn.innerHTML = '<i class="ti ti-x"></i>';
        removeBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            onRemove(item);
        });

        const img = document.createElement("img");
        img.src = item.origUrl;
        img.alt = item.name;

        const label = document.createElement("span");
        label.textContent = item.name;

        card.append(removeBtn, img, label);
        wideSection.appendChild(card);
    }
}
