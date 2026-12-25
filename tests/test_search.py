import json
import threading
import unittest
import urllib.error
import urllib.request
import xml.etree.ElementTree as ElementTree
from http.server import ThreadingHTTPServer
from pathlib import Path

from app import (
    ITEMS,
    LOOT_AREA_ICONS,
    RECYCLED_FROM,
    RECYCLES_TO,
    STARTER_ITEMS,
    USES,
    CraftyHandler,
    item_details,
    item_farming,
    item_upgrades,
    non_ingredient_items,
    rank_items,
    recipe_options,
    related_items,
)
from build_catalog import guide_bucket


class ItemSearchTests(unittest.TestCase):
    def test_corrects_multiple_spelling_mistakes(self):
        results = rank_items("mechincal componnts")

        self.assertEqual(results[0]["name"], "Mechanical Components")

    def test_keeps_exact_partial_matches_ahead_of_fuzzy_matches(self):
        results = rank_items("metal")

        self.assertEqual(results[0]["name"], "Metal Parts")

    def test_returns_no_suggestions_for_unrelated_search(self):
        self.assertEqual(rank_items("spaceship"), [])

    def test_loads_full_community_catalog(self):
        self.assertGreaterEqual(len(ITEMS), 590)

    def test_items_receive_original_category_icon_types(self):
        self.assertEqual(item_details("Il Toro")["icon"], "shotgun")
        self.assertEqual(item_details("Herbal Bandage")["icon"], "medical")
        self.assertEqual(item_details("Metal Parts")["icon"], "metal-parts")

    def test_every_catalog_icon_has_an_svg_illustration(self):
        sprite_path = Path(__file__).resolve().parents[1] / "static" / "icons.svg"
        root = ElementTree.parse(sprite_path).getroot()
        symbols = {
            symbol.get("id")
            for symbol in root.findall("{http://www.w3.org/2000/svg}symbol")
        }
        icon_ids = {"icon-" + item_details(name)["icon"] for name in ITEMS}

        self.assertTrue(icon_ids.issubset(symbols), icon_ids - symbols)

    def test_catalog_recipe_edges_build_both_tree_directions(self):
        ingredients = related_items("Mechanical Components", "ingredients")
        self.assertEqual(
            {(item["name"], item["quantity"]) for item in ingredients},
            {("Metal Parts", 7), ("Rubber Parts", 3)},
        )

        used_in = related_items("Metal Parts", "used_in")
        self.assertIn(
            ("Mechanical Components", 7),
            {(item["name"], item["quantity"]) for item in used_in},
        )

    def test_alternative_recipes_keep_their_ingredient_sets_separate(self):
        options = recipe_options("Herbal Bandage")

        self.assertEqual(len(options), 2)
        ingredient_sets = {
            frozenset((item["name"], item["quantity"]) for item in option["ingredients"])
            for option in options
        }
        self.assertEqual(
            ingredient_sets,
            {
                frozenset({("Durable Cloth", 1), ("Great Mullein", 1)}),
                frozenset({("Fabric", 14), ("Great Mullein", 1)}),
            },
        )

    def test_every_catalog_item_exposes_an_icon_url(self):
        for name in ITEMS:
            icon_url = item_details(name)["icon_url"]
            self.assertIsInstance(icon_url, str, name)
            self.assertTrue(icon_url.startswith("https://"), f"{name}: {icon_url!r}")

    def test_arc_performance_steel_used_in_silencer_ii_blueprint(self):
        used_in = related_items("ARC Performance Steel", "used_in")
        self.assertIn(
            ("Silencer II Blueprint", 5),
            {(item["name"], item["quantity"]) for item in used_in},
        )

        ingredients = related_items("Silencer II Blueprint", "ingredients")
        self.assertIn(
            ("ARC Performance Steel", 5),
            {(item["name"], item["quantity"]) for item in ingredients},
        )

    def test_starter_items_exist_with_icon_urls(self):
        self.assertEqual(len(STARTER_ITEMS), 6)
        for name in STARTER_ITEMS:
            self.assertIn(name, ITEMS)
            icon_url = item_details(name)["icon_url"]
            self.assertIsInstance(icon_url, str, name)
            self.assertTrue(icon_url.startswith("https://"), f"{name}: {icon_url!r}")

    def test_workshop_and_outpost_upgrades_are_loaded(self):
        def summary(name):
            return {(u["kind"], u["label"], u["quantity"]) for u in item_upgrades(name)}

        self.assertEqual(
            summary("Metal Parts"),
            {("workshop", "Gunsmith 1", 20), ("workshop", "Refiner 1", 60)},
        )
        self.assertIn(("outpost", "Expand Outpost", 3), summary("Steel Cable"))
        self.assertEqual(
            summary("Planks"),
            {
                ("outpost", "Outpost Unlock (Stage 2)", 3),
                ("outpost", "Research Station 1", 35),
            },
        )
        self.assertEqual(summary("Emperor Modulator"), {("outpost", "Gunsmith 4", 1)})
        self.assertEqual(summary("Dog Collar"), {("workshop", "Scrappy 2", 1)})

    def test_blueprint_requirements_expose_blueprint_item_and_unlocks(self):
        il_toro_options = recipe_options("Il Toro")
        self.assertEqual(len(il_toro_options), 1)
        bp = il_toro_options[0]["blueprint"]
        self.assertEqual(bp["name"], "Il Toro Blueprint")
        self.assertTrue(bp["icon_url"].startswith("https://"))
        self.assertEqual(
            {(child["name"], child["quantity"]) for child in bp["children"]},
            {("Research Points", 1500), ("Shredder Gyro", 5)},
        )

        used_in = related_items("Il Toro Blueprint", "used_in")
        self.assertIn(
            ("Il Toro", "unlocks"),
            {(item["name"], item.get("relation")) for item in used_in},
        )

        mech_options = recipe_options("Mechanical Components")
        self.assertIsNone(mech_options[0].get("blueprint"))

    def test_non_ingredient_items_excludes_all_recipe_ingredients(self):
        results = non_ingredient_items()
        names = [item["name"] for item in results]

        self.assertEqual(names, sorted(names, key=str.casefold))
        self.assertTrue(set(names).isdisjoint(USES))
        self.assertEqual(len(results) + len(USES), len(ITEMS))

        for ingredient in ("Metal Parts", "Rubber Parts", "Wires", "Mechanical Components"):
            self.assertNotIn(ingredient, names)

        by_name = {item["name"]: item for item in results}
        self.assertTrue(by_name["Il Toro"]["craftable"])
        self.assertEqual(by_name["Il Toro"]["upgrade_count"], 0)
        self.assertEqual(by_name["Il Toro"]["unlocks_count"], 0)

        self.assertTrue(by_name["Herbal Bandage"]["craftable"])
        self.assertFalse(by_name["Dog Collar"]["craftable"])
        self.assertGreaterEqual(by_name["Dog Collar"]["upgrade_count"], 1)

        self.assertTrue(by_name["Il Toro Blueprint"]["craftable"])
        self.assertGreaterEqual(by_name["Il Toro Blueprint"]["unlocks_count"], 1)

    def test_non_ingredients_api_endpoint_returns_matching_payload(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), CraftyHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/api/non-ingredients"
            with urllib.request.urlopen(url, timeout=5) as response:
                self.assertEqual(response.status, 200)
                payload = json.loads(response.read().decode("utf-8"))
        finally:
            server.shutdown()
            server.server_close()

        expected = non_ingredient_items()
        self.assertEqual(payload["count"], len(payload["items"]))
        self.assertEqual(payload["total"], len(ITEMS))
        self.assertEqual(payload["items"], expected)

    def test_matches_item_initials_and_acronyms(self):
        expected = {
            "mc": "Mechanical Components",
            "mp": "Metal Parts",
            "rp": "Rubber Parts",
            "sgp": "Simple Gun Parts",
            "hb": "Herbal Bandage",
            "itb": "Il Toro Blueprint",
        }
        for query, item_name in expected.items():
            results = rank_items(query)
            self.assertTrue(results, query)
            self.assertEqual(results[0]["name"], item_name, query)

    def test_matches_multi_word_prefixes(self):
        results = rank_items("mech comp")

        self.assertTrue(results)
        self.assertEqual(results[0]["name"], "Mechanical Components")

    def test_catalog_contains_farming_metadata_and_valid_recycling_edges(self):
        items_with_areas = sum(1 for info in ITEMS.values() if info.get("loot_areas"))
        items_with_sources = sum(1 for info in ITEMS.values() if info.get("source_tags"))
        self.assertGreaterEqual(items_with_areas, 200)
        self.assertGreaterEqual(items_with_sources, 400)
        self.assertGreaterEqual(len(RECYCLES_TO), 250)

        for input_name, outputs in RECYCLES_TO.items():
            self.assertIn(input_name, ITEMS)
            for field in ("recycle", "salvage"):
                for out in outputs[field]:
                    self.assertIn(out["name"], ITEMS)
                    self.assertGreater(out["quantity"], 0)

    def test_recycling_indexes_map_both_directions(self):
        alarm = item_farming("Alarm Clock")
        alarm_outputs = {(o["name"], o["quantity"]) for o in alarm["recycles_to"]["recycle"]}
        self.assertIn(("Plastic Parts", 6), alarm_outputs)
        self.assertIn(("Processor", 1), alarm_outputs)
        self.assertIn("Residential", alarm["loot_areas"])

        wires_sources = {s["name"] for s in RECYCLED_FROM.get("Wires", [])}
        metal_sources = {s["name"] for s in RECYCLED_FROM.get("Metal Parts", [])}
        self.assertGreaterEqual(len(wires_sources), 3)
        self.assertGreaterEqual(len(metal_sources), 5)
        self.assertIn("Acoustic Guitar", wires_sources)

    def test_guide_chunks_and_routes_exist_and_parse(self):
        guides_dir = Path(__file__).resolve().parents[1] / "data" / "guides"
        routes_data = json.loads((guides_dir / "routes.json").read_text(encoding="utf-8"))
        routes = routes_data["routes"]
        self.assertEqual(len(routes), 13)
        area_names = {r["loot_area"] for r in routes}
        for expected_area in (
            "Industrial",
            "Mechanical",
            "Electrical",
            "Technological",
            "Residential",
            "Commercial",
            "Medical",
            "Nature",
            "Security",
            "ARC",
            "Exodus",
            "Old World",
            "Raider",
        ):
            self.assertIn(expected_area, area_names)
            self.assertTrue(
                LOOT_AREA_ICONS.get(expected_area, "").startswith("https://"),
                expected_area,
            )

        for route in routes:
            self.assertTrue(
                route.get("icon_url", "").startswith("https://"),
                route["loot_area"],
            )

        for bucket in ("a-f", "g-m", "n-s", "t-z"):
            path = guides_dir / f"items-{bucket}.json"
            self.assertTrue(path.is_file(), path)
            chunk = json.loads(path.read_text(encoding="utf-8"))
            self.assertIsInstance(chunk, dict)
            self.assertGreater(len(chunk), 0)
            for item_name in chunk:
                self.assertEqual(guide_bucket(item_name), bucket, item_name)

        tz_chunk = json.loads((guides_dir / "items-t-z.json").read_text(encoding="utf-8"))
        self.assertIn("Wires", tz_chunk)
        self.assertTrue(tz_chunk["Wires"].get("curated"))

    def test_tree_and_guide_endpoints_serve_farming_data_and_block_traversal(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), CraftyHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with urllib.request.urlopen(f"{base}/api/tree?item=Wires", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                tree_payload = json.loads(resp.read().decode("utf-8"))
                self.assertIn("farming", tree_payload)
                self.assertIn("Electrical", tree_payload["farming"]["loot_areas"])
                self.assertTrue(
                    tree_payload["farming"]["loot_area_icons"]["Electrical"].startswith("https://")
                )
                self.assertGreaterEqual(len(tree_payload["farming"]["recycled_from"]), 3)

            for guide_path in (
                "/static/voice.js",
                "/data/guides/routes.json",
                "/data/guides/items-t-z.json",
                "/api/farming-routes",
            ):
                with urllib.request.urlopen(f"{base}{guide_path}", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    body = resp.read().decode("utf-8")
                    if guide_path.endswith(".json") or guide_path.startswith("/api/"):
                        payload = json.loads(body)
                        self.assertIsInstance(payload, dict)
                    else:
                        self.assertIn("CraftyVoice", body)

            for bad_path in (
                "/data/guides/../catalog.json",
                "/data/guides/..%2fcatalog.json",
                "/data/guides/missing.json",
            ):
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(f"{base}{bad_path}", timeout=5)
                self.assertEqual(ctx.exception.code, 404)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
