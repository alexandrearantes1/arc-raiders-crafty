const searchWrap = document.querySelector(".search-wrap");
const input = document.getElementById("item-search");
const searchClear = document.getElementById("search-clear");
const quickSearchFab = document.getElementById("quick-search-fab");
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
const DEFAULT_SEARCH_PLACEHOLDER = "Search an item… (try mc, sgp)";
const RECENT_ITEMS_KEY = "crafty.recentItems.v1";
const MAX_RECENT_ITEMS = 6;
const CARD_TRANSITION_STYLE = "flip"; // "flip" | "morph"

function getCardTransitionStyle() {
    const param = new URLSearchParams(window.location.search).get("anim");
    if (param === "morph" || param === "flip") return param;
    return CARD_TRANSITION_STYLE;
}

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
let catalogIndex = null;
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
let capturedSeedChar = "";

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
            catalogIndex = buildCatalogIndex(catalog);
            return catalogIndex;
        })();
    }
    return catalogPromise;
}

function loadRecentItemNames() {
    try {
        const raw = window.localStorage.getItem(RECENT_ITEMS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === "string") : [];
    } catch (error) {
        return [];
    }
}

function saveRecentItemNames(names) {
    try {
        window.localStorage.setItem(RECENT_ITEMS_KEY, JSON.stringify(names.slice(0, MAX_RECENT_ITEMS)));
    } catch (error) {
        // Ignore storage quota or private-mode restrictions.
    }
}

function pushRecentItem(name) {
    if (!name) return;
    const next = [name, ...loadRecentItemNames().filter((entry) => entry !== name)].slice(0, MAX_RECENT_ITEMS);
    saveRecentItemNames(next);
}

function clearRecentItems() {
    try {
        window.localStorage.removeItem(RECENT_ITEMS_KEY);
    } catch (error) {
        // Ignore storage errors.
    }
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

function matchesOrderedPrefixes(queryTokens, nameTokens) {
    if (queryTokens.length < 2 || queryTokens.length > nameTokens.length) return false;
    let tokenIdx = 0;
    for (const queryToken of queryTokens) {
        while (tokenIdx < nameTokens.length && !nameTokens[tokenIdx].startsWith(queryToken)) {
            tokenIdx++;
        }
        if (tokenIdx >= nameTokens.length) return false;
        tokenIdx++;
    }
    return true;
}

function rankItems(index, query, limit = 8) {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
        return [...index.items.keys()].slice(0, limit).map((name) => itemDetails(index, name));
    }

    const queryTokens = normalized.match(/[a-z0-9]+/g) || [];
    const compactQuery = queryTokens.join("");
    const ranked = [];
    let order = 0;

    for (const name of index.items.keys()) {
        const normalizedName = name.toLowerCase();
        const nameTokens = normalizedName.match(/[a-z0-9]+/g) || [];
        const initials = nameTokens.map((token) => token[0]).join("");
        const usesCount = (index.uses.get(name) || []).length;
        const isStarter = STARTER_ITEMS.includes(name);
        let score;

        if (normalizedName === normalized) {
            score = 4.0;
        } else if (normalizedName.startsWith(normalized)) {
            score = 3.0 + normalized.length / normalizedName.length;
        } else if (queryTokens.length === 1 && nameTokens.some((token) => token.startsWith(normalized))) {
            score = 2.7 + normalized.length / normalizedName.length;
        } else if (matchesOrderedPrefixes(queryTokens, nameTokens)) {
            score = 2.6 + normalized.length / normalizedName.length;
        } else if (compactQuery.length >= 2 && nameTokens.length >= 2 && initials === compactQuery) {
            score = 2.45
                + Math.min(0.14, Math.log1p(usesCount) * 0.03)
                + (isStarter ? 0.06 : 0)
                + (compactQuery.length / normalizedName.length) * 0.05;
        } else if (compactQuery.length >= 2 && nameTokens.length >= 2 && initials.startsWith(compactQuery)) {
            score = 2.2
                + (compactQuery.length / initials.length) * 0.15
                + Math.min(0.08, Math.log1p(usesCount) * 0.02);
        } else if (normalizedName.includes(normalized)) {
            score = 2.0 + normalized.length / normalizedName.length;
        } else {
            const rawTokens = normalizedName.trim().split(/\s+/);
            const tokenScores = queryTokens.map((token) =>
                Math.max(...rawTokens.map((nameToken) => sequenceMatcherRatio(token, nameToken)))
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

function getCardFrame(element) {
    if (!element) return null;
    const directCard = element.closest ? element.closest(".direct-ingredient") : null;
    if (directCard && !directCard.querySelector("details[open]")) {
        return directCard;
    }
    return element;
}

function cancelActiveFlights() {
    window.clearTimeout(slideTimer);
    for (const cleanup of activeFlightCleanups.splice(0)) {
        cleanup();
    }
    for (const el of document.querySelectorAll(".flying-token, .morph-frame")) {
        el.remove();
    }
    for (const panel of [ingredientsPanel, usedPanel, itemUpgrades]) {
        if (panel) panel.classList.remove("slide-from-left", "slide-from-right", "slide-up");
    }
    if (focusItem) {
        focusItem.classList.remove("has-landed");
        focusItem.style.visibility = "";
    }
    if (tree) {
        for (const row of tree.querySelectorAll(".has-landed")) {
            row.classList.remove("has-landed");
        }
        for (const el of tree.querySelectorAll("[style*='visibility']")) {
            el.style.visibility = "";
        }
    }
}

function captureCardSnapshot(cardEl) {
    if (!cardEl || !cardEl.getBoundingClientRect) return null;
    const cardRect = cardEl.getBoundingClientRect();
    if (cardRect.width <= 0 || cardRect.height <= 0) return null;

    const iconEl = getIconFrame(cardEl);
    const nameEl = cardEl.querySelector(".node-name, .focus-name, .starter-name, .non-ing-name");
    const catEl = cardEl.querySelector(".node-meta, .focus-category, .starter-category, .non-ing-meta");
    const rarityEl = cardEl.querySelector(".focus-rarity");
    const sourceEl = cardEl.querySelector(".focus-source");

    const rectOf = (el) => {
        if (!el || !el.getBoundingClientRect) return null;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 ? rect : null;
    };
    const fontOf = (el, fallback) => (el ? parseFloat(window.getComputedStyle(el).fontSize) || fallback : fallback);

    return {
        cardRect,
        iconRect: rectOf(iconEl),
        nameRect: rectOf(nameEl),
        catRect: rectOf(catEl),
        rarityRect: rectOf(rarityEl),
        sourceRect: rectOf(sourceEl),
        nameFontSize: fontOf(nameEl, 12),
        catFontSize: fontOf(catEl, 10),
    };
}

function shiftRectY(rect, dy) {
    if (!rect) return null;
    return {
        left: rect.left,
        top: rect.top + dy,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom + dy,
    };
}

function shiftSnapshotY(snap, dy) {
    if (!snap || dy === 0) return snap;
    return {
        ...snap,
        cardRect: shiftRectY(snap.cardRect, dy),
        iconRect: shiftRectY(snap.iconRect, dy),
        nameRect: shiftRectY(snap.nameRect, dy),
        catRect: shiftRectY(snap.catRect, dy),
        rarityRect: shiftRectY(snap.rarityRect, dy),
        sourceRect: shiftRectY(snap.sourceRect, dy),
    };
}

function captureOutgoingFocus() {
    if (tree.hidden || !currentItemName || !currentItemData || !focusItem) return null;
    const snap = captureCardSnapshot(focusItem);
    if (!snap || !snap.iconRect) return null;
    return { name: currentItemName, item: currentItemData, ...snap };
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

function launchPhysicalCardMorph({
    item,
    startSnap,
    destCard,
    isFocus = false,
    isOutgoing = false,
    delay = 0,
}) {
    const destSnap = captureCardSnapshot(destCard);
    if (!destSnap || !destSnap.iconRect) return 0;

    const { cardRect: destCardRect, iconRect: destIconRect } = destSnap;
    if (destCardRect.bottom < -80 || destCardRect.top > window.innerHeight + 80) {
        return 0;
    }

    const fromCompact = !startSnap || !startSnap.cardRect;
    const startCardRect = fromCompact
        ? {
            left: destCardRect.left + (destCardRect.width - Math.min(destCardRect.width * 0.62, 150)) / 2,
            top: destIconRect.top - 16,
            width: Math.min(destCardRect.width * 0.62, 150),
            height: destIconRect.height + 38,
        }
        : startSnap.cardRect;
    const startIconRect = fromCompact ? destIconRect : (startSnap.iconRect || destIconRect);

    const dx = destCardRect.left + destCardRect.width / 2 - (startCardRect.left + startCardRect.width / 2);
    const dy = destCardRect.top + destCardRect.height / 2 - (startCardRect.top + startCardRect.height / 2);
    const dw = Math.abs(destCardRect.width - startCardRect.width);
    const dh = Math.abs(destCardRect.height - startCardRect.height);
    const dist = Math.hypot(dx, dy);
    if (!fromCompact && dist < 8 && dw < 8 && dh < 8) {
        return 0;
    }

    const duration = fromCompact
        ? 210
        : Math.round(Math.min(330, Math.max(230, 195 + dist * 0.20)));

    const frame = document.createElement("div");
    frame.className = isOutgoing ? "morph-frame is-outgoing" : "morph-frame";
    frame.dataset.rarity = (item.rarity || "unknown").toLowerCase();
    frame.setAttribute("aria-hidden", "true");

    const plate = document.createElement("div");
    plate.className = "morph-plate";
    const surface = document.createElement("div");
    surface.className = "morph-surface";
    const sheen = document.createElement("div");
    sheen.className = "morph-sheen";
    surface.append(sheen);
    plate.append(surface);
    frame.append(plate);

    if (typeof frame.animate !== "function" || typeof plate.animate !== "function") {
        return 0;
    }

    document.body.append(frame);
    destCard.style.visibility = "hidden";

    const easing = "cubic-bezier(.22, 1, .36, 1)";
    const timing = { duration, delay, easing, fill: "both" };
    const bLeft = isOutgoing ? 2.5 : 1;
    const bTop = 1;
    const animations = [];

    const frameAnim = frame.animate(
        [
            {
                transform: `translate3d(${startCardRect.left.toFixed(2)}px, ${startCardRect.top.toFixed(2)}px, 0)`,
                width: `${startCardRect.width.toFixed(2)}px`,
                height: `${startCardRect.height.toFixed(2)}px`,
            },
            {
                transform: `translate3d(${destCardRect.left.toFixed(2)}px, ${destCardRect.top.toFixed(2)}px, 0)`,
                width: `${destCardRect.width.toFixed(2)}px`,
                height: `${destCardRect.height.toFixed(2)}px`,
            },
        ],
        timing
    );
    animations.push(frameAnim);

    const dirX = Math.abs(dx) > 16 ? Math.sign(dx) : 0;
    const tiltY = dirX * 5;
    const tiltX = fromCompact ? 5 : 2.5;
    animations.push(
        plate.animate(
            [
                {
                    transform: "perspective(900px) translateY(0) rotateY(0deg) rotateX(0deg)",
                    boxShadow: isFocus
                        ? "0 0 0 0 transparent, 0 8px 20px rgba(0, 0, 0, 0.36), inset 0 0 0 transparent"
                        : "0 8px 20px rgba(0, 0, 0, 0.36)",
                    borderRadius: fromCompact ? "6px" : isFocus ? "4px" : "5px",
                },
                {
                    transform: `perspective(900px) translateY(-5px) rotateY(${tiltY}deg) rotateX(${tiltX}deg)`,
                    boxShadow: isFocus
                        ? "0 0 0 0 transparent, 0 20px 44px rgba(0, 0, 0, 0.62), inset 0 0 0 transparent"
                        : "0 20px 44px rgba(0, 0, 0, 0.62)",
                    offset: 0.38,
                },
                {
                    boxShadow: isFocus
                        ? "0 0 0 0 transparent, 0 14px 32px rgba(0, 0, 0, 0.48), inset 0 0 0 transparent"
                        : "0 14px 32px rgba(0, 0, 0, 0.48)",
                    offset: 0.74,
                },
                {
                    transform: "perspective(900px) translateY(0) rotateY(0deg) rotateX(0deg)",
                    boxShadow: isFocus
                        ? "0 0 0 1px var(--rarity-border, rgba(24, 216, 245, 0.28)), 0 0 18px var(--rarity-glow, rgba(24, 216, 245, 0.14)), inset 0 0 10px var(--rarity-glow, rgba(24, 216, 245, 0.12))"
                        : "0 0 13px var(--rarity-glow, rgba(24, 216, 245, 0.14))",
                    borderRadius: isFocus ? "5px" : "4px",
                },
            ],
            timing
        )
    );

    animations.push(
        sheen.animate(
            [
                { transform: "translateX(-115%)", opacity: 0 },
                { transform: "translateX(0%)", opacity: 0.9, offset: 0.45 },
                { transform: "translateX(115%)", opacity: 0 },
            ],
            timing
        )
    );

    const relCenter = (elRect, cardRect) => ({
        x: (elRect.left + elRect.width / 2) - cardRect.left - bLeft,
        y: (elRect.top + elRect.height / 2) - cardRect.top - bTop,
    });

    const mountGlideElement = (el, startRect, destRect, startScale = 1) => {
        el.style.width = `${destRect.width.toFixed(2)}px`;
        el.style.height = `${destRect.height.toFixed(2)}px`;
        surface.append(el);
        const sPos = relCenter(startRect, startCardRect);
        const dPos = relCenter(destRect, destCardRect);
        const sx = sPos.x - destRect.width / 2;
        const sy = sPos.y - destRect.height / 2;
        const ex = dPos.x - destRect.width / 2;
        const ey = dPos.y - destRect.height / 2;
        animations.push(
            el.animate(
                [
                    { transform: `translate3d(${sx.toFixed(2)}px, ${sy.toFixed(2)}px, 0) scale(${startScale.toFixed(4)})` },
                    { transform: `translate3d(${ex.toFixed(2)}px, ${ey.toFixed(2)}px, 0) scale(1)` },
                ],
                timing
            )
        );
    };

    const iconEl = createItemIcon(item, isFocus ? "morph-el focus-icon morph-icon" : "morph-el node-icon morph-icon", true);
    mountGlideElement(iconEl, startIconRect, destIconRect, startIconRect.width / destIconRect.width);

    if (destSnap.nameRect) {
        const nameEl = document.createElement("span");
        nameEl.className = isFocus ? "morph-el morph-name focus-name" : "morph-el morph-name node-name";
        nameEl.textContent = item.name;
        const sNameRect = (!fromCompact && startSnap.nameRect) ? startSnap.nameRect : destSnap.nameRect;
        const fontRatio = (!fromCompact && startSnap.nameFontSize)
            ? startSnap.nameFontSize / destSnap.nameFontSize
            : 0.88;
        const widthRatio = fromCompact
            ? 0.85
            : Math.min(1.15, (sNameRect.width * 1.05) / destSnap.nameRect.width);
        const startScale = Math.max(0.65, Math.min(1.15, Math.min(fontRatio, widthRatio)));
        mountGlideElement(nameEl, sNameRect, destSnap.nameRect, startScale);
    }

    if (destSnap.catRect && item.category) {
        const catEl = document.createElement("span");
        catEl.className = isFocus ? "morph-el morph-cat focus-category" : "morph-el morph-cat node-meta";
        catEl.textContent = item.category;
        const sCatRect = (!fromCompact && startSnap.catRect) ? startSnap.catRect : destSnap.catRect;
        const fontRatio = (!fromCompact && startSnap.catFontSize)
            ? startSnap.catFontSize / destSnap.catFontSize
            : 0.88;
        const startScale = Math.max(0.7, Math.min(1.15, fontRatio));
        mountGlideElement(catEl, sCatRect, destSnap.catRect, startScale);
    }

    if (isFocus) {
        const mountDetail = (className, text, destRect) => {
            if (!destRect || !text) return;
            const detailEl = document.createElement("span");
            detailEl.className = `morph-el ${className}`;
            detailEl.textContent = text;
            detailEl.style.width = `${Math.ceil(destRect.width) + 2}px`;
            surface.append(detailEl);
            const left = destRect.left - destCardRect.left - bLeft;
            const top = destRect.top - destCardRect.top - bTop;
            animations.push(
                detailEl.animate(
                    [
                        { opacity: 0, transform: `translate3d(${left.toFixed(2)}px, ${(top + 4).toFixed(2)}px, 0)` },
                        { opacity: 0, transform: `translate3d(${left.toFixed(2)}px, ${(top + 4).toFixed(2)}px, 0)`, offset: 0.46 },
                        { opacity: 1, transform: `translate3d(${left.toFixed(2)}px, ${top.toFixed(2)}px, 0)` },
                    ],
                    timing
                )
            );
        };
        mountDetail("focus-rarity", item.rarity, destSnap.rarityRect);
        mountDetail("focus-source", "Wiki source revision ↗", destSnap.sourceRect);
    }

    let cleaned = false;
    let landingTimer = 0;
    const cleanup = (landed = false) => {
        if (cleaned) return;
        cleaned = true;
        for (const anim of animations) anim.cancel();
        destCard.style.visibility = "";
        frame.remove();
        if (landed) {
            destCard.classList.add("has-landed");
            landingTimer = window.setTimeout(() => destCard.classList.remove("has-landed"), 920);
        } else {
            window.clearTimeout(landingTimer);
            destCard.classList.remove("has-landed");
        }
    };

    frameAnim.onfinish = () => cleanup(true);
    frameAnim.oncancel = () => cleanup(false);
    activeFlightCleanups.push(() => cleanup(false));
    return duration;
}

function buildFocusFaceContent(item) {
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
    const source = document.createElement("span");
    source.className = "focus-source";
    source.textContent = "Wiki source revision ↗";
    return [icon, rarity, name, category, source];
}

function buildRowFaceContent(item) {
    const icon = createItemIcon(item, "node-icon", true);
    const copy = document.createElement("span");
    copy.className = "node-copy";
    const name = document.createElement("span");
    name.className = "node-name";
    name.textContent = item.name;
    const meta = document.createElement("span");
    meta.className = "node-meta";
    meta.textContent = item.category;
    copy.append(name, meta);
    return [icon, copy];
}

function buildTerminalBackContent() {
    const pill = document.createElement("span");
    pill.className = "spectrum-pill";
    for (let i = 0; i < 4; i++) {
        pill.append(document.createElement("span"));
    }
    const tag = document.createElement("span");
    tag.className = "terminal-back-tag";
    tag.textContent = "SPERANZA // INTEL";
    return [pill, tag];
}

function launchCardFlipTransition({
    item,
    startSnap,
    destCard,
    isFocus = false,
    isOutgoing = false,
    delay = 0,
}) {
    const destSnap = captureCardSnapshot(destCard);
    if (!destSnap || !destSnap.iconRect) return 0;

    const { cardRect: destCardRect } = destSnap;
    if (destCardRect.bottom < -80 || destCardRect.top > window.innerHeight + 80) {
        return 0;
    }

    const fromCompact = !startSnap || !startSnap.cardRect;
    const compactW = Math.min(destCardRect.width * 0.78, 190);
    const compactH = Math.min(destCardRect.height * 0.82, 165);
    const startCardRect = fromCompact
        ? {
            left: destCardRect.left + (destCardRect.width - compactW) / 2,
            top: destCardRect.top + (destCardRect.height - compactH) / 2,
            width: compactW,
            height: compactH,
        }
        : startSnap.cardRect;

    const dx = destCardRect.left + destCardRect.width / 2 - (startCardRect.left + startCardRect.width / 2);
    const dy = destCardRect.top + destCardRect.height / 2 - (startCardRect.top + startCardRect.height / 2);
    const dw = Math.abs(destCardRect.width - startCardRect.width);
    const dh = Math.abs(destCardRect.height - startCardRect.height);
    const dist = Math.hypot(dx, dy);
    if (!fromCompact && dist < 8 && dw < 8 && dh < 8) {
        return 0;
    }

    const duration = fromCompact
        ? 270
        : Math.round(Math.min(390, Math.max(290, 245 + dist * 0.22)));
    const flipDir = Math.abs(dx) > 16 ? Math.sign(dx) : 1;

    const frame = document.createElement("div");
    frame.className = isOutgoing ? "morph-frame is-flip is-outgoing" : "morph-frame is-flip";
    frame.dataset.rarity = (item.rarity || "unknown").toLowerCase();
    frame.setAttribute("aria-hidden", "true");

    const rotor = document.createElement("div");
    rotor.className = "flip-rotor";

    const createFace = (roleClass, contentNodes, withSheen = false) => {
        const face = document.createElement("div");
        face.className = `flip-face ${roleClass}`;
        const inner = document.createElement("div");
        inner.className = "flip-face-inner";
        inner.append(...contentNodes);
        if (withSheen) {
            const sheen = document.createElement("div");
            sheen.className = "morph-sheen";
            inner.append(sheen);
        }
        face.append(inner);
        return face;
    };

    let frontFace;
    let backFace;
    if (isOutgoing) {
        frontFace = createFace("flip-face-front is-focus-face", buildFocusFaceContent(item));
        backFace = createFace("flip-face-back is-row-face", buildRowFaceContent(item), true);
    } else {
        frontFace = fromCompact
            ? createFace("flip-face-front is-terminal-back", buildTerminalBackContent())
            : createFace("flip-face-front is-row-face", buildRowFaceContent(item));
        backFace = createFace("flip-face-back is-focus-face", buildFocusFaceContent(item), true);
    }

    rotor.append(frontFace, backFace);
    frame.append(rotor);

    if (typeof frame.animate !== "function" || typeof rotor.animate !== "function") {
        return 0;
    }

    document.body.append(frame);
    destCard.style.visibility = "hidden";

    const animations = [];
    const posTiming = { duration, delay, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "both" };
    const flipTiming = { duration, delay, easing: "cubic-bezier(.25, .85, .32, 1)", fill: "both" };

    const frameAnim = frame.animate(
        [
            {
                transform: `translate3d(${startCardRect.left.toFixed(2)}px, ${startCardRect.top.toFixed(2)}px, 0)`,
                width: `${startCardRect.width.toFixed(2)}px`,
                height: `${startCardRect.height.toFixed(2)}px`,
            },
            {
                transform: `translate3d(${destCardRect.left.toFixed(2)}px, ${destCardRect.top.toFixed(2)}px, 0)`,
                width: `${destCardRect.width.toFixed(2)}px`,
                height: `${destCardRect.height.toFixed(2)}px`,
            },
        ],
        posTiming
    );
    animations.push(frameAnim);

    animations.push(
        rotor.animate(
            [
                { transform: "translateY(0) scale(1) rotateY(0deg)" },
                { transform: `translateY(-7px) scale(1.04) rotateY(${flipDir * 90}deg)`, offset: 0.48 },
                { transform: `translateY(0) scale(1) rotateY(${flipDir * 180}deg)` },
            ],
            flipTiming
        )
    );

    const shadowFrames = [
        { boxShadow: "0 8px 20px rgba(0, 0, 0, 0.36)" },
        { boxShadow: "0 24px 48px rgba(0, 0, 0, 0.68)", offset: 0.48 },
        { boxShadow: "0 10px 26px rgba(0, 0, 0, 0.4)" },
    ];
    const backShadowFrames = [
        {
            boxShadow: isFocus
                ? "0 0 0 0 transparent, 0 8px 20px rgba(0, 0, 0, 0.36), inset 0 0 0 transparent"
                : "0 8px 20px rgba(0, 0, 0, 0.36)",
        },
        {
            boxShadow: isFocus
                ? "0 0 0 0 transparent, 0 24px 48px rgba(0, 0, 0, 0.68), inset 0 0 0 transparent"
                : "0 24px 48px rgba(0, 0, 0, 0.68)",
            offset: 0.48,
        },
        {
            boxShadow: isFocus
                ? "0 0 0 0 transparent, 0 14px 32px rgba(0, 0, 0, 0.48), inset 0 0 0 transparent"
                : "0 14px 32px rgba(0, 0, 0, 0.48)",
            offset: 0.74,
        },
        {
            boxShadow: isFocus
                ? "0 0 0 1px var(--rarity-border, rgba(24, 216, 245, 0.28)), 0 0 18px var(--rarity-glow, rgba(24, 216, 245, 0.14)), inset 0 0 10px var(--rarity-glow, rgba(24, 216, 245, 0.12))"
                : "0 0 13px var(--rarity-glow, rgba(24, 216, 245, 0.14))",
        },
    ];
    animations.push(frontFace.animate(shadowFrames, flipTiming));
    animations.push(backFace.animate(backShadowFrames, flipTiming));

    const sheen = backFace.querySelector(".morph-sheen");
    if (sheen) {
        animations.push(
            sheen.animate(
                [
                    { transform: "translateX(-115%)", opacity: 0 },
                    { transform: "translateX(-90%)", opacity: 0, offset: 0.45 },
                    { transform: "translateX(115%)", opacity: 0.9 },
                ],
                flipTiming
            )
        );
    }

    let cleaned = false;
    let landingTimer = 0;
    const cleanup = (landed = false) => {
        if (cleaned) return;
        cleaned = true;
        for (const anim of animations) anim.cancel();
        destCard.style.visibility = "";
        frame.remove();
        if (landed) {
            destCard.classList.add("has-landed");
            landingTimer = window.setTimeout(() => destCard.classList.remove("has-landed"), 920);
        } else {
            window.clearTimeout(landingTimer);
            destCard.classList.remove("has-landed");
        }
    };

    frameAnim.onfinish = () => cleanup(true);
    frameAnim.oncancel = () => cleanup(false);
    activeFlightCleanups.push(() => cleanup(false));
    return duration;
}

function launchCardTransition(options) {
    return getCardTransitionStyle() === "flip"
        ? launchCardFlipTransition(options)
        : launchPhysicalCardMorph(options);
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
    if (!currentItemName) {
        input.placeholder = DEFAULT_SEARCH_PLACEHOLDER;
    }
}

function renderNode(node, parent, includeChildren = true, directBadge = "DIRECT") {
    const listItem = document.createElement("div");
    listItem.className = "branch-node";
    const button = document.createElement("button");
    button.className = includeChildren ? "branch-row" : "branch-row direct-branch-row";
    button.type = "button";
    const rarityKey = (node.rarity || "unknown").toLowerCase();
    const rarityLabel = node.rarity || "Unknown";
    button.dataset.itemName = node.name;
    button.dataset.rarity = rarityKey;
    button.title = `${node.name} · ${rarityLabel} · ${node.category}`;
    let ariaLabel = `View ${node.name} (${rarityLabel})`;
    if (!includeChildren && directBadge === "BLUEPRINT") {
        ariaLabel = `View ${node.name} (${rarityLabel}), required blueprint`;
    } else if (node.relation === "unlocks") {
        ariaLabel = `View ${node.name} (${rarityLabel}), unlocked by this blueprint`;
    } else if (node.quantity) {
        ariaLabel = `View ${node.name} (${rarityLabel}), quantity ${node.quantity}`;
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
    directCard.dataset.rarity = (item.rarity || "unknown").toLowerCase();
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
    input.value = "";
    updateSearchClearVisibility();
    suggestions.hidden = true;
    if (document.activeElement === input) {
        input.blur();
    }
    const hasCurrentTree = !tree.hidden;
    const fromNonIngredients = Boolean(nonIngredientsView && !nonIngredientsView.hidden);
    const fromStarterGrid = !hasCurrentTree && !fromNonIngredients && !emptyState.hidden && !starterItems.hidden;
    const matchedStarter = sourceEl && sourceEl.classList && sourceEl.classList.contains("starter-item")
        ? sourceEl
        : (starterList
            ? [...starterList.querySelectorAll(".starter-item")].find((card) => card.dataset.item === name)
            : null);

    const sourceNode = sourceEl || (fromStarterGrid ? matchedStarter : null);
    const sourceCard = getCardFrame(sourceNode);
    let sourceSnap = captureCardSnapshot(sourceCard);
    if (sourceSnap && (sourceSnap.cardRect.bottom < -80 || sourceSnap.cardRect.top > window.innerHeight + 80)) {
        sourceSnap = null;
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
        input.placeholder = `Viewing ${data.item.name} — search another…`;
        pushRecentItem(data.item.name);
        tree.removeAttribute("aria-busy");

        if (workspace && (fromNonIngredients || focusItem.getBoundingClientRect().top < 0)) {
            const wsRect = workspace.getBoundingClientRect();
            if (wsRect.top < 0) {
                window.scrollTo({ top: Math.max(0, window.scrollY + wsRect.top - 18), behavior: "auto" });
            }
            if (sourceSnap && sourceSnap.cardRect) {
                const clampedTop = Math.min(window.innerHeight - 80, Math.max(20, sourceSnap.cardRect.top));
                sourceSnap = shiftSnapshotY(sourceSnap, clampedTop - sourceSnap.cardRect.top);
            }
        }

        const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (!prefersReducedMotion) {
            const incomingDuration = launchCardTransition({
                item: data.item,
                startSnap: sourceSnap,
                destCard: focusItem,
                isFocus: true,
                delay: 0,
            });

            if (outgoingFocus && outgoingFocus.name !== data.item.name) {
                const preferredPanel = jumpDirection === 1
                    ? usedTree
                    : jumpDirection === -1
                        ? ingredientsTree
                        : null;
                const destRow = findDestinationRow(outgoingFocus.name, preferredPanel);
                if (destRow) {
                    const destHost = getCardFrame(destRow);
                    launchCardTransition({
                        item: outgoingFocus.item,
                        startSnap: outgoingFocus,
                        destCard: destHost,
                        isOutgoing: true,
                        delay: 15,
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
                            delay: Math.round(incomingDuration * 0.65),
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

function updateSearchClearVisibility() {
    if (searchClear) {
        searchClear.hidden = input.value.length === 0;
    }
}

function buildHighlightedName(name, query) {
    const fragment = document.createDocumentFragment();
    const trimmedQuery = (query || "").trim();
    if (!trimmedQuery) {
        fragment.append(document.createTextNode(name));
        return fragment;
    }

    const lowerName = name.toLowerCase();
    const lowerQuery = trimmedQuery.toLowerCase();
    let ranges = [];

    const directIdx = lowerName.indexOf(lowerQuery);
    if (directIdx !== -1) {
        ranges.push([directIdx, directIdx + lowerQuery.length]);
    } else {
        const tokenMatches = [...name.matchAll(/[a-z0-9]+/gi)];
        const nameTokens = tokenMatches.map((match) => match[0].toLowerCase());
        const queryTokens = lowerQuery.match(/[a-z0-9]+/g) || [];
        const compactQuery = queryTokens.join("");
        const initials = nameTokens.map((token) => token[0]).join("");

        if (compactQuery.length >= 2 && tokenMatches.length >= 2 && initials.startsWith(compactQuery)) {
            for (let i = 0; i < compactQuery.length; i++) {
                const start = tokenMatches[i].index;
                ranges.push([start, start + 1]);
            }
        } else if (queryTokens.length >= 2 && matchesOrderedPrefixes(queryTokens, nameTokens)) {
            let tokenIdx = 0;
            for (const queryToken of queryTokens) {
                while (tokenIdx < nameTokens.length && !nameTokens[tokenIdx].startsWith(queryToken)) {
                    tokenIdx++;
                }
                if (tokenIdx < tokenMatches.length) {
                    const start = tokenMatches[tokenIdx].index;
                    ranges.push([start, start + queryToken.length]);
                    tokenIdx++;
                }
            }
        }
    }

    if (!ranges.length) {
        fragment.append(document.createTextNode(name));
        return fragment;
    }

    let cursor = 0;
    for (const [start, end] of ranges) {
        if (start > cursor) {
            fragment.append(document.createTextNode(name.slice(cursor, start)));
        }
        const mark = document.createElement("mark");
        mark.className = "match-highlight";
        mark.textContent = name.slice(start, end);
        fragment.append(mark);
        cursor = end;
    }
    if (cursor < name.length) {
        fragment.append(document.createTextNode(name.slice(cursor)));
    }
    return fragment;
}

function renderSuggestions(items, { query = "", isRecent = false, heading = "" } = {}) {
    suggestions.replaceChildren();
    if (!items.length) {
        activeSuggestion = -1;
        suggestions.hidden = true;
        return;
    }

    if (heading) {
        const header = document.createElement("div");
        header.className = "suggestions-header";
        const label = document.createElement("span");
        label.textContent = heading;
        header.append(label);
        if (isRecent) {
            const clearBtn = document.createElement("button");
            clearBtn.type = "button";
            clearBtn.className = "suggestions-clear-btn";
            clearBtn.textContent = "Clear";
            clearBtn.addEventListener("click", (event) => {
                event.stopPropagation();
                clearRecentItems();
                suggestions.replaceChildren();
                suggestions.hidden = true;
                activeSuggestion = -1;
                input.focus();
            });
            header.append(clearBtn);
        }
        suggestions.append(header);
    }

    activeSuggestion = isRecent ? -1 : 0;
    items.forEach((item, index) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "suggestion";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(index === activeSuggestion));

        const info = document.createElement("span");
        info.className = "suggestion-info";
        const name = document.createElement("span");
        name.className = "suggestion-name";
        name.append(buildHighlightedName(item.name, query));
        const icon = createItemIcon(item, "suggestion-icon");
        info.append(icon, name);

        const side = document.createElement("span");
        side.className = "suggestion-side";
        const category = document.createElement("span");
        category.className = "suggestion-meta";
        category.textContent = item.category;
        const enterHint = document.createElement("span");
        enterHint.className = "suggestion-enter";
        enterHint.setAttribute("aria-hidden", "true");
        enterHint.textContent = "↵";
        side.append(category, enterHint);

        option.append(info, side);
        option.addEventListener("click", () => selectItem(item.name, option));
        suggestions.append(option);
    });
    suggestions.hidden = false;
}

async function showRecentSuggestions() {
    const recentRaw = loadRecentItemNames();
    if (!recentRaw.length) {
        suggestions.hidden = true;
        return;
    }
    try {
        const index = catalogIndex || await loadCatalog();
        if (input.value.trim() || document.activeElement !== input) return;
        const existing = recentRaw.filter((name) => index.items.has(name));
        const filtered = existing.filter((name) => name !== currentItemName);
        const names = filtered.length ? filtered : existing;
        if (!names.length) {
            suggestions.hidden = true;
            return;
        }
        renderSuggestions(
            names.map((name) => itemDetails(index, name)),
            { isRecent: true, heading: "Recent items" }
        );
    } catch (error) {
        suggestions.hidden = true;
    }
}

function handleSearchInput() {
    window.clearTimeout(searchTimer);
    updateSearchClearVisibility();
    const query = input.value.trim();
    if (!query) {
        if (document.activeElement === input) {
            showRecentSuggestions();
        } else {
            suggestions.hidden = true;
        }
        return;
    }
    if (catalogIndex) {
        renderSuggestions(rankItems(catalogIndex, query), { query });
        return;
    }
    searchTimer = window.setTimeout(async () => {
        try {
            const index = await loadCatalog();
            if (input.value.trim() === query) {
                renderSuggestions(rankItems(index, query), { query });
            }
        } catch (error) {
            suggestions.hidden = true;
            showStatus("Search is unavailable.", error.message, true);
        }
    }, 0);
}

function focusSearchInput({ openRecent = false, seedChar = "" } = {}) {
    if (searchWrap) {
        const rect = searchWrap.getBoundingClientRect();
        if (rect.top < 12 || rect.bottom > window.innerHeight - 12) {
            window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - 18), behavior: "auto" });
        }
    }
    input.focus();
    if (seedChar) {
        capturedSeedChar = seedChar;
        input.value = seedChar;
        handleSearchInput();
    } else if (openRecent && !input.value.trim()) {
        showRecentSuggestions();
    }
}

input.addEventListener("beforeinput", (event) => {
    if (capturedSeedChar && event.inputType === "insertText" && event.data === capturedSeedChar) {
        event.preventDefault();
        capturedSeedChar = "";
    }
});
input.addEventListener("keyup", () => {
    capturedSeedChar = "";
});
input.addEventListener("blur", () => {
    capturedSeedChar = "";
});

input.addEventListener("input", handleSearchInput);
input.addEventListener("focus", () => {
    if (!input.value.trim()) {
        showRecentSuggestions();
    }
});

if (searchClear) {
    searchClear.addEventListener("click", () => {
        input.value = "";
        updateSearchClearVisibility();
        input.focus();
        showRecentSuggestions();
    });
}

input.addEventListener("keydown", (event) => {
    capturedSeedChar = "";
    const options = [...suggestions.querySelectorAll(".suggestion")];
    if (event.key === "ArrowDown" && options.length) {
        event.preventDefault();
        activeSuggestion = (activeSuggestion + 1) % options.length;
        options.forEach((option, index) => option.setAttribute("aria-selected", String(index === activeSuggestion)));
        options[activeSuggestion].scrollIntoView({ block: "nearest" });
    } else if (event.key === "ArrowUp" && options.length) {
        event.preventDefault();
        activeSuggestion = (activeSuggestion - 1 + options.length) % options.length;
        options.forEach((option, index) => option.setAttribute("aria-selected", String(index === activeSuggestion)));
        options[activeSuggestion].scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
        event.preventDefault();
        if (activeSuggestion >= 0 && options[activeSuggestion]) options[activeSuggestion].click();
        else if (options.length) options[0].click();
        else if (input.value.trim()) selectItem(input.value.trim());
    } else if (event.key === "Escape") {
        if (input.value) {
            input.value = "";
            updateSearchClearVisibility();
            showRecentSuggestions();
        } else {
            suggestions.hidden = true;
            input.blur();
        }
    }
});

document.addEventListener("click", (event) => {
    if (!event.target.closest(".search-wrap") && !event.target.closest("#quick-search-fab")) {
        suggestions.hidden = true;
    }
});

document.addEventListener("keydown", (event) => {
    const activeEl = document.activeElement;
    if (activeEl && (["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName) || activeEl.isContentEditable)) {
        return;
    }
    if (event.key === "/") {
        event.preventDefault();
        focusSearchInput({ openRecent: true });
        return;
    }
    if (event.key.length === 1 && /[a-z0-9]/i.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        focusSearchInput({ seedChar: event.key });
    }
});

if (quickSearchFab && searchWrap) {
    if ("IntersectionObserver" in window) {
        const fabObserver = new IntersectionObserver(
            (entries) => {
                const entry = entries[0];
                if (!entry) return;
                quickSearchFab.hidden = entry.isIntersecting;
            },
            { threshold: 0 }
        );
        fabObserver.observe(searchWrap);
    }
    quickSearchFab.addEventListener("click", () => {
        focusSearchInput({ openRecent: true });
    });
}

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
