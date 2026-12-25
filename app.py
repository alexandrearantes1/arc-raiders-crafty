import json
import math
import mimetypes
import re
import threading
from difflib import SequenceMatcher
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parent
CATALOG_PATH = ROOT / "data" / "catalog.json"
GUIDES_DIR = ROOT / "data" / "guides"
GUIDE_FILENAME_RE = re.compile(r"^[a-z0-9-]+\.json$")
STATIC_FILES = {
    "/static/app.css": ROOT / "static" / "app.css",
    "/static/app.js": ROOT / "static" / "app.js",
    "/static/voice.js": ROOT / "static" / "voice.js",
    "/static/field-background.svg": ROOT / "static" / "field-background.svg",
    "/static/icons.svg": ROOT / "static" / "icons.svg",
    "/data/catalog.json": CATALOG_PATH,
}
STARTER_ITEMS = (
    "Mechanical Components",
    "Metal Parts",
    "Wires",
    "Rubber Parts",
    "Il Toro",
    "Herbal Bandage",
)


def load_catalog():
    with CATALOG_PATH.open(encoding="utf-8") as catalog_file:
        catalog = json.load(catalog_file)

    items = {}
    for record in catalog["items"]:
        name = record["name"]
        if name in items:
            raise ValueError("Duplicate item in catalog: %s" % name)
        items[name] = {
            "category": record["category"],
            "rarity": record["rarity"],
            "wiki_url": record["wiki_url"],
            "source_url": record["source_url"],
            "icon_url": record.get("icon_url"),
            "loot_areas": list(record.get("loot_areas", [])),
            "source_tags": list(record.get("source_tags", [])),
        }

    recipes = {}
    for recipe in catalog["recipes"]:
        item_name = recipe["item"]
        if item_name not in items:
            raise ValueError("Recipe references an unknown item: %s" % item_name)
        recipes[item_name] = recipe["options"]
        for option in recipe["options"]:
            blueprint = option.get("blueprint")
            if blueprint and blueprint not in items:
                raise ValueError(
                    "Recipe for %s references an unknown blueprint: %s"
                    % (item_name, blueprint)
                )
            for ingredient in option["ingredients"]:
                if ingredient["name"] not in items:
                    raise ValueError(
                        "Recipe for %s references an unknown ingredient: %s"
                        % (item_name, ingredient["name"])
                    )

    upgrades = catalog.get("upgrades", [])
    for upgrade in upgrades:
        for requirement in upgrade["requirements"]:
            if requirement["name"] not in items:
                raise ValueError(
                    "Upgrade %s references an unknown item: %s"
                    % (upgrade["label"], requirement["name"])
                )

    recycling = catalog.get("recycling", [])
    for entry in recycling:
        input_name = entry["input"]
        if input_name not in items:
            raise ValueError("Recycling entry references an unknown input: %s" % input_name)
        for field in ("recycle", "salvage"):
            for output in entry.get(field, []):
                if output["name"] not in items:
                    raise ValueError(
                        "Recycling entry for %s references an unknown %s output: %s"
                        % (input_name, field, output["name"])
                    )

    loot_area_icons = dict(catalog.get("loot_area_icons", {}))

    if not items:
        raise ValueError("The item catalog is empty.")
    return items, recipes, upgrades, recycling, loot_area_icons


def build_uses(recipes):
    """Invert crafting recipes into an ingredient -> crafted-items lookup."""
    uses = {}
    seen_uses = set()
    for crafted_item, ingredients in recipes.items():
        for option in ingredients:
            for ingredient in option["ingredients"]:
                use = (ingredient["name"], crafted_item, ingredient["quantity"])
                if use not in seen_uses:
                    uses.setdefault(ingredient["name"], []).append(
                        (crafted_item, ingredient["quantity"])
                    )
                    seen_uses.add(use)
    return uses


def build_blueprint_unlocks(recipes):
    """Map each required blueprint item name to the crafted items it unlocks."""
    unlocks = {}
    seen = set()
    for crafted_item, options in recipes.items():
        for option in options:
            blueprint = option.get("blueprint")
            if blueprint and (blueprint, crafted_item) not in seen:
                unlocks.setdefault(blueprint, []).append(crafted_item)
                seen.add((blueprint, crafted_item))
    return unlocks


def build_upgrades_index(upgrades):
    """Index workshop and outpost upgrade requirements by item name."""
    index = {}
    seen = set()
    for upgrade in upgrades:
        for requirement in upgrade["requirements"]:
            item_name = requirement["name"]
            dedupe_key = (
                item_name,
                upgrade["kind"],
                upgrade["target"],
                upgrade["level"],
                requirement["quantity"],
            )
            if dedupe_key in seen:
                continue
            seen.add(dedupe_key)
            index.setdefault(item_name, []).append(
                {
                    "kind": upgrade["kind"],
                    "target": upgrade["target"],
                    "level": upgrade["level"],
                    "label": upgrade["label"],
                    "quantity": requirement["quantity"],
                    "wiki_url": upgrade["wiki_url"],
                }
            )
    for entries in index.values():
        entries.sort(key=lambda entry: (entry["kind"], entry["target"].casefold(), entry["level"]))
    return index


def build_recycling_indexes(recycling):
    """Build forward (recycles_to) and reverse (recycled_from) recycling/salvaging lookups."""
    recycles_to = {}
    recycled_from_map = {}

    for entry in recycling:
        input_name = entry["input"]
        rec_outputs = list(entry.get("recycle", []))
        sal_outputs = list(entry.get("salvage", []))
        recycles_to[input_name] = {
            "recycle": rec_outputs,
            "salvage": sal_outputs,
        }

        for out in rec_outputs:
            bucket = recycled_from_map.setdefault(out["name"], {})
            slot = bucket.setdefault(input_name, {"name": input_name, "recycle_qty": None, "salvage_qty": None})
            slot["recycle_qty"] = max(slot["recycle_qty"] or 0, out["quantity"])
        for out in sal_outputs:
            bucket = recycled_from_map.setdefault(out["name"], {})
            slot = bucket.setdefault(input_name, {"name": input_name, "recycle_qty": None, "salvage_qty": None})
            slot["salvage_qty"] = max(slot["salvage_qty"] or 0, out["quantity"])

    recycled_from = {}
    for output_name, sources in recycled_from_map.items():
        entries = list(sources.values())
        entries.sort(
            key=lambda e: (-(e["recycle_qty"] or 0), -(e["salvage_qty"] or 0), e["name"].casefold())
        )
        recycled_from[output_name] = entries

    return recycles_to, recycled_from


_CATALOG_LOCK = threading.Lock()
ITEMS, RECIPES, _UPGRADES, _RECYCLING, LOOT_AREA_ICONS = load_catalog()
USES = build_uses(RECIPES)
UNLOCKS_BY_BLUEPRINT = build_blueprint_unlocks(RECIPES)
UPGRADES_BY_ITEM = build_upgrades_index(_UPGRADES)
RECYCLES_TO, RECYCLED_FROM = build_recycling_indexes(_RECYCLING)
_CATALOG_MTIME_NS = CATALOG_PATH.stat().st_mtime_ns


def reload_catalog_if_changed():
    """Reload catalog.json in place if its modification timestamp changed."""
    global _CATALOG_MTIME_NS
    mtime_ns = CATALOG_PATH.stat().st_mtime_ns
    if mtime_ns == _CATALOG_MTIME_NS:
        return
    with _CATALOG_LOCK:
        mtime_ns = CATALOG_PATH.stat().st_mtime_ns
        if mtime_ns == _CATALOG_MTIME_NS:
            return
        new_items, new_recipes, new_upgrades, new_recycling, new_loot_area_icons = load_catalog()
        new_uses = build_uses(new_recipes)
        new_unlocks = build_blueprint_unlocks(new_recipes)
        new_upgrades_index = build_upgrades_index(new_upgrades)
        new_recycles_to, new_recycled_from = build_recycling_indexes(new_recycling)
        ITEMS.clear()
        ITEMS.update(new_items)
        RECIPES.clear()
        RECIPES.update(new_recipes)
        USES.clear()
        USES.update(new_uses)
        UNLOCKS_BY_BLUEPRINT.clear()
        UNLOCKS_BY_BLUEPRINT.update(new_unlocks)
        UPGRADES_BY_ITEM.clear()
        UPGRADES_BY_ITEM.update(new_upgrades_index)
        RECYCLES_TO.clear()
        RECYCLES_TO.update(new_recycles_to)
        RECYCLED_FROM.clear()
        RECYCLED_FROM.update(new_recycled_from)
        LOOT_AREA_ICONS.clear()
        LOOT_AREA_ICONS.update(new_loot_area_icons)
        _CATALOG_MTIME_NS = mtime_ns


def item_upgrades(item_id):
    return UPGRADES_BY_ITEM.get(item_id, [])


def item_farming(item_id):
    details = ITEMS[item_id]
    raw_recycles_to = RECYCLES_TO.get(item_id)
    recycles_to = {
        "recycle": [
            {**item_details(out["name"]), "quantity": out["quantity"]}
            for out in (raw_recycles_to["recycle"] if raw_recycles_to else ())
        ],
        "salvage": [
            {**item_details(out["name"]), "quantity": out["quantity"]}
            for out in (raw_recycles_to["salvage"] if raw_recycles_to else ())
        ],
    }
    recycled_from = [
        {
            **item_details(src["name"]),
            "recycle_qty": src["recycle_qty"],
            "salvage_qty": src["salvage_qty"],
        }
        for src in RECYCLED_FROM.get(item_id, ())
    ]
    loot_areas = list(details.get("loot_areas", []))
    return {
        "loot_areas": loot_areas,
        "loot_area_icons": {
            area: LOOT_AREA_ICONS[area]
            for area in loot_areas
            if area in LOOT_AREA_ICONS
        },
        "source_tags": list(details.get("source_tags", [])),
        "recycled_from": recycled_from,
        "recycles_to": recycles_to,
    }


def non_ingredient_items():
    """Return catalog items not used as an ingredient in any other item's recipe."""
    items = []
    for name in ITEMS:
        if any(crafted_item != name for crafted_item, _ in USES.get(name, ())):
            continue
        items.append(
            {
                **item_details(name),
                "craftable": name in RECIPES,
                "upgrade_count": len(UPGRADES_BY_ITEM.get(name, ())),
                "unlocks_count": len(UNLOCKS_BY_BLUEPRINT.get(name, ())),
            }
        )
    items.sort(key=lambda item: item["name"].casefold())
    return items


def item_icon(category, name):
    normalized = category.casefold()
    if name.casefold() == "metal parts":
        return "metal-parts"
    if "recyclable" in normalized:
        return "scrap"
    if "blueprint" in normalized:
        return "blueprint"
    if "trinket" in normalized:
        return "relic"
    if normalized == "key":
        return "key"
    if "topside material" in normalized:
        return "crystal"
    if "material" in normalized or "component" in normalized or "part" in normalized:
        return "components"
    if "quest" in normalized:
        return "document"
    if "grenade" in normalized:
        return "grenade"
    if "augment" in normalized:
        return "augment"
    if "nature" in normalized:
        return "leaf"
    if "modification" in normalized or normalized == "mods":
        return "module"
    if "gadget" in normalized:
        return "gadget"
    if "regen" in normalized:
        return "medical"
    if "trap" in normalized:
        return "trap"
    if "utility" in normalized:
        return "utility"
    if "ammo" in normalized:
        return "ammo"
    if "shield" in normalized:
        return "shield"
    if "shotgun" in normalized:
        return "shotgun"
    if "sniper" in normalized:
        return "sniper"
    if "pistol" in normalized or "hand cannon" in normalized:
        return "pistol"
    if any(kind in normalized for kind in ("rifle", "smg", "lmg", "weapon", "gun")):
        return "rifle"
    if "special" in normalized:
        return "arc-core"
    return "object"


def find_item(query):
    normalized = query.strip().casefold()
    if not normalized:
        return None
    exact_match = next((name for name in ITEMS if name.casefold() == normalized), None)
    if exact_match:
        return exact_match
    matches = rank_items(query, limit=1)
    return matches[0]["name"] if matches else None


def item_details(name):
    details = ITEMS[name]
    return {
        "name": name,
        "icon": item_icon(details["category"], name),
        "icon_url": details.get("icon_url"),
        "category": details["category"],
        "rarity": details["rarity"],
        "wiki_url": details["wiki_url"],
        "source_url": details["source_url"],
        "loot_areas": list(details.get("loot_areas", [])),
        "source_tags": list(details.get("source_tags", [])),
    }


def _matches_ordered_prefixes(query_tokens, name_tokens):
    if len(query_tokens) < 2 or len(query_tokens) > len(name_tokens):
        return False
    token_idx = 0
    for query_token in query_tokens:
        while token_idx < len(name_tokens) and not name_tokens[token_idx].startswith(query_token):
            token_idx += 1
        if token_idx >= len(name_tokens):
            return False
        token_idx += 1
    return True


def rank_items(query, limit=8):
    normalized = query.strip().casefold()
    if not normalized:
        return [item_details(name) for name in ITEMS][:limit]

    query_tokens = re.findall(r"[a-z0-9]+", normalized)
    compact_query = "".join(query_tokens)
    ranked = []
    for order, name in enumerate(ITEMS):
        normalized_name = name.casefold()
        name_tokens = re.findall(r"[a-z0-9]+", normalized_name)
        initials = "".join(token[0] for token in name_tokens)
        uses_count = len(USES.get(name, ()))
        is_starter = name in STARTER_ITEMS

        if normalized_name == normalized:
            score = 4.0
        elif normalized_name.startswith(normalized):
            score = 3.0 + len(normalized) / len(normalized_name)
        elif len(query_tokens) == 1 and any(token.startswith(normalized) for token in name_tokens):
            score = 2.7 + len(normalized) / len(normalized_name)
        elif _matches_ordered_prefixes(query_tokens, name_tokens):
            score = 2.6 + len(normalized) / len(normalized_name)
        elif len(compact_query) >= 2 and len(name_tokens) >= 2 and initials == compact_query:
            score = (
                2.45
                + min(0.14, math.log1p(uses_count) * 0.03)
                + (0.06 if is_starter else 0.0)
                + (len(compact_query) / len(normalized_name)) * 0.05
            )
        elif len(compact_query) >= 2 and len(name_tokens) >= 2 and initials.startswith(compact_query):
            score = (
                2.2
                + (len(compact_query) / len(initials)) * 0.15
                + min(0.08, math.log1p(uses_count) * 0.02)
            )
        elif normalized in normalized_name:
            score = 2.0 + len(normalized) / len(normalized_name)
        else:
            raw_tokens = normalized_name.split()
            token_scores = [
                max(SequenceMatcher(None, token, name_token).ratio() for name_token in raw_tokens)
                for token in query_tokens
            ]
            score = sum(token_scores) / len(token_scores) if token_scores else 0
            score = max(score, SequenceMatcher(None, normalized, normalized_name).ratio())
            if score < 0.68:
                continue
        ranked.append((score, -order, item_details(name)))

    ranked.sort(reverse=True, key=lambda match: (match[0], match[1]))
    return [item for _, _, item in ranked[:limit]]


def related_items(item_id, direction, ancestors=()):
    if item_id in ancestors:
        return []

    next_ancestors = ancestors + (item_id,)
    if direction == "ingredients":
        entries = [
            (entry["name"], entry["quantity"])
            for entry in RECIPES.get(item_id, [{}])[0].get("ingredients", [])
        ]
    elif direction == "used_in":
        entries = USES.get(item_id, [])
    else:
        raise ValueError("Unknown item relationship direction: %s" % direction)

    nodes = [
        {
            **item_details(child_name),
            "quantity": quantity,
            "children": related_items(child_name, direction, next_ancestors),
        }
        for child_name, quantity in entries
    ]

    if direction == "used_in":
        for unlocked_name in UNLOCKS_BY_BLUEPRINT.get(item_id, []):
            if unlocked_name in next_ancestors:
                continue
            nodes.append(
                {
                    **item_details(unlocked_name),
                    "quantity": None,
                    "relation": "unlocks",
                    "children": related_items(unlocked_name, direction, next_ancestors),
                }
            )

    return nodes


def recipe_options(item_id):
    options = []
    for option in RECIPES.get(item_id, []):
        entry = {
            "methods": option["methods"],
            "ingredients": [
                {
                    **item_details(ingredient["name"]),
                    "quantity": ingredient["quantity"],
                    "children": related_items(
                        ingredient["name"], "ingredients", (item_id,)
                    ),
                }
                for ingredient in option["ingredients"]
            ],
        }
        bp_name = option.get("blueprint")
        if bp_name:
            entry["blueprint"] = {
                **item_details(bp_name),
                "children": related_items(bp_name, "ingredients", (item_id,)),
            }
        options.append(entry)
    return options


class CraftyHandler(BaseHTTPRequestHandler):
    def send_json(self, payload, status=200):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        request = urlsplit(self.path)
        if request.path == "/":
            self.send_file(ROOT / "index.html")
        elif request.path in STATIC_FILES:
            self.send_file(STATIC_FILES[request.path])
        elif request.path.startswith("/data/guides/"):
            filename = request.path[len("/data/guides/") :]
            self.send_guide_file(filename)
        elif request.path == "/api/farming-routes":
            self.send_guide_file("routes.json")
        elif request.path == "/api/items":
            self.search_items(parse_qs(request.query).get("q", [""])[0])
        elif request.path == "/api/starters":
            self.get_starters()
        elif request.path == "/api/non-ingredients":
            self.get_non_ingredients()
        elif request.path == "/api/tree":
            self.get_tree(parse_qs(request.query).get("item", [""])[0])
        else:
            self.send_json({"error": "Not found."}, 404)

    def send_guide_file(self, filename):
        if not GUIDE_FILENAME_RE.match(filename):
            self.send_json({"error": "Not found."}, 404)
            return
        guides_root = GUIDES_DIR.resolve()
        candidate = (guides_root / filename).resolve()
        if candidate.parent != guides_root or not candidate.is_file():
            self.send_json({"error": "Not found."}, 404)
            return
        self.send_file(candidate)

    def send_file(self, file_path):
        body = file_path.read_bytes()
        content_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type in ("application/javascript",):
            content_type += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def search_items(self, query):
        reload_catalog_if_changed()
        self.send_json({"items": rank_items(query)})

    def get_starters(self):
        reload_catalog_if_changed()
        self.send_json(
            {"items": [item_details(name) for name in STARTER_ITEMS if name in ITEMS]}
        )

    def get_non_ingredients(self):
        reload_catalog_if_changed()
        items = non_ingredient_items()
        self.send_json(
            {
                "count": len(items),
                "total": len(ITEMS),
                "items": items,
            }
        )

    def get_tree(self, query):
        reload_catalog_if_changed()
        name = find_item(query)
        if name is None:
            self.send_json({"error": "Item not found. Try another search."}, 404)
            return
        self.send_json(
            {
                "item": item_details(name),
                "ingredients": recipe_options(name),
                "used_in": related_items(name, "used_in"),
                "upgrades": item_upgrades(name),
                "farming": item_farming(name),
            }
        )

    def log_message(self, format_string, *args):
        print("%s - %s" % (self.address_string(), format_string % args))


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 5050), CraftyHandler)
    print("Arc Raiders Crafty is running at http://127.0.0.1:5050")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Arc Raiders Crafty.")
    finally:
        server.server_close()
