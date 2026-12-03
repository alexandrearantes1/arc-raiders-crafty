const input = document.getElementById("item-search");
const suggestions = document.getElementById("suggestions");
const statusMessage = document.getElementById("status");
const emptyState = document.getElementById("empty-state");
const tree = document.getElementById("tree");
const starterItems = document.getElementById("starter-items");
const starterList = document.querySelector(".starter-list");
const ingredientsTree = document.getElementById("ingredients-tree");
const usedTree = document.getElementById("used-tree");
const focusItem = document.getElementById("focus-item");
const itemUpgrades = document.getElementById("item-upgrades");
const upgradesList = document.getElementById("upgrades-list");
const title = document.getElementById("view-title");
const treeHint = document.getElementById("tree-hint");
const noIngredients = document.getElementById("no-ingredients");
const noUses = document.getElementById("no-uses");
const svgNamespace = "http://www.w3.org/2000/svg";

const STARTER_ITEMS = [
    "Mechanical Components",
    "Metal Parts",
    "Wires",
    "Rubber Parts",
    "Il Toro",
    "Herbal Bandage",
];

let searchTimer;
let activeSuggestion = -1;
let selectionRequest = 0;
let catalogPromise = null;

function itemIcon(category, name) {
    const normalized = (category || "").toLowerCase();
    if ((name || "").toLowerCase() === "metal parts") return "metal-parts";
    if (normalized.includes("recyclable")) return "scrap";
    if (normalized.includes("blueprint")) return "blueprint";
    if (normalized.includes("trinket")) return "relic";
    if (normalized === "key") return "key";
    if (normalized.includes("topside material")) return "crystal";
    if (normalized.includes("material") || normalized.includes("component") || normalized.includes("part")) return "components";
    if (normalized.includes("quest")) return "document";
    if (normalized.includes("grenade")) return "grenade";
    if (normalized.includes("augment")) return "augment";
    if (normalized.includes("nature")) return "leaf";
    if (normalized.includes("modification") || normalized === "mods") return "module";
    if (normalized.includes("gadget")) return "gadget";
    if (normalized.includes("regen")) return "medical";
    if (normalized.includes("trap")) return "trap";
    if (normalized.includes("utility")) return "utility";
    if (normalized.includes("ammo")) return "ammo";
    if (normalized.includes("shield")) return "shield";
    if (normalized.includes("shotgun")) return "shotgun";
    if (normalized.includes("sniper")) return "sniper";
    if (normalized.includes("pistol") || normalized.includes("hand cannon")) return "pistol";
    if (["rifle", "smg", "lmg", "weapon", "gun"].some((kind) => normalized.includes(kind))) return "rifle";
    if (normalized.includes("special")) return "arc-core";
    return "object";
}

function sequenceMatcherRatio(a, b) {
    const total = a.length + b.length;
    if (total === 0) return 1;
    const queue = [[0, a.length, 0, b.length]];
    let matched = 0;

    while (queue.length) {
        const [alo, ahi, blo, bhi] = queue.pop();
        let bestI = alo;
        let bestJ = blo;
        let bestLen = 0;
        let prev = new Int32Array(bhi - blo + 1);

        for (let i = alo; i < ahi; i++) {
            const curr = new Int32Array(bhi - blo + 1);
            const ch = a[i];
            for (let j = blo; j < bhi; j++) {
                if (ch === b[j]) {
                    const len = prev[j - blo] + 1;
                    curr[j - blo + 1] = len;
                    if (len > bestLen) {
                        bestLen = len;
                        bestI = i - len + 1;
                        bestJ = j - len + 1;
                    }
                }
            }
            prev = curr;
        }

        if (bestLen > 0) {
            matched += bestLen;
            if (alo < bestI && blo < bestJ) queue.push([alo, bestI, blo, bestJ]);
            if (bestI + bestLen < ahi && bestJ + bestLen < bhi) {
                queue.push([bestI + bestLen, ahi, bestJ + bestLen, bhi]);
            }
        }
    }

    return (2 * matched) / total;
}

function buildCatalogIndex(catalog) {
    const items = new Map();
    for (const record of catalog.items || []) {
        items.set(record.name, {
            category: record.category,
            rarity: record.rarity,
            wiki_url: record.wiki_url,
            source_url: record.source_url,
            icon_url: record.icon_url || null,
        });
    }

    const recipes = new Map();
    const uses = new Map();
    const seenUses = new Set();
    const unlocksByBlueprint = new Map();
    const seenUnlocks = new Set();

    for (const recipe of catalog.recipes || []) {
        const itemName = recipe.item;
        recipes.set(itemName, recipe.options || []);
        for (const option of recipe.options || []) {
            if (option.blueprint) {
                const unlockKey = `${option.blueprint}\0${itemName}`;
                if (!seenUnlocks.has(unlockKey)) {
                    seenUnlocks.add(unlockKey);
                    if (!unlocksByBlueprint.has(option.blueprint)) unlocksByBlueprint.set(option.blueprint, []);
                    unlocksByBlueprint.get(option.blueprint).push(itemName);
                }
            }
            for (const ingredient of option.ingredients || []) {
                const useKey = `${ingredient.name}\0${itemName}\0${ingredient.quantity}`;
                if (!seenUses.has(useKey)) {
                    seenUses.add(useKey);
                    if (!uses.has(ingredient.name)) uses.set(ingredient.name, []);
                    uses.get(ingredient.name).push([itemName, ingredient.quantity]);
                }
            }
        }
    }

    const upgradesByItem = new Map();
    const seenUpgrades = new Set();
    for (const upgrade of catalog.upgrades || []) {
        for (const requirement of upgrade.requirements || []) {
            const key = `${requirement.name}\0${upgrade.kind}\0${upgrade.target}\0${upgrade.level}\0${requirement.quantity}`;
            if (seenUpgrades.has(key)) continue;
            seenUpgrades.add(key);
            if (!upgradesByItem.has(requirement.name)) upgradesByItem.set(requirement.name, []);
            upgradesByItem.get(requirement.name).push({
                kind: upgrade.kind,
                target: upgrade.target,
                level: upgrade.level,
                label: upgrade.label,
                quantity: requirement.quantity,
                wiki_url: upgrade.wiki_url,
            });
        }
    }
    for (const entries of upgradesByItem.values()) {
        entries.sort((a, b) =>
            a.kind.localeCompare(b.kind)
            || a.target.toLowerCase().localeCompare(b.target.toLowerCase())
            || a.level - b.level
        );
    }

    return { items, recipes, uses, unlocksByBlueprint, upgradesByItem };
}

async function loadCatalog() {
    if (!catalogPromise) {
        catalogPromise = (async () => {
            let response;
            try {
                response = await fetch("data/catalog.json");
            } catch (error) {
                catalogPromise = null;
                throw new Error("Couldn't reach the item catalog. Please check your connection and try again.");
            }
            if (!response.ok) {
                catalogPromise = null;
                throw new Error(`Couldn't load the item catalog (HTTP ${response.status}).`);
            }
            const catalog = await response.json();
            return buildCatalogIndex(catalog);
        })();
    }
    return catalogPromise;
}

function itemDetails(index, name) {
    const details = index.items.get(name);
    return {
        name,
        icon: itemIcon(details.category, name),
        icon_url: details.icon_url,
        category: details.category,
        rarity: details.rarity,
        wiki_url: details.wiki_url,
        source_url: details.source_url,
    };
}

function rankItems(index, query, limit = 8) {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
        return [...index.items.keys()].slice(0, limit).map((name) => itemDetails(index, name));
    }

    const queryTokens = normalized.match(/[a-z0-9]+/g) || [];
    const ranked = [];
    let order = 0;

    for (const name of index.items.keys()) {
        const normalizedName = name.toLowerCase();
        let score;
        if (normalizedName.includes(normalized)) {
            score = 2 + normalized.length / normalizedName.length;
        } else {
            const nameTokens = normalizedName.trim().split(/\s+/);
            const tokenScores = queryTokens.map((token) =>
                Math.max(...nameTokens.map((nameToken) => sequenceMatcherRatio(token, nameToken)))
            );
            score = tokenScores.length
                ? tokenScores.reduce((sum, value) => sum + value, 0) / tokenScores.length
                : 0;
            score = Math.max(score, sequenceMatcherRatio(normalized, normalizedName));
            if (score < 0.68) {
                order++;
                continue;
            }
        }
        ranked.push([score, -order, itemDetails(index, name)]);
        order++;
    }

    ranked.sort((a, b) => (b[0] - a[0]) || (b[1] - a[1]));
    return ranked.slice(0, limit).map((match) => match[2]);
}

function findItem(index, query) {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return null;
    for (const name of index.items.keys()) {
        if (name.toLowerCase() === normalized) return name;
    }
    const matches = rankItems(index, query, 1);
    return matches.length ? matches[0].name : null;
}

function relatedItems(index, itemId, direction, ancestors = new Set()) {
    if (ancestors.has(itemId)) return [];
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(itemId);

    let entries;
    if (direction === "ingredients") {
        const firstOption = (index.recipes.get(itemId) || [])[0];
        entries = (firstOption ? firstOption.ingredients : []).map((entry) => [entry.name, entry.quantity]);
    } else if (direction === "used_in") {
        entries = index.uses.get(itemId) || [];
    } else {
        throw new Error(`Unknown item relationship direction: ${direction}`);
    }

    const nodes = entries.map(([childName, quantity]) => ({
        ...itemDetails(index, childName),
        quantity,
        children: relatedItems(index, childName, direction, nextAncestors),
    }));

    if (direction === "used_in") {
        for (const unlockedName of index.unlocksByBlueprint.get(itemId) || []) {
            if (nextAncestors.has(unlockedName)) continue;
            nodes.push({
                ...itemDetails(index, unlockedName),
                quantity: null,
                relation: "unlocks",
                children: relatedItems(index, unlockedName, direction, nextAncestors),
            });
        }
    }

    return nodes;
}

function recipeOptions(index, itemId) {
    const ancestors = new Set([itemId]);
    return (index.recipes.get(itemId) || []).map((option) => {
        const entry = {
            methods: option.methods,
            ingredients: (option.ingredients || []).map((ingredient) => ({
                ...itemDetails(index, ingredient.name),
                quantity: ingredient.quantity,
                children: relatedItems(index, ingredient.name, "ingredients", ancestors),
            })),
        };
        if (option.blueprint) {
            entry.blueprint = {
                ...itemDetails(index, option.blueprint),
                children: relatedItems(index, option.blueprint, "ingredients", ancestors),
            };
        }
        return entry;
    });
}

function getTreeData(index, query) {
    const name = findItem(index, query);
    if (!name) throw new Error("Item not found. Try another search.");
    return {
        item: itemDetails(index, name),
        ingredients: recipeOptions(index, name),
        used_in: relatedItems(index, name, "used_in"),
        upgrades: index.upgradesByItem.get(name) || [],
    };
}

function getStarterItems(index) {
    return STARTER_ITEMS
        .filter((name) => index.items.has(name))
        .map((name) => itemDetails(index, name));
}

function createSvgIcon(item) {
    const icon = document.createElementNS(svgNamespace, "svg");
    icon.classList.add("item-icon-svg");
    icon.setAttribute("viewBox", "0 0 64 64");
    icon.setAttribute("focusable", "false");
    const use = document.createElementNS(svgNamespace, "use");
    const iconName = /^[a-z][a-z0-9-]*$/.test(item.icon) ? item.icon : "object";
    use.setAttribute("href", `static/icons.svg#icon-${iconName}`);
    icon.append(use);
    return icon;
}

function transitionSlug(name) {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

function clearStarterTransitionState() {
    emptyState.removeAttribute("aria-busy");
    emptyState.style.viewTransitionName = "";
    if (!starterList) return;
    for (const card of starterList.querySelectorAll(".starter-item")) {
        card.classList.remove("is-selecting");
        card.style.viewTransitionName = "";
    }
}

function createItemIcon(item, className, eager = false) {
    const frame = document.createElement("span");
    frame.className = className;
    frame.dataset.rarity = (item.rarity || "unknown").toLowerCase();
    frame.setAttribute("aria-hidden", "true");

    if (item.icon_url) {
        const img = document.createElement("img");
        img.src = item.icon_url;
        img.alt = "";
        img.className = "item-icon-img";
        img.loading = eager ? "eager" : "lazy";
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        img.addEventListener("error", () => {
            img.replaceWith(createSvgIcon(item));
        }, { once: true });
        frame.append(img);
    } else {
        frame.append(createSvgIcon(item));
    }

    return frame;
}

function applyItemTransitionNames() {
    if (starterList) {
        for (const card of starterList.querySelectorAll(".starter-item")) {
            card.style.viewTransitionName = "";
        }
    }
    const items = [...tree.querySelectorAll("[data-item-name]")];
    const counts = new Map();
    for (const element of items) {
        const name = element.dataset.itemName;
        counts.set(name, (counts.get(name) || 0) + 1);
    }
    for (const element of items) {
        const name = element.dataset.itemName;
        const transitionName = transitionSlug(name);
        element.style.viewTransitionName = counts.get(name) === 1 ? `item-${transitionName}` : "none";
    }
}

function showStatus(heading, message, isError = false, isLoading = false) {
    emptyState.hidden = false;
    emptyState.classList.toggle("is-status-only", isError || isLoading);
    starterItems.hidden = isError || isLoading;
    statusMessage.hidden = false;
    statusMessage.classList.toggle("error", isError);
    statusMessage.classList.toggle("loading", isLoading);
    statusMessage.innerHTML = "";

    const icon = document.createElement("span");
    icon.className = "status-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = isLoading ? "◌" : isError ? "!" : "⌕";
    const content = document.createElement("div");
    const headingElement = document.createElement("strong");
    headingElement.textContent = heading;
    const messageElement = document.createElement("p");
    messageElement.textContent = message;
    content.append(headingElement, messageElement);
    statusMessage.append(icon, content);
    tree.hidden = true;
    treeHint.hidden = true;
}

function renderNode(node, parent, includeChildren = true, directBadge = "DIRECT") {
    const listItem = document.createElement("div");
    listItem.className = "branch-node";
    const button = document.createElement("button");
    button.className = includeChildren ? "branch-row" : "branch-row direct-branch-row";
    button.type = "button";
    button.dataset.itemName = node.name;
    let ariaLabel = `View ${node.name}`;
    if (!includeChildren && directBadge === "BLUEPRINT") {
        ariaLabel = `View ${node.name}, required blueprint`;
    } else if (node.relation === "unlocks") {
        ariaLabel = `View ${node.name}, unlocked by this blueprint`;
    } else if (node.quantity) {
        ariaLabel = `View ${node.name}, quantity ${node.quantity}`;
    }
    button.setAttribute("aria-label", ariaLabel);
    button.addEventListener("click", () => selectItem(node.name));

    const icon = createItemIcon(node, "node-icon");
    const copy = document.createElement("span");
    copy.className = "node-copy";
    const name = document.createElement("span");
    name.className = "node-name";
    name.textContent = node.name;
    const meta = document.createElement("span");
    meta.className = "node-meta";
    meta.textContent = node.category;
    copy.append(name, meta);
    if (!includeChildren) {
        const directTag = document.createElement("span");
        directTag.className = directBadge === "BLUEPRINT" ? "direct-tag blueprint-tag" : "direct-tag";
        directTag.textContent = directBadge;
        copy.append(directTag);
    }
    button.append(icon, copy);
    if (node.quantity) {
        const quantity = document.createElement("span");
        quantity.className = "node-quantity";
        quantity.textContent = `×${node.quantity}`;
        button.append(quantity);
    } else if (node.relation === "unlocks") {
        const unlockTag = document.createElement("span");
        unlockTag.className = "unlock-tag";
        unlockTag.textContent = "UNLOCKS";
        button.append(unlockTag);
    }
    listItem.append(button);
    if (includeChildren) {
        for (const child of node.children || []) renderNode(child, listItem);
    }
    parent.append(listItem);
}

function renderNodes(nodes, container, emptyMessage) {
    container.replaceChildren();
    for (const node of nodes) renderNode(node, container);
    emptyMessage.hidden = nodes.length > 0;
}

function appendDirectCard(container, item, badgeText, extraClass = "") {
    const directCard = document.createElement("div");
    directCard.className = extraClass ? `direct-ingredient ${extraClass}` : "direct-ingredient";
    renderNode(item, directCard, false, badgeText);

    if (item.children && item.children.length) {
        const details = document.createElement("details");
        details.className = "ingredient-dependencies";
        const summary = document.createElement("summary");
        summary.textContent = `Show ingredients to craft ${item.name}`;
        const dependencies = document.createElement("div");
        dependencies.className = "ingredient-dependencies-list branch-list";
        for (const child of item.children) renderNode(child, dependencies);
        details.append(summary, dependencies);
        directCard.append(details);
    }
    container.append(directCard);
}

function renderIngredientOptions(options, container, emptyMessage) {
    container.replaceChildren();
    for (const option of options) {
        const group = document.createElement("div");
        group.className = "recipe-option";
        const method = document.createElement("p");
        method.className = "recipe-method";
        method.textContent = option.methods.join(" / ");
        const ingredients = document.createElement("div");
        ingredients.className = "direct-ingredients";
        if (option.blueprint) {
            appendDirectCard(ingredients, option.blueprint, "BLUEPRINT", "blueprint-requirement");
        }
        for (const ingredient of option.ingredients) {
            appendDirectCard(ingredients, ingredient, "DIRECT");
        }
        group.append(method, ingredients);
        container.append(group);
    }
    emptyMessage.hidden = options.length > 0;
}

function renderUpgrades(upgrades) {
    upgradesList.replaceChildren();
    if (!Array.isArray(upgrades) || !upgrades.length) {
        itemUpgrades.hidden = true;
        return;
    }
    itemUpgrades.hidden = false;
    for (const upgrade of upgrades) {
        const row = document.createElement("a");
        row.className = "upgrade-row";
        row.dataset.kind = upgrade.kind;
        row.href = upgrade.wiki_url;
        row.target = "_blank";
        row.rel = "noopener noreferrer";

        const kind = document.createElement("span");
        kind.className = "upgrade-kind";
        kind.textContent = upgrade.kind === "outpost" ? "OUTPOST" : "WORKSHOP";

        const target = document.createElement("span");
        target.className = "upgrade-target";
        target.textContent = upgrade.label;

        const qty = document.createElement("span");
        qty.className = "upgrade-qty";
        qty.textContent = `×${upgrade.quantity}`;

        row.append(kind, target, qty);
        upgradesList.append(row);
    }
}

function renderItem(item, data) {
    emptyState.hidden = true;
    treeHint.hidden = false;
    tree.hidden = false;
    title.textContent = item.name;
    focusItem.replaceChildren();
    focusItem.dataset.itemName = item.name;
    focusItem.dataset.rarity = (item.rarity || "unknown").toLowerCase();

    const icon = createItemIcon(item, "focus-icon", true);
    const rarity = document.createElement("span");
    rarity.className = "focus-rarity";
    rarity.textContent = item.rarity;
    const name = document.createElement("strong");
    name.className = "focus-name";
    name.textContent = item.name;
    const category = document.createElement("span");
    category.className = "focus-category";
    category.textContent = item.category;
    const source = document.createElement("a");
    source.className = "focus-source";
    source.href = item.source_url || item.wiki_url;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = "Wiki source revision ↗";
    focusItem.append(icon, rarity, name, category, source);

    renderUpgrades(data.upgrades);
    renderIngredientOptions(data.ingredients, ingredientsTree, noIngredients);
    renderNodes(data.used_in, usedTree, noUses);
    if (!data.used_in.length) {
        noUses.textContent = data.upgrades && data.upgrades.length
            ? "No crafting recipes use this item — needed for upgrades."
            : "No known recipes use this item.";
    }
    applyItemTransitionNames();
}

async function selectItem(name, sourceCard = null) {
    const requestId = ++selectionRequest;
    input.value = name;
    suggestions.hidden = true;
    const hasCurrentTree = !tree.hidden;
    const fromStarterGrid = !hasCurrentTree && !emptyState.hidden && !starterItems.hidden;
    const matchedStarter = sourceCard || (starterList
        ? [...starterList.querySelectorAll(".starter-item")].find((card) => card.dataset.item === name)
        : null);

    if (hasCurrentTree) {
        tree.setAttribute("aria-busy", "true");
    } else if (fromStarterGrid) {
        clearStarterTransitionState();
        emptyState.setAttribute("aria-busy", "true");
        if (matchedStarter) matchedStarter.classList.add("is-selecting");
    }

    try {
        if (!hasCurrentTree && !fromStarterGrid) {
            showStatus("Mapping the crafting chain…", `Looking up ${name}`, false, true);
        }
        const index = await loadCatalog();
        const data = getTreeData(index, name);
        if (requestId !== selectionRequest) return;

        const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const canAnimate = (hasCurrentTree || fromStarterGrid) && Boolean(document.startViewTransition) && !prefersReducedMotion;

        if (fromStarterGrid && canAnimate && matchedStarter) {
            for (const card of starterList.querySelectorAll(".starter-item")) {
                card.style.viewTransitionName = "";
            }
            matchedStarter.style.viewTransitionName = `item-${transitionSlug(data.item.name)}`;
            emptyState.style.viewTransitionName = "empty-state";
        }

        const update = () => {
            clearStarterTransitionState();
            renderItem(data.item, data);
            tree.removeAttribute("aria-busy");
            if (!canAnimate && !prefersReducedMotion) {
                tree.classList.remove("tree-entering");
                void tree.offsetWidth;
                tree.classList.add("tree-entering");
                window.setTimeout(() => tree.classList.remove("tree-entering"), 480);
            }
        };

        if (canAnimate) {
            document.startViewTransition(update);
        } else {
            update();
        }
    } catch (error) {
        if (requestId !== selectionRequest) return;
        clearStarterTransitionState();
        tree.removeAttribute("aria-busy");
        showStatus("Couldn’t load that item.", error.message, true);
    }
}

function renderSuggestions(items) {
    suggestions.replaceChildren();
    activeSuggestion = -1;
    for (const item of items) {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "suggestion";
        option.setAttribute("role", "option");
        const info = document.createElement("span");
        info.className = "suggestion-info";
        const name = document.createElement("span");
        name.className = "suggestion-name";
        name.textContent = item.name;
        const icon = createItemIcon(item, "suggestion-icon");
        const category = document.createElement("span");
        category.className = "suggestion-meta";
        category.textContent = item.category;
        info.append(icon, name);
        option.append(info, category);
        option.addEventListener("click", () => selectItem(item.name));
        suggestions.append(option);
    }
    suggestions.hidden = items.length === 0;
}

input.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    const query = input.value.trim();
    if (!query) {
        suggestions.hidden = true;
        return;
    }
    searchTimer = window.setTimeout(async () => {
        try {
            const index = await loadCatalog();
            renderSuggestions(rankItems(index, query));
        } catch (error) {
            suggestions.hidden = true;
            showStatus("Search is unavailable.", error.message, true);
        }
    }, 140);
});

input.addEventListener("keydown", (event) => {
    const options = [...suggestions.querySelectorAll(".suggestion")];
    if (event.key === "ArrowDown" && options.length) {
        event.preventDefault();
        activeSuggestion = (activeSuggestion + 1) % options.length;
        options.forEach((option, index) => option.setAttribute("aria-selected", String(index === activeSuggestion)));
    } else if (event.key === "ArrowUp" && options.length) {
        event.preventDefault();
        activeSuggestion = (activeSuggestion - 1 + options.length) % options.length;
        options.forEach((option, index) => option.setAttribute("aria-selected", String(index === activeSuggestion)));
    } else if (event.key === "Enter") {
        event.preventDefault();
        if (activeSuggestion >= 0 && options[activeSuggestion]) options[activeSuggestion].click();
        else if (options.length) options[0].click();
        else if (input.value.trim()) selectItem(input.value.trim());
    } else if (event.key === "Escape") {
        suggestions.hidden = true;
    }
});

document.addEventListener("click", (event) => {
    if (!event.target.closest(".search-wrap")) suggestions.hidden = true;
});

document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
        event.preventDefault();
        input.focus();
    }
});

function renderStarterCards(items) {
    if (!starterList || !items.length) return;
    starterList.replaceChildren();
    items.forEach((item, index) => {
        const button = document.createElement("button");
        button.className = "starter-item";
        button.type = "button";
        button.dataset.item = item.name;
        button.dataset.itemName = item.name;
        button.dataset.rarity = (item.rarity || "unknown").toLowerCase();
        button.setAttribute("aria-label", `View ${item.name} (${item.rarity}, ${item.category})`);

        const number = document.createElement("span");
        number.className = "starter-number";
        number.textContent = String(index + 1).padStart(2, "0");

        const arrow = document.createElement("span");
        arrow.className = "starter-arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "↗";

        const icon = createItemIcon(item, "starter-icon", true);

        const rarity = document.createElement("span");
        rarity.className = "starter-rarity";
        rarity.textContent = item.rarity || "Unknown";

        const name = document.createElement("strong");
        name.className = "starter-name";
        name.textContent = item.name;

        const category = document.createElement("span");
        category.className = "starter-category";
        category.textContent = item.category;

        button.append(number, arrow, icon, rarity, name, category);
        button.addEventListener("click", () => selectItem(item.name, button));
        starterList.append(button);
    });
}

async function loadStarterItems() {
    try {
        const index = await loadCatalog();
        const items = getStarterItems(index);
        if (items.length) {
            renderStarterCards(items);
        }
    } catch (error) {
        // Keep the server-rendered starter buttons if hydration fails.
    }
}

document.querySelectorAll(".starter-item").forEach((button) => {
    button.addEventListener("click", () => selectItem(button.dataset.item, button));
});

loadStarterItems();
