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
const workspace = document.querySelector(".workspace");
const ingredientsPanel = document.querySelector(".ingredients-panel");
const usedPanel = document.querySelector(".used-panel");
const title = document.getElementById("view-title");
const treeHint = document.getElementById("tree-hint");
const noIngredients = document.getElementById("no-ingredients");
const noUses = document.getElementById("no-uses");
const sectionIndex = document.getElementById("section-index");
const modeTreeButton = document.getElementById("mode-tree");
const modeNonIngredientsButton = document.getElementById("mode-non-ingredients");
const nonIngredientsCount = document.getElementById("non-ingredients-count");
const nonIngredientsView = document.getElementById("non-ingredients-view");
const nonIngredientsSummary = document.getElementById("non-ingredients-summary");
const nonIngredientsReset = document.getElementById("non-ingredients-reset");
const nonIngredientsFilter = document.getElementById("non-ingredients-filter");
const nonIngredientsCategory = document.getElementById("non-ingredients-category");
const nonIngredientsRarity = document.getElementById("non-ingredients-rarity");
const nonIngredientsSort = document.getElementById("non-ingredients-sort");
const excludeUpgrades = document.getElementById("exclude-upgrades");
const excludeUpgradesCount = document.getElementById("exclude-upgrades-count");
const excludeBlueprints = document.getElementById("exclude-blueprints");
const excludeBlueprintsCount = document.getElementById("exclude-blueprints-count");
const nonIngredientsList = document.getElementById("non-ingredients-list");
const nonIngredientsSentinel = document.getElementById("non-ingredients-sentinel");
const nonIngredientsProgress = document.getElementById("non-ingredients-progress");
const nonIngredientsLoadMore = document.getElementById("non-ingredients-load-more");
const nonIngredientsEmpty = document.getElementById("non-ingredients-empty");
const svgNamespace = "http://www.w3.org/2000/svg";

const NON_INGREDIENTS_BATCH_SIZE = 36;

const STARTER_ITEMS = [
    "Mechanical Components",
    "Metal Parts",
    "Wires",
    "Rubber Parts",
    "Il Toro",
    "Herbal Bandage",
];

const RARITY_ORDER = {
    common: 1,
    uncommon: 2,
    rare: 3,
    epic: 4,
    legendary: 5,
    amplified: 6,
    unknown: 0,
};

let searchTimer;
let activeSuggestion = -1;
let selectionRequest = 0;
let catalogPromise = null;
let currentItemName = null;
let currentItemData = null;
let workspaceMode = "tree";
let nonIngredientItemsCache = null;
let totalCatalogCount = 0;
let nonIngredientsFiltersPopulated = false;
let nonIngredientsFiltered = [];
let nonIngredientsRenderedCount = 0;
let nonIngredientsObserver = null;
let nonIngredientsRenderGen = 0;
let activeFlightCleanups = [];
let slideTimer = 0;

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

function getNonIngredientItems(index) {
    const items = [];
    for (const name of index.items.keys()) {
        const usedIn = index.uses.get(name) || [];
        if (usedIn.some(([craftedItem]) => craftedItem !== name)) continue;
        items.push({
            ...itemDetails(index, name),
            craftable: index.recipes.has(name),
            upgrade_count: (index.upgradesByItem.get(name) || []).length,
            unlocks_count: (index.unlocksByBlueprint.get(name) || []).length,
        });
    }
    items.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    return items;
}

function hydrateNonIngredientMetadata(index) {
    nonIngredientItemsCache = getNonIngredientItems(index);
    totalCatalogCount = index.items.size;
    if (nonIngredientsCount) {
        nonIngredientsCount.textContent = String(nonIngredientItemsCache.length);
        nonIngredientsCount.hidden = false;
    }

    if (!nonIngredientsFiltersPopulated && nonIngredientsCategory && nonIngredientsRarity) {
        const categoryCounts = new Map();
        const rarityCounts = new Map();
        for (const item of nonIngredientItemsCache) {
            categoryCounts.set(item.category, (categoryCounts.get(item.category) || 0) + 1);
            const rarityKey = (item.rarity || "Unknown").toLowerCase();
            rarityCounts.set(rarityKey, (rarityCounts.get(rarityKey) || 0) + 1);
        }

        const categories = [...categoryCounts.keys()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
        for (const category of categories) {
            const option = document.createElement("option");
            option.value = category;
            option.textContent = `${category} (${categoryCounts.get(category)})`;
            nonIngredientsCategory.append(option);
        }

        const rarities = [...rarityCounts.keys()].sort(
            (a, b) => (RARITY_ORDER[a] ?? -1) - (RARITY_ORDER[b] ?? -1) || a.localeCompare(b)
        );
        for (const rarityKey of rarities) {
            const label = rarityKey.charAt(0).toUpperCase() + rarityKey.slice(1);
            const option = document.createElement("option");
            option.value = rarityKey;
            option.textContent = `${label} (${rarityCounts.get(rarityKey)})`;
            nonIngredientsRarity.append(option);
        }

        nonIngredientsFiltersPopulated = true;
    }

    if (excludeUpgradesCount) {
        const upgradeTotal = nonIngredientItemsCache.filter((item) => item.upgrade_count > 0).length;
        excludeUpgradesCount.textContent = `(${upgradeTotal})`;
    }
    if (excludeBlueprintsCount) {
        const blueprintTotal = nonIngredientItemsCache.filter((item) => item.unlocks_count > 0).length;
        excludeBlueprintsCount.textContent = `(${blueprintTotal})`;
    }
}

function updateWorkspaceModeButtons(mode) {
    workspaceMode = mode;
    const isTree = mode === "tree";
    if (modeTreeButton) {
        modeTreeButton.classList.toggle("is-active", isTree);
        modeTreeButton.setAttribute("aria-pressed", String(isTree));
    }
    if (modeNonIngredientsButton) {
        modeNonIngredientsButton.classList.toggle("is-active", !isTree);
        modeNonIngredientsButton.setAttribute("aria-pressed", String(!isTree));
    }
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

function clearStarterTransitionState() {
    emptyState.removeAttribute("aria-busy");
    if (!starterList) return;
    for (const card of starterList.querySelectorAll(".starter-item")) {
        card.classList.remove("is-selecting");
    }
}

function getIconFrame(element) {
    if (!element) return null;
    if (element.matches && element.matches(".node-icon, .focus-icon, .starter-icon, .non-ing-icon, .suggestion-icon")) {
        return element;
    }
    return element.querySelector
        ? element.querySelector(".node-icon, .focus-icon, .starter-icon, .non-ing-icon, .suggestion-icon")
        : null;
}

function cancelActiveFlights() {
    window.clearTimeout(slideTimer);
    for (const cleanup of activeFlightCleanups.splice(0)) {
        cleanup();
    }
    for (const token of document.querySelectorAll(".flying-token")) {
        token.remove();
    }
    for (const panel of [ingredientsPanel, usedPanel, itemUpgrades]) {
        if (panel) panel.classList.remove("slide-from-left", "slide-from-right", "slide-up");
    }
    if (focusItem) focusItem.classList.remove("has-landed");
    if (tree) {
        for (const row of tree.querySelectorAll(".branch-row.has-landed")) {
            row.classList.remove("has-landed");
        }
    }
}

function captureOutgoingFocus() {
    if (tree.hidden || !currentItemName || !currentItemData || !focusItem) return null;
    const icon = focusItem.querySelector(".focus-icon");
    if (!icon) return null;
    const rect = icon.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return { name: currentItemName, item: currentItemData, rect };
}

function findDestinationRow(name, preferredContainer) {
    const matchName = (el) => el.dataset && el.dataset.itemName === name;
    if (preferredContainer) {
        const directMatch = [...preferredContainer.querySelectorAll(":scope > .branch-node > .branch-row, .direct-branch-row")].find(matchName);
        if (directMatch) return directMatch;
        const containerMatch = [...preferredContainer.querySelectorAll(".branch-row[data-item-name]")].find(matchName);
        if (containerMatch) return containerMatch;
    }
    return [...tree.querySelectorAll(".branch-row[data-item-name]")].find(matchName) || null;
}

function buildJumpKeyframes(startRect, endRect, baseSize = 64, options = {}) {
    const { arcScale = 1 } = options;
    const s0 = startRect.width / baseSize;
    const s1 = endRect.width / baseSize;
    const sx = startRect.left + (startRect.width - baseSize) / 2;
    const sy = startRect.top + (startRect.height - baseSize) / 2;
    const ex = endRect.left + (endRect.width - baseSize) / 2;
    const ey = endRect.top + (endRect.height - baseSize) / 2;
    const dx = ex - sx;
    const dy = ey - sy;
    const dist = Math.hypot(dx, dy);
    const arcHeight = Math.min(14, Math.max(4, dist * 0.04)) * arcScale;
    const dir = Math.abs(dx) > 12 ? Math.sign(dx) : 0;
    const peakScale = Math.max(s0, s1) * 1.05;

    const steps = 20;
    const keyframes = [];
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        let x;
        let y;
        let scale;
        let rot;
        let shadowLift;

        if (t <= 0.88) {
            const u = t / 0.88;
            const ease = 1 - Math.pow(1 - u, 2.8);
            const lift = Math.sin(Math.PI * ease);
            x = sx + dx * ease;
            y = sy + dy * ease - lift * arcHeight;
            const baseScale = s0 + (s1 - s0) * ease;
            scale = baseScale + (peakScale - baseScale) * lift;
            rot = dir * 1.5 * lift;
            shadowLift = lift;
        } else {
            const v = (t - 0.88) / 0.12;
            x = ex;
            y = ey;
            scale = s1 * (1 + Math.sin(v * Math.PI) * (1 - v) * 0.045);
            rot = 0;
            shadowLift = 0;
        }

        keyframes.push({
            offset: t,
            transform: `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`,
            boxShadow: `0 ${Math.round(4 + shadowLift * 10)}px ${Math.round(12 + shadowLift * 16)}px rgba(0, 0, 0, ${(0.35 + shadowLift * 0.35).toFixed(2)}), 0 0 ${Math.round(10 + shadowLift * 12)}px rgba(24, 216, 245, ${(0.14 + shadowLift * 0.24).toFixed(2)})`,
        });
    }

    const duration = Math.round(Math.min(440, Math.max(300, 250 + dist * 0.26)));
    return { keyframes, duration };
}

function launchJumpFlight({
    item,
    startRect,
    destIcon,
    destCard,
    destHost = null,
    enterDir = 0,
    delay = 0,
    arcScale = 1,
}) {
    if (!startRect || !destIcon || startRect.width <= 0) return 0;
    const endRect = destIcon.getBoundingClientRect();
    if (endRect.width <= 0 || endRect.bottom < -80 || endRect.top > window.innerHeight + 80) return 0;
    if (Math.hypot(endRect.left - startRect.left, endRect.top - startRect.top) < 8) return 0;

    const baseSize = 64;
    const token = createItemIcon(item, "flying-token", true);
    document.body.append(token);
    destIcon.style.visibility = "hidden";

    if (typeof token.animate !== "function") {
        destIcon.style.visibility = "";
        token.remove();
        return 0;
    }

    const { keyframes, duration } = buildJumpKeyframes(startRect, endRect, baseSize, { arcScale });
    const animation = token.animate(keyframes, {
        duration,
        delay,
        easing: "linear",
        fill: "both",
    });
    const animations = [animation];

    const targetCard = destHost || destCard;
    if (targetCard && typeof targetCard.animate === "function") {
        const revealDelay = delay + Math.round(duration * 0.60);
        const revealDuration = Math.round(duration * 0.52);
        const isFocusCard = targetCard === focusItem;
        const offsetX = enterDir ? -enterDir * 16 : 0;

        const cardKeyframes = isFocusCard
            ? [
                { opacity: 0, transform: "translateY(10px) scale(0.91)" },
                { opacity: 1, transform: "translateY(-1px) scale(1.022)", offset: 0.58 },
                { opacity: 1, transform: "translateY(0.5px) scale(0.994)", offset: 0.82 },
                { opacity: 1, transform: "translateY(0) scale(1)" },
            ]
            : [
                { opacity: 0, transform: `translate3d(${offsetX}px, 4px, 0) scale(0.93)` },
                { opacity: 1, transform: `translate3d(${(offsetX * -0.1).toFixed(1)}px, 0, 0) scale(1.018)`, offset: 0.60 },
                { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
            ];

        animations.push(
            targetCard.animate(cardKeyframes, {
                duration: revealDuration,
                delay: revealDelay,
                easing: "cubic-bezier(.22, 1, .36, 1)",
                fill: "backwards",
            })
        );

        const textSelector = isFocusCard
            ? ".focus-rarity, .focus-name, .focus-category, .focus-source"
            : ".node-copy, .node-quantity, .unlock-tag";
        const textOffsetX = enterDir ? -enterDir * 8 : -6;
        const textKeyframes = isFocusCard
            ? [
                { opacity: 0, transform: "translateY(6px)" },
                { opacity: 1, transform: "translateY(0)" },
            ]
            : [
                { opacity: 0, transform: `translateX(${textOffsetX}px)` },
                { opacity: 1, transform: "translateX(0)" },
            ];

        targetCard.querySelectorAll(textSelector).forEach((el, index) => {
            if (typeof el.animate !== "function") return;
            animations.push(
                el.animate(textKeyframes, {
                    duration: 220,
                    delay: delay + Math.round(duration * 0.68) + index * 22,
                    easing: "cubic-bezier(.22, 1, .36, 1)",
                    fill: "backwards",
                })
            );
        });
    }

    let cleaned = false;
    let landingTimer = 0;
    const cleanup = (landed = false) => {
        if (cleaned) return;
        cleaned = true;
        if (landed) {
            animation.cancel();
        } else {
            for (const anim of animations) anim.cancel();
        }
        destIcon.style.visibility = "";
        token.remove();
        if (landed && destCard) {
            destCard.classList.add("has-landed");
            landingTimer = window.setTimeout(() => destCard.classList.remove("has-landed"), 440);
        } else {
            window.clearTimeout(landingTimer);
            if (destCard) destCard.classList.remove("has-landed");
        }
    };

    animation.onfinish = () => cleanup(true);
    animation.oncancel = () => cleanup(false);
    activeFlightCleanups.push(() => cleanup(false));
    return duration;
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

function showStatus(heading, message, isError = false, isLoading = false) {
    cancelActiveFlights();
    teardownNonIngredientsObserver();
    updateWorkspaceModeButtons("tree");
    if (sectionIndex) sectionIndex.textContent = "01 / ITEM INTEL";
    if (nonIngredientsView) nonIngredientsView.hidden = true;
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
    button.addEventListener("click", () => selectItem(node.name, button));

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
    currentItemName = item.name;
    currentItemData = item;
    teardownNonIngredientsObserver();
    updateWorkspaceModeButtons("tree");
    if (sectionIndex) sectionIndex.textContent = "01 / ITEM INTEL";
    if (nonIngredientsView) nonIngredientsView.hidden = true;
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
}

async function selectItem(name, sourceEl = null) {
    const requestId = ++selectionRequest;
    cancelActiveFlights();
    input.value = name;
    suggestions.hidden = true;
    const hasCurrentTree = !tree.hidden;
    const fromNonIngredients = Boolean(nonIngredientsView && !nonIngredientsView.hidden);
    const fromStarterGrid = !hasCurrentTree && !fromNonIngredients && !emptyState.hidden && !starterItems.hidden;
    const matchedStarter = sourceEl && sourceEl.classList && sourceEl.classList.contains("starter-item")
        ? sourceEl
        : (starterList
            ? [...starterList.querySelectorAll(".starter-item")].find((card) => card.dataset.item === name)
            : null);

    const sourceNode = sourceEl || (fromStarterGrid ? matchedStarter : null);
    const sourceIcon = getIconFrame(sourceNode);
    let sourceRect = sourceIcon ? sourceIcon.getBoundingClientRect() : null;
    if (sourceRect && (sourceRect.width <= 0 || sourceRect.bottom < -80 || sourceRect.top > window.innerHeight + 80)) {
        sourceRect = null;
    }

    let jumpDirection = 0;
    if (sourceNode && sourceNode.closest) {
        if (sourceNode.closest(".ingredients-panel")) jumpDirection = 1;
        else if (sourceNode.closest(".used-panel")) jumpDirection = -1;
    }

    const outgoingFocus = hasCurrentTree ? captureOutgoingFocus() : null;

    if (hasCurrentTree) {
        tree.setAttribute("aria-busy", "true");
    } else if (fromStarterGrid) {
        clearStarterTransitionState();
        emptyState.setAttribute("aria-busy", "true");
        if (matchedStarter) matchedStarter.classList.add("is-selecting");
    }

    try {
        if (!hasCurrentTree && !fromStarterGrid && !fromNonIngredients) {
            showStatus("Mapping the crafting chain…", `Looking up ${name}`, false, true);
        }
        const index = await loadCatalog();
        const data = getTreeData(index, name);
        if (requestId !== selectionRequest) return;

        clearStarterTransitionState();
        renderItem(data.item, data);
        tree.removeAttribute("aria-busy");

        if (workspace && (fromNonIngredients || focusItem.getBoundingClientRect().top < 0)) {
            const wsRect = workspace.getBoundingClientRect();
            if (wsRect.top < 0) {
                window.scrollTo({ top: Math.max(0, window.scrollY + wsRect.top - 18), behavior: "auto" });
            }
            if (sourceRect) {
                const clampedTop = Math.min(window.innerHeight - 80, Math.max(20, sourceRect.top));
                sourceRect = {
                    left: sourceRect.left,
                    top: clampedTop,
                    width: sourceRect.width,
                    height: sourceRect.height,
                    right: sourceRect.left + sourceRect.width,
                    bottom: clampedTop + sourceRect.height,
                };
            }
        }

        const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (!prefersReducedMotion) {
            let incomingDuration = 0;
            const destFocusIcon = focusItem.querySelector(".focus-icon");
            if (sourceRect && destFocusIcon) {
                incomingDuration = launchJumpFlight({
                    item: data.item,
                    startRect: sourceRect,
                    destIcon: destFocusIcon,
                    destCard: focusItem,
                    destHost: focusItem,
                    delay: 0,
                    arcScale: 1,
                });
            }

            if (outgoingFocus && outgoingFocus.name !== data.item.name) {
                const preferredPanel = jumpDirection === 1
                    ? usedTree
                    : jumpDirection === -1
                        ? ingredientsTree
                        : null;
                const destRow = findDestinationRow(outgoingFocus.name, preferredPanel);
                const destRowIcon = destRow ? getIconFrame(destRow) : null;
                if (destRowIcon) {
                    const destRowRect = destRowIcon.getBoundingClientRect();
                    const destHost = destRow.closest(".direct-ingredient") || destRow;
                    launchJumpFlight({
                        item: outgoingFocus.item,
                        startRect: outgoingFocus.rect,
                        destIcon: destRowIcon,
                        destCard: destRow,
                        destHost,
                        enterDir: jumpDirection || Math.sign(destRowRect.left - outgoingFocus.rect.left),
                        delay: 20,
                        arcScale: 0.75,
                    });
                }
            }

            if (ingredientsPanel) ingredientsPanel.classList.add("slide-from-left");
            if (usedPanel) usedPanel.classList.add("slide-from-right");
            if (itemUpgrades && !itemUpgrades.hidden) {
                if (incomingDuration > 0 && typeof itemUpgrades.animate === "function") {
                    const upgradesAnim = itemUpgrades.animate(
                        [
                            { opacity: 0, transform: "translateY(10px) scale(0.97)" },
                            { opacity: 1, transform: "translateY(0) scale(1)" },
                        ],
                        {
                            duration: 280,
                            delay: Math.round(incomingDuration * 0.66),
                            easing: "cubic-bezier(.22, 1, .36, 1)",
                            fill: "backwards",
                        }
                    );
                    activeFlightCleanups.push(() => upgradesAnim.cancel());
                } else {
                    itemUpgrades.classList.add("slide-up");
                }
            }
            slideTimer = window.setTimeout(() => {
                for (const panel of [ingredientsPanel, usedPanel, itemUpgrades]) {
                    if (panel) panel.classList.remove("slide-from-left", "slide-from-right", "slide-up");
                }
            }, 340);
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
        option.addEventListener("click", () => selectItem(item.name, option));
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
    if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
        event.preventDefault();
        input.focus();
    }
});

function createNonIngredientCard(item) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "non-ing-card";
    button.dataset.itemName = item.name;
    button.dataset.rarity = (item.rarity || "unknown").toLowerCase();
    button.setAttribute("aria-label", `View ${item.name} (${item.rarity || "Unknown"}, ${item.category})`);
    button.addEventListener("click", () => selectItem(item.name, button));

    const icon = createItemIcon(item, "non-ing-icon", false);

    const copy = document.createElement("span");
    copy.className = "non-ing-copy";
    const name = document.createElement("span");
    name.className = "non-ing-name";
    name.textContent = item.name;
    const meta = document.createElement("span");
    meta.className = "non-ing-meta";
    meta.textContent = `${item.category} · ${item.rarity || "Unknown"}`;
    copy.append(name, meta);

    const right = document.createElement("span");
    right.className = "non-ing-side";
    if (item.upgrade_count > 0 || item.unlocks_count > 0) {
        const badges = document.createElement("span");
        badges.className = "non-ing-badges";
        if (item.upgrade_count > 0) {
            const badge = document.createElement("span");
            badge.className = "non-ing-badge badge-upgrade";
            badge.textContent = "UPGRADE";
            badges.append(badge);
        }
        if (item.unlocks_count > 0) {
            const badge = document.createElement("span");
            badge.className = "non-ing-badge badge-unlocks";
            badge.textContent = "UNLOCKS";
            badges.append(badge);
        }
        right.append(badges);
    }

    const arrow = document.createElement("span");
    arrow.className = "non-ing-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "↗";
    right.append(arrow);

    button.append(icon, copy, right);
    return button;
}

function teardownNonIngredientsObserver() {
    nonIngredientsRenderGen++;
    if (nonIngredientsObserver && nonIngredientsSentinel) {
        nonIngredientsObserver.unobserve(nonIngredientsSentinel);
    }
}

function ensureNonIngredientsObserver() {
    if (nonIngredientsObserver || !("IntersectionObserver" in window)) return;
    nonIngredientsObserver = new IntersectionObserver(
        (entries) => {
            if (workspaceMode !== "non-ingredients") return;
            if (entries.some((entry) => entry.isIntersecting)) {
                appendNextNonIngredientsBatch();
            }
        },
        { root: null, rootMargin: "320px 0px", threshold: 0 }
    );
}

function updateNonIngredientsSentinel() {
    if (!nonIngredientsSentinel) return;
    const total = nonIngredientsFiltered.length;
    if (total === 0) {
        nonIngredientsSentinel.hidden = true;
        nonIngredientsSentinel.classList.remove("is-complete");
        if (nonIngredientsObserver) nonIngredientsObserver.unobserve(nonIngredientsSentinel);
        return;
    }

    if (nonIngredientsRenderedCount < total) {
        nonIngredientsSentinel.hidden = false;
        nonIngredientsSentinel.classList.remove("is-complete");
        if (nonIngredientsProgress) {
            nonIngredientsProgress.textContent = `Loaded ${nonIngredientsRenderedCount} of ${total} · Scroll for more`;
        }
        if (nonIngredientsLoadMore) nonIngredientsLoadMore.hidden = false;
        ensureNonIngredientsObserver();
        if (nonIngredientsObserver) nonIngredientsObserver.observe(nonIngredientsSentinel);
    } else {
        if (nonIngredientsObserver) nonIngredientsObserver.unobserve(nonIngredientsSentinel);
        if (nonIngredientsLoadMore) nonIngredientsLoadMore.hidden = true;
        if (total > NON_INGREDIENTS_BATCH_SIZE) {
            nonIngredientsSentinel.hidden = false;
            nonIngredientsSentinel.classList.add("is-complete");
            if (nonIngredientsProgress) {
                nonIngredientsProgress.textContent = `All ${total} items loaded`;
            }
        } else {
            nonIngredientsSentinel.hidden = true;
            nonIngredientsSentinel.classList.remove("is-complete");
        }
    }
}

function scheduleSentinelFillCheck(gen) {
    window.requestAnimationFrame(() => {
        if (
            gen !== nonIngredientsRenderGen
            || workspaceMode !== "non-ingredients"
            || !nonIngredientsView
            || nonIngredientsView.hidden
            || nonIngredientsRenderedCount >= nonIngredientsFiltered.length
            || !nonIngredientsSentinel
        ) {
            return;
        }
        if (nonIngredientsSentinel.getBoundingClientRect().top <= window.innerHeight + 320) {
            appendNextNonIngredientsBatch();
        }
    });
}

function appendNextNonIngredientsBatch() {
    if (workspaceMode !== "non-ingredients" || !nonIngredientsList) return;
    if (nonIngredientsRenderedCount >= nonIngredientsFiltered.length) return;

    const batch = nonIngredientsFiltered.slice(
        nonIngredientsRenderedCount,
        nonIngredientsRenderedCount + NON_INGREDIENTS_BATCH_SIZE
    );
    const fragment = document.createDocumentFragment();
    for (const item of batch) {
        fragment.append(createNonIngredientCard(item));
    }
    nonIngredientsList.append(fragment);
    nonIngredientsRenderedCount += batch.length;
    updateNonIngredientsSentinel();

    if (nonIngredientsRenderedCount < nonIngredientsFiltered.length) {
        scheduleSentinelFillCheck(nonIngredientsRenderGen);
    }
}

function renderNonIngredientsList() {
    if (!nonIngredientItemsCache || !nonIngredientsList) return;
    const textFilter = (nonIngredientsFilter ? nonIngredientsFilter.value : "").trim().toLowerCase();
    const categoryFilter = nonIngredientsCategory ? nonIngredientsCategory.value : "";
    const rarityFilter = nonIngredientsRarity ? nonIngredientsRarity.value : "";
    const sortMode = nonIngredientsSort ? nonIngredientsSort.value : "name";
    const hideUpgrades = Boolean(excludeUpgrades && excludeUpgrades.checked);
    const hideBlueprints = Boolean(excludeBlueprints && excludeBlueprints.checked);

    const filtered = nonIngredientItemsCache.filter((item) => {
        if (textFilter) {
            const nameMatches = item.name.toLowerCase().includes(textFilter);
            const categoryMatches = item.category.toLowerCase().includes(textFilter);
            if (!nameMatches && !categoryMatches) return false;
        }
        if (categoryFilter && item.category !== categoryFilter) return false;
        if (rarityFilter && (item.rarity || "Unknown").toLowerCase() !== rarityFilter) return false;
        if (hideUpgrades && item.upgrade_count > 0) return false;
        if (hideBlueprints && item.unlocks_count > 0) return false;
        return true;
    });

    filtered.sort((a, b) => {
        if (sortMode === "category") {
            return a.category.toLowerCase().localeCompare(b.category.toLowerCase())
                || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
        }
        if (sortMode === "rarity-desc") {
            const diff = (RARITY_ORDER[(b.rarity || "unknown").toLowerCase()] ?? -1)
                - (RARITY_ORDER[(a.rarity || "unknown").toLowerCase()] ?? -1);
            return diff || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
        }
        if (sortMode === "rarity-asc") {
            const diff = (RARITY_ORDER[(a.rarity || "unknown").toLowerCase()] ?? -1)
                - (RARITY_ORDER[(b.rarity || "unknown").toLowerCase()] ?? -1);
            return diff || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
        }
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });

    const isFiltered = Boolean(
        textFilter || categoryFilter || rarityFilter || hideUpgrades || hideBlueprints || sortMode !== "name"
    );
    if (nonIngredientsSummary) {
        nonIngredientsSummary.textContent = isFiltered
            ? `Showing ${filtered.length} of ${nonIngredientItemsCache.length} non-ingredient items (${totalCatalogCount} total)`
            : `${filtered.length} items not used as a crafting ingredient (out of ${totalCatalogCount} total)`;
    }
    if (nonIngredientsReset) {
        nonIngredientsReset.hidden = !isFiltered;
    }

    nonIngredientsRenderGen++;
    nonIngredientsFiltered = filtered;
    nonIngredientsRenderedCount = 0;
    nonIngredientsList.replaceChildren();
    if (nonIngredientsEmpty) {
        nonIngredientsEmpty.hidden = filtered.length > 0;
    }
    if (filtered.length > 0) {
        appendNextNonIngredientsBatch();
    } else {
        updateNonIngredientsSentinel();
    }
}

async function showNonIngredientsView() {
    cancelActiveFlights();
    updateWorkspaceModeButtons("non-ingredients");
    if (sectionIndex) sectionIndex.textContent = "02 / NON-INGREDIENT INDEX";
    title.textContent = "Non-ingredient items";
    suggestions.hidden = true;
    emptyState.hidden = true;
    tree.hidden = true;
    treeHint.hidden = true;
    if (nonIngredientsView) nonIngredientsView.hidden = false;

    try {
        const index = await loadCatalog();
        hydrateNonIngredientMetadata(index);
        if (workspaceMode !== "non-ingredients") return;
        renderNonIngredientsList();
    } catch (error) {
        if (workspaceMode !== "non-ingredients") return;
        showStatus("Couldn’t load non-ingredient items.", error.message, true);
    }
}

function showTreeView() {
    cancelActiveFlights();
    teardownNonIngredientsObserver();
    updateWorkspaceModeButtons("tree");
    if (nonIngredientsView) nonIngredientsView.hidden = true;
    if (sectionIndex) sectionIndex.textContent = "01 / ITEM INTEL";

    if (currentItemName) {
        emptyState.hidden = true;
        tree.hidden = false;
        treeHint.hidden = false;
        title.textContent = currentItemName;
    } else {
        tree.hidden = true;
        treeHint.hidden = true;
        if (statusMessage.classList.contains("error") || statusMessage.classList.contains("loading")) {
            showStatus("Your next run starts here.", "Search an item or choose a starting point.");
        } else {
            emptyState.hidden = false;
            emptyState.classList.remove("is-status-only");
            starterItems.hidden = false;
            statusMessage.hidden = false;
        }
        title.textContent = "Pick an item to get started";
    }
}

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
        hydrateNonIngredientMetadata(index);
        const items = getStarterItems(index);
        if (items.length) {
            renderStarterCards(items);
        }
    } catch (error) {
        // Keep the server-rendered starter buttons if hydration fails.
    }
}

if (modeTreeButton) {
    modeTreeButton.addEventListener("click", showTreeView);
}
if (modeNonIngredientsButton) {
    modeNonIngredientsButton.addEventListener("click", showNonIngredientsView);
}
if (nonIngredientsFilter) {
    nonIngredientsFilter.addEventListener("input", renderNonIngredientsList);
}
for (const control of [
    nonIngredientsCategory,
    nonIngredientsRarity,
    nonIngredientsSort,
    excludeUpgrades,
    excludeBlueprints,
]) {
    if (control) {
        control.addEventListener("change", renderNonIngredientsList);
    }
}
if (nonIngredientsReset) {
    nonIngredientsReset.addEventListener("click", () => {
        if (nonIngredientsFilter) nonIngredientsFilter.value = "";
        if (nonIngredientsCategory) nonIngredientsCategory.value = "";
        if (nonIngredientsRarity) nonIngredientsRarity.value = "";
        if (nonIngredientsSort) nonIngredientsSort.value = "name";
        if (excludeUpgrades) excludeUpgrades.checked = false;
        if (excludeBlueprints) excludeBlueprints.checked = false;
        renderNonIngredientsList();
    });
}

if (nonIngredientsLoadMore) {
    nonIngredientsLoadMore.addEventListener("click", appendNextNonIngredientsBatch);
}
if (!("IntersectionObserver" in window)) {
    window.addEventListener(
        "scroll",
        () => {
            if (
                workspaceMode !== "non-ingredients"
                || !nonIngredientsSentinel
                || nonIngredientsSentinel.hidden
                || nonIngredientsRenderedCount >= nonIngredientsFiltered.length
            ) {
                return;
            }
            if (nonIngredientsSentinel.getBoundingClientRect().top <= window.innerHeight + 320) {
                appendNextNonIngredientsBatch();
            }
        },
        { passive: true }
    );
}

document.querySelectorAll(".starter-item").forEach((button) => {
    button.addEventListener("click", () => selectItem(button.dataset.item, button));
});

loadStarterItems();
