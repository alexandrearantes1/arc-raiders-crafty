const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const voice = require("../static/voice.js");
const catalog = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "data", "catalog.json"), "utf8")
);
const itemNames = catalog.items.map((item) => item.name);

function simpleRank(query, limit = 3) {
    const q = query.trim().toLowerCase();
    return itemNames
        .filter((name) => name.toLowerCase().includes(q))
        .slice(0, limit)
        .map((name) => ({ name }));
}

function resolveCommand(transcript) {
    const parsed = voice.parseVoiceCommand(transcript);
    if (!parsed) return null;
    if (parsed.action === "item" || parsed.action === "guide") {
        const item = voice.resolveVoiceItem(itemNames, simpleRank, parsed.query, {
            strict: true,
            allowScan: true,
        });
        return { ...parsed, item };
    }
    return parsed;
}

test("loads bare item names without any wake phrase", () => {
    const metal = resolveCommand("metal parts");
    assert.equal(metal.action, "item");
    assert.equal(metal.item, "Metal Parts");

    const wires = resolveCommand("wires");
    assert.equal(wires.action, "item");
    assert.equal(wires.item, "Wires");

    const singular = resolveCommand("wire");
    assert.equal(singular.action, "item");
    assert.equal(singular.item, "Wires");
});

test("loads items spoken inside natural sentences", () => {
    assert.equal(resolveCommand("I need mechanical components").item, "Mechanical Components");
    assert.equal(resolveCommand("just found an alarm clock").item, "Alarm Clock");
    assert.equal(resolveCommand("check herbal bandage please").item, "Herbal Bandage");
});

test("keeps optional 'bring up' command, phonetics, and Roman numeral tiers", () => {
    assert.equal(resolveCommand("bring up metal parts").item, "Metal Parts");
    assert.equal(resolveCommand("arc power cell").item, "ARC Powercell");
    assert.equal(resolveCommand("ill toro").item, "Il Toro");
    assert.equal(resolveCommand("silencer 2").item, "Silencer II");
    assert.equal(resolveCommand("silencer 2 blueprint").item, "Silencer II Blueprint");
});

test("recognizes farming guide and workspace view commands", () => {
    const whereWires = resolveCommand("where to find wires");
    assert.equal(whereWires.action, "guide");
    assert.equal(whereWires.item, "Wires");

    const wiresGuide = resolveCommand("wires farming guide");
    assert.equal(wiresGuide.action, "guide");
    assert.equal(wiresGuide.item, "Wires");

    assert.deepEqual(resolveCommand("close farming guide"), {
        action: "close-guide",
        query: "",
    });
    assert.deepEqual(resolveCommand("farming zones"), {
        action: "view-zones",
        query: "",
    });
    assert.deepEqual(resolveCommand("non ingredients"), {
        action: "view-non-ingredients",
        query: "",
    });
});

test("ignores unrelated chatter with no matching item", () => {
    assert.equal(resolveCommand("open the door").item, null);
    assert.equal(resolveCommand("push left").item, null);
    assert.equal(resolveCommand("spaceship banana").item, null);
});
