import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

API_URL = "https://arcraiders.wiki/w/api.php"
USER_AGENT = "ArcRaidersCrafty/1.0"
CATALOG_PATH = Path(__file__).resolve().parent / "data" / "catalog.json"
BATCH_SIZE = 50
HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)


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


def fetch_page_details(titles):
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
            page = by_title[resolved_title]
            revision = page["revisions"][0]
            revid = revision["revid"]
            wikitext = revision["slots"]["main"]["*"]
            details[title] = {
                "wiki_url": page["fullurl"],
                "source_url": f"https://arcraiders.wiki/w/index.php?oldid={revid}",
                "wikitext": wikitext,
            }
    return details


def resolve_image_urls(file_titles):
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
                "iiurlwidth": 348,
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
    items = build_items()
    valid_names = {item["name"] for item in items}
    recipes = build_recipes(valid_names)
    upgrades = build_upgrades(valid_names)
    catalog = {"items": items, "recipes": recipes, "upgrades": upgrades}
    CATALOG_PATH.write_text(
        json.dumps(catalog, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(
        f"Wrote {len(items)} items, {len(recipes)} recipes, and {len(upgrades)} upgrades to {CATALOG_PATH}"
    )


if __name__ == "__main__":
    main()
