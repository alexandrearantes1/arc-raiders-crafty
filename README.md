# Crafty — Arc Raiders crafting companion

A small, local app for exploring the ingredients and crafting uses of an item.
Search accepts close spelling matches, and changing the selected item animates shared
items into their new positions. The animation respects reduced-motion preferences.
The 2D crafting tree shows the selected item's ingredients and the items that use it.
On first load, choose from six suggested items or search the catalog; select any item
in the tree to center the view on it.

## Run locally

Requires Python 3.9 or newer. No packages need to be installed.

```sh
python3 app.py
```

Keep that terminal open and visit [http://127.0.0.1:5050](http://127.0.0.1:5050).
Stop the server with `Ctrl+C`.

The app bundles 524 item records from an ARC Forge community data snapshot checked
on 2026-09-22. It includes the crafting relationships available in that snapshot;
it is not an official or live game database and may be out of date.
The interface uses original, category-based SVG illustrations with rarity color
accents, plus a bespoke Metal Parts concept icon. These are not reproductions of
the game's item artwork.
It also uses an original, atmospheric wasteland backdrop and a CRAFTY app
wordmark rather than Embark's official logo or game key art.

The catalog is adapted from [ARC Forge](https://github.com/wangyz1999/arcforge)
and attributed to the [Arc Raiders Wiki](https://arcraiders.wiki/). The adapted
data is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
See [data/ATTRIBUTION.md](data/ATTRIBUTION.md) for the pinned source revision,
attribution, and adaptation details. The app does not bundle original game icons
or other Embark artwork; it uses generic symbols instead.
