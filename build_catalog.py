import argparse
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

API_URL = "https://arcraiders.wiki/w/api.php"
USER_AGENT = "ArcRaidersCrafty/1.0"
DATA_DIR = Path(__file__).resolve().parent / "data"
CATALOG_PATH = DATA_DIR / "catalog.json"
OVERRIDES_PATH = DATA_DIR / "farming_overrides.json"
GUIDES_DIR = DATA_DIR / "guides"
GUIDE_BUCKETS = ("a-f", "g-m", "n-s", "t-z")
BATCH_SIZE = 50
HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
WIKI_LINK_RE = re.compile(r"\[\[([^|\]]+)(?:\|([^\]]+))?\]\]")
PRICE_TPL_RE = re.compile(r"\{\{Price\|([^|}]+)\|([^|}]+)(?:\|[^}]*)?\}\}", re.IGNORECASE)
GENERIC_TPL_RE = re.compile(r"\{\{[^{}]*\}\}")
HTML_BREAK_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
HTML_TAG_RE = re.compile(r"<[^>]+>")


def api_get(params):
    """Query the Arc Raiders Wiki MediaWiki API and return parsed JSON."""
    query = urllib.parse.urlencode({**params, "format": "json"})
    request = urllib.request.Request(
        f"{API_URL}?{query}",
        headers={"User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(request) as response:
        return json.loads(response.read().decode("utf-8"))


def cargo_all(table, fields):
    """Fetch all rows from a Cargo table using offset pagination."""
    rows = []
    offset = 0
    while True:
        data = api_get(
            {
                "action": "cargoquery",
                "tables": table,
                "fields": fields,
                "limit": 500,
                "offset": offset,
            }
        )["cargoquery"]
        rows.extend(entry["title"] for entry in data)
        if len(data) < 500:
            break
        offset += 500
    return rows


def fetch_weapon_titles():
    """Fetch all page titles transcluding Template:Infobox_weapon."""
    titles = []
    eicontinue = None
    while True:
        params = {
            "action": "query",
            "list": "embeddedin",
            "eititle": "Template:Infobox_weapon",
            "einamespace": 0,
            "eilimit": 500,
        }
        if eicontinue:
            params["eicontinue"] = eicontinue
        data = api_get(params)
        titles.extend(page["title"] for page in data["query"]["embeddedin"])
        eicontinue = data.get("continue", {}).get("eicontinue")
        if not eicontinue:
            break
    return titles


def clean_field(value):
    """Strip HTML comments and surrounding whitespace from a wikitext field."""
    if not value:
        return ""
    return HTML_COMMENT_RE.sub("", value).strip()


def extract_infobox_field(wikitext, field_name):
    """Extract a single infobox parameter value from page wikitext."""
    match = re.search(
        rf"^\|\s*{re.escape(field_name)}\s*=\s*(.*)$",
        wikitext,
        re.MULTILINE,
    )
    return clean_field(match.group(1)) if match else ""


def normalize_file_title(image_name):
    """Ensure a wiki image name starts with 'File:'."""
    cleaned = clean_field(image_name)
    if not cleaned:
        return ""
    return cleaned if cleaned.lower().startswith("file:") else f"File:{cleaned}"


def fetch_page_details(titles, allow_missing=False):
    """Batch-fetch wiki URLs, revision IDs, and wikitext for all item pages."""
    details = {}
    for start in range(0, len(titles), BATCH_SIZE):
        batch = titles[start : start + BATCH_SIZE]
        data = api_get(
            {
                "action": "query",
                "titles": "|".join(batch),
                "prop": "info|revisions",
                "inprop": "url",
                "rvprop": "ids|content",
                "rvslots": "main",
            }
        )
        norm_map = {
            item["from"]: item["to"]
            for item in data["query"].get("normalized", [])
        }
        by_title = {
            page["title"]: page for page in data["query"]["pages"].values()
        }
        for title in batch:
            resolved_title = norm_map.get(title, title)
            page = by_title.get(resolved_title)
            if not page or "revisions" not in page:
                if allow_missing:
                    continue
                raise ValueError(f"Missing wiki page or revision for {title!r}")
            revision = page["revisions"][0]
            revid = revision["revid"]
            wikitext = revision["slots"]["main"]["*"]
            details[title] = {
                "wiki_url": page["fullurl"],
                "source_url": f"https://arcraiders.wiki/w/index.php?oldid={revid}",
                "wikitext": wikitext,
            }
    return details


def guide_bucket(name):
    """Map an item name to a deterministic lazy-loaded guide chunk key."""
    stripped = (name or "").strip().casefold()
    for ch in stripped:
        if "a" <= ch <= "z":
            if ch <= "f":
                return "a-f"
            if ch <= "m":
                return "g-m"
            if ch <= "s":
                return "n-s"
            return "t-z"
    return "t-z"


def clean_wiki_text(value):
    """Strip MediaWiki links, price templates, HTML tags, and bold/italic markers."""
    text = HTML_COMMENT_RE.sub("", value or "")
    text = PRICE_TPL_RE.sub(lambda m: f"{m.group(1).strip()} {m.group(2).strip()}", text)
    text = WIKI_LINK_RE.sub(lambda m: (m.group(2) or m.group(1)).strip(), text)
    text = GENERIC_TPL_RE.sub("", text)
    text = HTML_TAG_RE.sub(" ", text)
    text = text.replace("'''", "").replace("''", "")
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\(\s*,?\s*\)", "", text).strip()
    text = re.sub(r"\(\s*,\s*", "(", text)
    text = re.sub(r",\s*\)", ")", text)
    text = text.rstrip(":;, ")
    return text.strip()


def _dedupe_preserve_order(values):
    seen = set()
    result = []
    for val in values:
        cleaned = (val or "").strip()
        if not cleaned:
            continue
        key = cleaned.casefold()
        if key in seen:
            continue
        seen.add(key)
        result.append(cleaned)
    return result


def parse_locations(raw_value):
    """Parse Cargo or infobox location values into a deduplicated list of loot areas."""
    if not raw_value:
        return []
    text = HTML_COMMENT_RE.sub("", raw_value)
    text = HTML_BREAK_RE.sub("\n", text)
    text = re.sub(r"[;,]", "\n", text)
    parts = []
    for line in text.splitlines():
        cleaned = clean_wiki_text(line)
        if cleaned:
            parts.append(cleaned)
    return _dedupe_preserve_order(parts)


def parse_sources_section(wikitext):
    """Extract structured acquisition hints from an item's == Sources == wikitext."""
    source_tags = []
    containers = []
    enemies = []
    traders = []
    notes = []

    match = re.search(
        r"^==\s*Sources\s*==\s*(.*?)(?=^==[^=]|\Z)",
        wikitext or "",
        re.MULTILINE | re.DOTALL | re.IGNORECASE,
    )
    if not match:
        return {
            "source_tags": [],
            "containers": [],
            "enemies": [],
            "traders": [],
            "notes": [],
        }

    body = match.group(1)
    top_context = ""
    sub_context = ""
    skip_generic_labels = {
        "scavenging",
        "recycling",
        "crafting",
        "arc",
        "quests",
        "harvesting",
        "scrappy",
        "trading",
        "trader",
    }

    for raw_line in body.splitlines():
        bullet_match = re.match(r"^(\*+)\s*(.+)$", raw_line.strip())
        if not bullet_match:
            continue
        depth = len(bullet_match.group(1))
        raw_content = bullet_match.group(2).strip()
        cleaned = clean_wiki_text(raw_content)
        lower = cleaned.casefold()
        if not cleaned:
            continue

        if depth == 1:
            sub_context = ""
            if "scaveng" in lower or "loot" in lower:
                top_context = "scavenging"
                source_tags.append("scavenging")
            elif "harvest" in lower:
                top_context = "harvesting"
                source_tags.append("harvesting")
                if lower not in skip_generic_labels:
                    notes.append(cleaned)
            elif "recycl" in lower or "salvag" in lower:
                top_context = "recycling"
                source_tags.append("recycling")
            elif "craft" in lower:
                top_context = "crafting"
                source_tags.append("crafting")
            elif "sold by" in lower or "trader" in lower or "buy" in lower or "purchase" in lower:
                top_context = "trader"
                source_tags.append("trader")
                traders.append(cleaned)
            elif "scrappy" in lower:
                top_context = "scrappy"
                source_tags.append("scrappy")
                notes.append("Brought back by Scrappy")
            elif "quest" in lower:
                top_context = "quests"
                source_tags.append("quests")
                if lower not in {"quests", "quest"}:
                    notes.append(cleaned)
                else:
                    notes.append("Reward from quests")
            elif "arc" in lower:
                top_context = "arc"
                source_tags.append("arc")
                if lower != "arc":
                    notes.append(cleaned)
            else:
                top_context = "other"
                notes.append(cleaned)
        elif depth == 2:
            if lower == "arc" or "found inside arc" in lower or "dropped by arc" in lower:
                sub_context = "arc"
                source_tags.append("arc")
                if "found inside" in lower or "dropped by" in lower:
                    notes.append(cleaned)
            elif top_context == "scavenging":
                sub_context = "container"
                if lower not in skip_generic_labels:
                    containers.append(cleaned)
            elif top_context == "trader":
                traders.append(cleaned)
            elif lower not in skip_generic_labels:
                notes.append(cleaned)
        else:
            if sub_context == "arc" or top_context == "arc":
                source_tags.append("arc")
                enemies.append(cleaned)
            elif top_context == "scavenging":
                containers.append(cleaned)
            elif top_context == "trader":
                traders.append(cleaned)
            elif lower not in skip_generic_labels:
                notes.append(cleaned)

    return {
        "source_tags": _dedupe_preserve_order(source_tags),
        "containers": _dedupe_preserve_order(containers),
        "enemies": _dedupe_preserve_order(enemies),
        "traders": _dedupe_preserve_order(traders),
        "notes": _dedupe_preserve_order(notes),
    }


def build_recycling(valid_item_names):
    """Fetch and assemble recycling and salvaging yields from the Cargo recycling table."""
    rows = cargo_all(
        "recycling",
        "_pageName=page,recipeType,inputItem,outputItem,outputQty",
    )
    grouped = {}
    for row in rows:
        input_item = (row.get("inputItem") or row.get("page") or "").strip()
        output_item = (row.get("outputItem") or "").strip()
        recipe_type = (row.get("recipeType") or "").strip().casefold()
        qty_raw = (row.get("outputQty") or "").strip()
        if not input_item or not output_item:
            continue
        if input_item not in valid_item_names or output_item not in valid_item_names:
            continue
        if recipe_type == "recycling":
            field = "recycle"
        elif recipe_type == "salvaging":
            field = "salvage"
        else:
            continue
        qty = int(qty_raw) if qty_raw.isdigit() and int(qty_raw) > 0 else 1
        entry = grouped.setdefault(
            input_item,
            {"recycle": [], "salvage": [], "_seen_recycle": set(), "_seen_salvage": set()},
        )
        seen_key = f"_seen_{field}"
        pair = (output_item, qty)
        if pair not in entry[seen_key]:
            entry[seen_key].add(pair)
            entry[field].append({"name": output_item, "quantity": qty})

    recycling = []
    for input_item in sorted(grouped, key=lambda name: (name.casefold(), name)):
        entry = grouped[input_item]
        record = {"input": input_item}
        if entry["recycle"]:
            record["recycle"] = sorted(
                entry["recycle"], key=lambda o: (-o["quantity"], o["name"].casefold())
            )
        if entry["salvage"]:
            record["salvage"] = sorted(
                entry["salvage"], key=lambda o: (-o["quantity"], o["name"].casefold())
            )
        if "recycle" in record or "salvage" in record:
            recycling.append(record)
    return recycling


def load_farming_overrides():
    """Load human-authored loot zone routes and curated item guides."""
    if not OVERRIDES_PATH.exists():
        return {"routes": [], "items": {}}
    return json.loads(OVERRIDES_PATH.read_text(encoding="utf-8"))


def build_farming_guides(items, recipes, recycling, page_details, cargo_locations=None):
    """Enrich catalog items with compact farming tags and write lazy-loaded guide chunks."""
    overrides = load_farming_overrides()
    override_routes = overrides.get("routes", [])
    override_items = overrides.get("items", {})
    cargo_locations = cargo_locations or {}

    has_recipe = {r["item"] for r in recipes}
    recycled_from_set = set()
    for rec in recycling:
        for field in ("recycle", "salvage"):
            for out in rec.get(field, []):
                recycled_from_set.add(out["name"])

    route_id_by_area = {
        route["loot_area"].casefold(): route["id"]
        for route in override_routes
        if route.get("loot_area") and route.get("id")
    }

    uses_count = {}
    for recipe in recipes:
        for option in recipe.get("options", []):
            for ing in option.get("ingredients", []):
                uses_count[ing["name"]] = uses_count.get(ing["name"], 0) + 1

    starter_names = {
        "Mechanical Components",
        "Metal Parts",
        "Wires",
        "Rubber Parts",
        "Il Toro",
        "Herbal Bandage",
    }

    items_by_area = {}
    buckets = {bucket: {} for bucket in GUIDE_BUCKETS}

    for item in items:
        name = item["name"]
        wikitext = page_details.get(name, {}).get("wikitext", "")

        raw_cargo_loc = cargo_locations.get(name, "")
        loot_areas = parse_locations(raw_cargo_loc)
        if not loot_areas and wikitext:
            loot_areas = parse_locations(extract_infobox_field(wikitext, "location"))

        parsed = parse_sources_section(wikitext)
        tags = list(parsed["source_tags"])
        if name in recycled_from_set:
            tags.append("recycling")
        if name in has_recipe:
            tags.append("crafting")
        if any(area.casefold() == "arc" for area in loot_areas) or parsed["enemies"]:
            tags.append("arc")
        tags = _dedupe_preserve_order(tags)

        if loot_areas:
            item["loot_areas"] = loot_areas
        else:
            item.pop("loot_areas", None)
        if tags:
            item["source_tags"] = tags
        else:
            item.pop("source_tags", None)

        for area in loot_areas:
            items_by_area.setdefault(area.casefold(), []).append(name)

        curated = override_items.get(name)
        guide_entry = {}
        if curated:
            for key in ("best_method", "summary", "tips", "recommended_recyclables", "route_ids"):
                if key in curated:
                    guide_entry[key] = curated[key]
        if parsed["containers"]:
            guide_entry["containers"] = parsed["containers"]
        if parsed["enemies"]:
            guide_entry["enemies"] = parsed["enemies"]
        if parsed["traders"]:
            guide_entry["traders"] = parsed["traders"]
        if parsed["notes"]:
            guide_entry["notes"] = parsed["notes"]

        if "route_ids" not in guide_entry and loot_areas:
            derived_routes = [
                route_id_by_area[area.casefold()]
                for area in loot_areas
                if area.casefold() in route_id_by_area
            ]
            if derived_routes:
                guide_entry["route_ids"] = _dedupe_preserve_order(derived_routes)

        if guide_entry:
            if curated:
                guide_entry["curated"] = True
            buckets[guide_bucket(name)][name] = guide_entry

    all_areas = _dedupe_preserve_order(
        [route.get("loot_area", "") for route in override_routes]
        + [area for item in items for area in item.get("loot_areas", [])]
    )
    area_file_titles = {area: f"File:Icon {area}.png" for area in all_areas}
    resolved_area_icons = resolve_image_urls(area_file_titles.values(), width=96)
    loot_area_icons = {
        area: resolved_area_icons[file_title]
        for area, file_title in sorted(area_file_titles.items(), key=lambda kv: kv[0].casefold())
        if resolved_area_icons.get(file_title, "").startswith("https://")
    }

    routes_payload = {"routes": []}
    for route in override_routes:
        loot_area = route.get("loot_area") or ""
        area_key = loot_area.casefold()
        area_items = items_by_area.get(area_key, [])
        featured = sorted(
            area_items,
            key=lambda n: (0 if n in starter_names else 1, -uses_count.get(n, 0), n.casefold()),
        )[:6]
        routes_payload["routes"].append(
            {
                **route,
                "icon_url": loot_area_icons.get(loot_area, ""),
                "item_count": len(area_items),
                "featured_items": featured,
            }
        )

    GUIDES_DIR.mkdir(parents=True, exist_ok=True)
    routes_path = GUIDES_DIR / "routes.json"
    routes_path.write_text(
        json.dumps(routes_payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    guide_counts = {}
    for bucket, entries in buckets.items():
        bucket_path = GUIDES_DIR / f"items-{bucket}.json"
        sorted_entries = dict(sorted(entries.items(), key=lambda kv: (kv[0].casefold(), kv[0])))
        bucket_path.write_text(
            json.dumps(sorted_entries, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        guide_counts[bucket] = len(sorted_entries)

    return len(routes_payload["routes"]), guide_counts, loot_area_icons


def resolve_image_urls(file_titles, width=348):
    """Batch-resolve MediaWiki File: titles into HTTPS thumbnail or original URLs."""
    unique_files = sorted({title for title in file_titles if title})
    resolved = {}
    for start in range(0, len(unique_files), BATCH_SIZE):
        batch = unique_files[start : start + BATCH_SIZE]
        data = api_get(
            {
                "action": "query",
                "titles": "|".join(batch),
                "prop": "imageinfo",
                "iiprop": "url",
                "iiurlwidth": width,
            }
        )
        norm_map = {
            item["from"]: item["to"]
            for item in data["query"].get("normalized", [])
        }
        by_title = {
            page["title"]: page for page in data["query"]["pages"].values()
        }
        for file_title in batch:
            resolved_title = norm_map.get(file_title, file_title)
            page = by_title.get(resolved_title, {})
            info = (page.get("imageinfo") or [{}])[0]
            url = info.get("thumburl") or info.get("url") or ""
            if url:
                resolved[file_title] = url
    return resolved


def build_items():
    """Fetch and assemble all catalog items from the live Arc Raiders Wiki."""
    cargo_items = cargo_all("items", "_pageName=page,name,image,rarity,type")
    weapon_titles = fetch_weapon_titles()

    raw_items = {}
    for row in cargo_items:
        page_name = row["page"].strip()
        raw_items[page_name] = {
            "category": clean_field(row.get("type")),
            "rarity": clean_field(row.get("rarity")),
            "image": normalize_file_title(row.get("image")),
            "is_weapon": False,
        }

    for title in weapon_titles:
        if title not in raw_items:
            raw_items[title] = {
                "category": "",
                "rarity": "",
                "image": "",
                "is_weapon": True,
            }

    raw_items.setdefault(
        "Research Points",
        {
            "category": "Currency",
            "rarity": "Common",
            "image": "File:Icon Research Points.png",
            "is_weapon": False,
        },
    )

    all_titles = sorted(raw_items, key=lambda name: (name.casefold(), name))
    page_details = fetch_page_details(all_titles)

    for title in all_titles:
        entry = raw_items[title]
        wikitext = page_details[title]["wikitext"]
        infobox_type = extract_infobox_field(wikitext, "type")
        if infobox_type:
            entry["category"] = infobox_type
        elif not entry["category"]:
            entry["category"] = "Unknown"

        if entry["is_weapon"]:
            entry["rarity"] = extract_infobox_field(wikitext, "rarity") or entry["rarity"]
            entry["image"] = normalize_file_title(
                extract_infobox_field(wikitext, "image") or entry["image"]
            )

        if not entry["rarity"]:
            entry["rarity"] = "Unknown"

    image_urls = resolve_image_urls(entry["image"] for entry in raw_items.values())

    items = []
    for title in all_titles:
        entry = raw_items[title]
        icon_url = image_urls.get(entry["image"], "")
        if not icon_url.startswith("https://"):
            raise ValueError(
                f"Failed to resolve HTTPS icon_url for {title!r} ({entry['image']!r})"
            )
        items.append(
            {
                "name": title,
                "category": entry["category"],
                "rarity": entry["rarity"],
                "wiki_url": page_details[title]["wiki_url"],
                "source_url": page_details[title]["source_url"],
                "icon_url": icon_url,
            }
        )
    return items


def parse_ingredients(raw_ingredients):
    """Parse Cargo crafting ingredient lists ('Name:Qty' or 'Name:Qty:Target')."""
    parsed = []
    for part in (raw_ingredients or "").split(","):
        cleaned = part.strip()
        if not cleaned:
            continue
        pieces = cleaned.split(":")
        name = pieces[0].strip()
        qty = int(pieces[1].strip()) if len(pieces) > 1 and pieces[1].strip().isdigit() else 1
        target = pieces[2].strip() if len(pieces) > 2 and pieces[2].strip() else name
        parsed.append((target, qty))
    return parsed


def format_method(row):
    """Build a concise crafting method label from a Cargo crafting row."""
    parts = []
    station = (row.get("requireStation") or "").strip()
    skill = (row.get("requireSkill") or "").strip()
    page = (row.get("page") or "").strip()
    result_item = (row.get("resultItem") or "").strip()
    result_qty_raw = (row.get("resultQty") or "").strip()

    if station:
        parts.append(station)
    if skill:
        parts.append(skill)
    if result_item and result_item != page and result_item.endswith(" I"):
        parts.append("Level I")
    if result_qty_raw.isdigit() and int(result_qty_raw) > 1:
        parts.append(f"Crafts \u00d7{int(result_qty_raw)}")

    return " \u00b7 ".join(parts) if parts else "Crafting"


def build_recipes(valid_item_names):
    """Fetch and assemble crafting recipes from the Cargo crafting table."""
    rows = cargo_all(
        "crafting",
        "_pageName=page,resultItem,resultQty,ingredients,requireBlueprint,requireStation,requireSkill",
    )

    by_item = {}
    for row in rows:
        page = row["page"].strip()
        parsed_ings = parse_ingredients(row.get("ingredients"))
        if not parsed_ings:
            continue
        if any(target == page for target, _ in parsed_ings):
            continue

        if page not in valid_item_names:
            raise ValueError(f"Crafting page not found in catalog items: {page!r}")

        deduped = []
        seen_pairs = set()
        for target, qty in parsed_ings:
            if target not in valid_item_names:
                raise ValueError(
                    f"Crafting ingredient {target!r} for {page!r} not found in catalog items"
                )
            pair = (target, qty)
            if pair not in seen_pairs:
                seen_pairs.add(pair)
                deduped.append({"name": target, "quantity": qty})

        blueprint = (row.get("requireBlueprint") or "").strip() or None
        if blueprint and blueprint not in valid_item_names:
            raise ValueError(
                f"Required blueprint {blueprint!r} for {page!r} not found in catalog items"
            )

        method = format_method(row)
        ing_key = frozenset((ing["name"], ing["quantity"]) for ing in deduped)
        option_key = (ing_key, blueprint)
        item_options = by_item.setdefault(page, {})
        if option_key in item_options:
            if method not in item_options[option_key]["methods"]:
                item_options[option_key]["methods"].append(method)
        else:
            option = {
                "methods": [method],
                "ingredients": deduped,
            }
            if blueprint:
                option["blueprint"] = blueprint
            item_options[option_key] = option

    recipes = []
    for item_name in sorted(by_item, key=lambda name: (name.casefold(), name)):
        recipes.append(
            {
                "item": item_name,
                "options": list(by_item[item_name].values()),
            }
        )
    return recipes


def add_upgrade_requirement(upgrades_map, key, metadata, item_name, quantity, valid_item_names):
    """Validate and append a deduplicated upgrade requirement entry."""
    if item_name not in valid_item_names:
        raise ValueError(
            f"Upgrade {metadata['label']!r} references unknown item: {item_name!r}"
        )
    entry = upgrades_map.setdefault(
        key,
        {
            **metadata,
            "requirements": [],
            "_seen": set(),
        },
    )
    pair = (item_name, quantity)
    if pair not in entry["_seen"]:
        entry["_seen"].add(pair)
        entry["requirements"].append({"name": item_name, "quantity": quantity})


def build_upgrades(valid_item_names):
    """Fetch and assemble Workshop, Scrappy, and Outpost upgrade requirements."""
    outpost_wt = api_get(
        {"action": "parse", "page": "Outpost", "prop": "wikitext"}
    )["parse"]["wikitext"]["*"]

    upgrades_map = {}
    outpost_station_items = set()

    # 1. Outpost stations (Gunsmith 4, Research Station 1-4)
    stations_match = re.search(
        r"^==\s*Stations\s*==\s*(.*?)(?=^==[^=]|^\Z)",
        outpost_wt,
        re.MULTILINE | re.DOTALL,
    )
    if stations_match:
        stations_body = stations_match.group(1)
        for tab_match in re.finditer(
            r"^\|\-\|\s*([^=\n]+?)\s*=\s*(.*?)(?=^\|\-\||</tabber>|\Z)",
            stations_body,
            re.MULTILINE | re.DOTALL,
        ):
            station_tab = tab_match.group(1).strip()
            tab_body = tab_match.group(2)
            for row in re.split(r"^\|-\s*$", tab_body, flags=re.MULTILINE):
                level_match = re.search(r"<big>\s*(\d+)\s*</big>", row)
                if not level_match:
                    continue
                table_level = int(level_match.group(1))
                for tpl_match in re.finditer(
                    r"\{\{Workshop upgrade\|([^|}]+)\|([^}]+)\}\}",
                    row,
                ):
                    station_name = tpl_match.group(1).strip() or station_tab
                    args = [part.strip() for part in tpl_match.group(2).split("|")]
                    qty = 1
                    item_name = ""
                    for arg in args:
                        if "=" in arg:
                            k, v = arg.split("=", 1)
                            if k.strip() == "qty" and v.strip().isdigit():
                                qty = int(v.strip())
                        elif not item_name:
                            item_name = arg
                    if not item_name:
                        continue
                    outpost_station_items.add((station_name, item_name))
                    add_upgrade_requirement(
                        upgrades_map,
                        ("outpost", station_name, table_level),
                        {
                            "kind": "outpost",
                            "target": station_name,
                            "level": table_level,
                            "label": f"{station_name} {table_level}",
                            "wiki_url": "https://arcraiders.wiki/wiki/Outpost",
                        },
                        item_name,
                        qty,
                        valid_item_names,
                    )

    # 2. Expand Outpost resources
    expand_match = re.search(
        r"^==\s*Expand Outpost\s*==\s*(.*?)(?=^==[^=]|^\Z)",
        outpost_wt,
        re.MULTILINE | re.DOTALL,
    )
    if expand_match:
        for req_match in re.finditer(
            r"^\*\s*(\d+)\s*[×x]\s*\[\[([^|\]]+)",
            expand_match.group(1),
            re.MULTILINE,
        ):
            qty = int(req_match.group(1))
            item_name = req_match.group(2).strip()
            add_upgrade_requirement(
                upgrades_map,
                ("outpost", "Expand Outpost", 1),
                {
                    "kind": "outpost",
                    "target": "Expand Outpost",
                    "level": 1,
                    "label": "Expand Outpost",
                    "wiki_url": "https://arcraiders.wiki/wiki/Outpost#Expand_Outpost",
                },
                item_name,
                qty,
                valid_item_names,
            )

    # 3. Sheltered Retreat (Outpost unlock project stages)
    for proj_match in re.finditer(
        r"\{\{Project item\|require\|stage=(\d+)\|([^|}]+)\|qty=(\d+)\}\}",
        outpost_wt,
    ):
        stage = int(proj_match.group(1))
        item_name = proj_match.group(2).strip()
        qty = int(proj_match.group(3))
        add_upgrade_requirement(
            upgrades_map,
            ("outpost", "Outpost Unlock", stage),
            {
                "kind": "outpost",
                "target": "Outpost Unlock",
                "level": stage,
                "label": f"Outpost Unlock (Stage {stage})",
                "wiki_url": "https://arcraiders.wiki/wiki/Outpost#Sheltered_Retreat",
            },
            item_name,
            qty,
            valid_item_names,
        )

    # 4. Workshop & Scrappy upgrades from Cargo workshopUpgrades table
    cargo_upgrades = cargo_all(
        "workshopUpgrades",
        "_pageName=page,station,stationLevel,itemPage,itemName,qty",
    )
    for row in cargo_upgrades:
        page = (row.get("page") or "").strip()
        station = (row.get("station") or "").strip()
        level_raw = (row.get("stationLevel") or "").strip()
        item_name = (row.get("itemPage") or row.get("itemName") or "").strip()
        qty_raw = (row.get("qty") or "").strip()
        if not station or not item_name or not level_raw.isdigit():
            continue
        if (station, item_name) in outpost_station_items:
            continue
        level = int(level_raw)
        qty = int(qty_raw) if qty_raw.isdigit() else 1
        wiki_url = (
            "https://arcraiders.wiki/wiki/Scrappy"
            if page == "Scrappy"
            else "https://arcraiders.wiki/wiki/Workshop"
        )
        add_upgrade_requirement(
            upgrades_map,
            ("workshop", station, level),
            {
                "kind": "workshop",
                "target": station,
                "level": level,
                "label": f"{station} {level}",
                "wiki_url": wiki_url,
            },
            item_name,
            qty,
            valid_item_names,
        )

    upgrades = []
    for entry in upgrades_map.values():
        entry.pop("_seen", None)
        upgrades.append(entry)

    upgrades.sort(key=lambda u: (u["kind"], u["target"].casefold(), u["level"]))
    return upgrades


def main():
    parser = argparse.ArgumentParser(description="Build Crafty item catalog and farming guides.")
    parser.add_argument(
        "--farming-only",
        action="store_true",
        help="Enrich existing data/catalog.json with wiki loot areas, recycling, and guide chunks without modifying core item/recipe/upgrade snapshots.",
    )
    args = parser.parse_args()

    if args.farming_only:
        catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
        items = catalog["items"]
        recipes = catalog["recipes"]
        valid_names = {item["name"] for item in items}

        cargo_items = cargo_all("items", "_pageName=page,location")
        cargo_locations = {
            (row.get("page") or "").strip(): (row.get("location") or "").strip()
            for row in cargo_items
            if (row.get("page") or "").strip()
        }
        all_titles = sorted(valid_names, key=lambda name: (name.casefold(), name))
        page_details = fetch_page_details(all_titles, allow_missing=True)
        recycling = build_recycling(valid_names)
        route_count, guide_counts, loot_area_icons = build_farming_guides(
            items, recipes, recycling, page_details, cargo_locations=cargo_locations
        )
        catalog["recycling"] = recycling
        catalog["loot_area_icons"] = loot_area_icons
        CATALOG_PATH.write_text(
            json.dumps(catalog, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        print(
            f"Enriched {len(items)} items with {len(recycling)} recycling records, "
            f"{len(loot_area_icons)} loot area icons, {route_count} routes, and guide buckets {guide_counts}."
        )
        return

    items = build_items()
    valid_names = {item["name"] for item in items}
    recipes = build_recipes(valid_names)
    upgrades = build_upgrades(valid_names)
    recycling = build_recycling(valid_names)
    cargo_items = cargo_all("items", "_pageName=page,location")
    cargo_locations = {
        (row.get("page") or "").strip(): (row.get("location") or "").strip()
        for row in cargo_items
        if (row.get("page") or "").strip()
    }
    page_details = fetch_page_details(
        sorted(valid_names, key=lambda name: (name.casefold(), name)),
        allow_missing=True,
    )
    route_count, guide_counts, loot_area_icons = build_farming_guides(
        items, recipes, recycling, page_details, cargo_locations=cargo_locations
    )
    catalog = {
        "items": items,
        "recipes": recipes,
        "upgrades": upgrades,
        "recycling": recycling,
        "loot_area_icons": loot_area_icons,
    }
    CATALOG_PATH.write_text(
        json.dumps(catalog, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(
        f"Wrote {len(items)} items, {len(recipes)} recipes, {len(upgrades)} upgrades, "
        f"{len(recycling)} recycling records, {len(loot_area_icons)} loot area icons, {route_count} routes, and guide buckets {guide_counts} to {CATALOG_PATH}"
    )


if __name__ == "__main__":
    main()
