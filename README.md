# Crafty — Arc Raiders crafting companion

A fast, static-friendly companion for exploring Arc Raiders crafting chains,
workshop and outpost upgrades, recycling yields, and resource farming guides.
Search accepts initials (like `mc`, `sgp`) and close spelling matches, and
changing the selected item animates shared items into their new positions
(respecting reduced-motion preferences).

## Features

- **2D crafting tree:** Shows direct ingredients, alternative recipe options,
  blueprint unlocks, upgrade requirements, and everything an item crafts into.
- **Resource farming guides:**
  - Compact **Where to Find** card under the selected item with official wiki
    loot-area icons, source summaries, and quick access to the guide drawer.
  - **Raw-material acquisition panel** listing top recyclable/salvageable
    sources with direct links back into the tree.
  - **Slide-over farming guide drawer** (bottom sheet on mobile) with curated
    tips, route cards, containers, ARC enemy drops, traders, Speranza recycling
    (`REC`) vs. topside salvaging (`SLV`) yields, and a **Farm raw ingredients**
    rollup for crafted items.
  - Lazy-loaded guide chunks (`data/guides/routes.json` and four
    `items-*.json` buckets) with hover/focus prefetching and URL history sync
    (`?item=`, `&guide=1`, `?view=non-ingredients`, `?view=farming-zones&zone=`).
- **Non-ingredient index:** Filterable, lazily rendered view of items not used
  as a crafting ingredient.
- **Farming zones browser:** Browse all 13 loot areas (`Industrial`,
  `Mechanical`, `Electrical`, `Technological`, `Residential`, `Commercial`,
  `Medical`, `Nature`, `Security`, `ARC`, `Exodus`, `Old World`, `Raider`) with
  risk filters, maps, container types, official loot-area icons, and per-zone
  item lists.

## Run locally

Requires Python 3.9 or newer. No packages need to be installed.

```sh
python3 app.py
```

Keep that terminal open and visit [http://127.0.0.1:5050](http://127.0.0.1:5050).
Stop the server with `Ctrl+C`.

## Refresh data & run tests

- Enrich existing `data/catalog.json` with wiki loot areas, `== Sources ==`
  details, recycling/salvaging tables, loot-area icons, and lazy guide chunks
  while preserving curated overrides in `data/farming_overrides.json`:

  ```sh
  python3 build_catalog.py --farming-only
  ```

- Run a full rebuild from the live Arc Raiders Wiki:

  ```sh
  python3 build_catalog.py
  ```

- Run the unit test suite:

  ```sh
  python3 -m unittest discover -s tests -v
  ```

## Data & attribution

The bundled catalog holds **600 items**, crafting recipes, upgrade
requirements, **308 recycling records**, **13 loot-zone routes**, and
**508 item guide entries** (including 18 curated high-traffic guides in
`data/farming_overrides.json`). It is a community snapshot adapted from
[ARC Forge](https://github.com/wangyz1999/arcforge) and the
[Arc Raiders Wiki](https://arcraiders.wiki/), not an official or live game
database.

The adapted data is licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See
[data/ATTRIBUTION.md](data/ATTRIBUTION.md) for the pinned source revision,
attribution, and adaptation details. The interface uses original category-based
SVG fallback illustrations (plus a bespoke Metal Parts concept icon), an
original wasteland backdrop, and the CRAFTY wordmark rather than Embark's
official logo or game key art.
