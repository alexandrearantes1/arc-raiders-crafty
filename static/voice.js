(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.CraftyVoice = api;
    }
})(typeof window !== "undefined" ? window : globalThis, function () {
    const ROMAN_MAP = {
        "1": "I",
        "2": "II",
        "3": "III",
        "4": "IV",
        "5": "V",
        one: "I",
        two: "II",
        three: "III",
        four: "IV",
        five: "V",
        i: "I",
        ii: "II",
        iii: "III",
        iv: "IV",
        v: "V",
    };

    const LEADING_FILLER_RE = /^(?:the|a|an|some|my|for|me)\s+/i;
    const TRAILING_FILLER_RE = /\s+(?:please|for me|now|item|recipe|tree|page|card)$/i;

    const CLOSE_GUIDE_RE = /(?:^|\b)(?:close|hide|dismiss)\s+(?:the\s+)?(?:farming\s+)?(?:guide|drawer|panel)(?:\s+please)?$/i;
    const VIEW_ZONES_RE = /(?:^|\b)(?:(?:bring up|pull up|show(?:\s+me)?|open|go to)\s+)?(?:the\s+)?farming\s+(?:zones?|routes?)(?:\s+please)?$/i;
    const VIEW_NON_ING_RE = /(?:^|\b)(?:(?:bring up|pull up|show(?:\s+me)?|open|go to)\s+)?(?:the\s+)?non[- ]?ingredients?(?:\s+items?)?(?:\s+please)?$/i;

    const GUIDE_PREFIX_RE = /(?:^|\b)(?:where(?:'s|\s+is|\s+to)?\s+(?:find|get|loot|farm)|how\s+to\s+(?:find|get|farm)|(?:bring up|pull up|open|show(?:\s+me)?)\s+(?:the\s+)?(?:farming\s+)?guide\s+(?:for|of|to))\s+(.+)$/i;
    const GUIDE_SUFFIX_RE = /^(.+?)\s+(?:farming\s+guide|farm\s+guide|guide)$/i;

    const WAKE_PHRASE_GLOBAL_RE = /\b(?:bring up|pull up|look up|open item|show item|crafty)\s+/gi;
    const ONE_SHOT_PREFIX_RE = /^(?:(?:hey|ok|okay)\s+)?(?:crafty\s+)?(?:bring up|pull up|look up|show me|show|open|load|find|search for|search)\s+/i;

    function normalizeSpokenText(text) {
        return String(text || "")
            .toLowerCase()
            .replace(/[’']/g, "")
            .replace(/[^a-z0-9.\s-]+/g, " ")
            .replace(/-/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function compactKey(text) {
        return String(text || "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "");
    }

    function cleanSpokenQuery(text) {
        let cleaned = normalizeSpokenText(text);
        let prev = "";
        while (cleaned && cleaned !== prev) {
            prev = cleaned;
            cleaned = cleaned.replace(LEADING_FILLER_RE, "").trim();
            cleaned = cleaned.replace(TRAILING_FILLER_RE, "").trim();
        }
        return cleaned;
    }

    function findLastWakeRemainder(text) {
        const normalized = normalizeSpokenText(text);
        if (!normalized) return null;
        WAKE_PHRASE_GLOBAL_RE.lastIndex = 0;
        let lastEnd = -1;
        let match;
        while ((match = WAKE_PHRASE_GLOBAL_RE.exec(normalized)) !== null) {
            lastEnd = match.index + match[0].length;
        }
        if (lastEnd === -1) return null;
        const remainder = normalized.slice(lastEnd).trim();
        return remainder || null;
    }

    function parseVoiceCommand(rawTranscript, { requireWakePhrase = false } = {}) {
        const normalized = normalizeSpokenText(rawTranscript);
        if (!normalized) return null;

        if (CLOSE_GUIDE_RE.test(normalized)) {
            return { action: "close-guide", query: "" };
        }
        if (VIEW_ZONES_RE.test(normalized)) {
            return { action: "view-zones", query: "" };
        }
        if (VIEW_NON_ING_RE.test(normalized)) {
            return { action: "view-non-ingredients", query: "" };
        }

        const guidePrefixMatch = normalized.match(GUIDE_PREFIX_RE);
        if (guidePrefixMatch) {
            const query = cleanSpokenQuery(guidePrefixMatch[1]);
            if (query) return { action: "guide", query };
        }

        if (requireWakePhrase) {
            const remainder = findLastWakeRemainder(normalized);
            if (!remainder) return null;

            const cleanedRemainder = cleanSpokenQuery(remainder);
            const guideSuffix = cleanedRemainder.match(GUIDE_SUFFIX_RE);
            if (guideSuffix) {
                const guideQuery = cleanSpokenQuery(guideSuffix[1]);
                if (guideQuery) return { action: "guide", query: guideQuery };
            }
            if (!cleanedRemainder) return null;
            return { action: "item", query: cleanedRemainder };
        }

        const stripped = normalized.replace(ONE_SHOT_PREFIX_RE, "");
        const cleaned = cleanSpokenQuery(stripped);
        if (!cleaned) return null;

        const guideSuffix = cleaned.match(GUIDE_SUFFIX_RE);
        if (guideSuffix) {
            const guideQuery = cleanSpokenQuery(guideSuffix[1]);
            if (guideQuery) return { action: "guide", query: guideQuery };
        }
        return { action: "item", query: cleaned };
    }

    function addUnique(list, seen, value) {
        const v = String(value || "").replace(/\s+/g, " ").trim();
        if (!v) return;
        const k = v.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        list.push(v);
    }

    function expandSpokenVariants(query) {
        const base = cleanSpokenQuery(query);
        const variants = [];
        const seen = new Set();
        addUnique(variants, seen, base);
        if (!base) return variants;

        // Phonetic fixes for common Arc Raiders item names
        const phoneticFixes = [
            [/\b(?:ill|el|l)\s+toro\b/g, "il toro"],
            [/\b(?:ark|are\s+see)\b/g, "arc"],
            [/\bpower\s+cells?\b/g, "powercell"],
            [/\bbandages\b/g, "bandage"],
            [/\bblue\s+print\b/g, "blueprint"],
            [/\bmullin\b/g, "mullein"],
            [/\bmullen\b/g, "mullein"],
            [/\bsimple\s+gun\s+part\b/g, "simple gun parts"],
        ];
        let fixed = base;
        for (const [pattern, replacement] of phoneticFixes) {
            if (pattern.test(fixed)) {
                pattern.lastIndex = 0;
                const next = fixed.replace(pattern, replacement);
                addUnique(variants, seen, next);
                fixed = next;
            }
        }

        // Convert spoken tiers / numbers to Roman numerals (Mark/Mk/Level + trailing digit/word)
        const currentSnapshot = [...variants];
        for (const candidate of currentSnapshot) {
            const mkMatch = candidate.match(/^(.*?)\b(?:mark|mk\.?|level)\s+(1|2|3|4|5|one|two|three|four|five|i{1,3}|iv|v)\b(.*)$/i);
            if (mkMatch) {
                const roman = ROMAN_MAP[mkMatch[2].toLowerCase()];
                if (roman) {
                    const prefix = mkMatch[1].trim();
                    const suffix = mkMatch[3].trim();
                    addUnique(variants, seen, `${prefix} Mk. ${roman} ${suffix}`);
                    addUnique(variants, seen, `${prefix} ${roman} ${suffix}`);
                }
            }
            const trailingTier = candidate.match(/^(.*\S)\s+(1|2|3|4|5|one|two|three|four|five)$/i);
            if (trailingTier) {
                const roman = ROMAN_MAP[trailingTier[2].toLowerCase()];
                if (roman) {
                    addUnique(variants, seen, `${trailingTier[1]} ${roman}`);
                    addUnique(variants, seen, `${trailingTier[1]} Mk. ${roman}`);
                }
            }
            const midTier = candidate.match(/^(.*\S)\s+(1|2|3|4|5|one|two|three|four|five)\s+(blueprint)$/i);
            if (midTier) {
                const roman = ROMAN_MAP[midTier[2].toLowerCase()];
                if (roman) {
                    addUnique(variants, seen, `${midTier[1]} ${roman} ${midTier[3]}`);
                    addUnique(variants, seen, `${midTier[1]} Mk. ${roman} ${midTier[3]}`);
                }
            }
        }

        // Singular / plural fallback
        const prePluralSnapshot = [...variants];
        for (const candidate of prePluralSnapshot) {
            if (candidate.length > 3 && candidate.endsWith("s") && !candidate.endsWith("ss")) {
                addUnique(variants, seen, candidate.slice(0, -1));
            } else if (candidate.length > 2 && !candidate.endsWith("s")) {
                addUnique(variants, seen, `${candidate}s`);
            }
        }

        return variants;
    }

    function similarityRatio(a, b) {
        const s1 = compactKey(a);
        const s2 = compactKey(b);
        if (!s1 || !s2) return 0;
        if (s1 === s2) return 1;
        const dp = new Int32Array(s2.length + 1);
        for (let j = 0; j <= s2.length; j++) dp[j] = j;
        for (let i = 1; i <= s1.length; i++) {
            let prev = dp[0];
            dp[0] = i;
            for (let j = 1; j <= s2.length; j++) {
                const temp = dp[j];
                const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
                dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
                prev = temp;
            }
        }
        return 1 - dp[s2.length] / Math.max(s1.length, s2.length);
    }

    function isStrongVoiceMatch(variant, candidateName) {
        const vNorm = normalizeSpokenText(variant);
        const cNorm = normalizeSpokenText(candidateName);
        if (!vNorm || !cNorm) return false;

        const vCompact = compactKey(vNorm);
        const cCompact = compactKey(cNorm);
        if (vCompact === cCompact) return true;

        const vTokens = vNorm.split(" ").filter(Boolean);
        const cTokens = cNorm.split(" ").filter(Boolean);
        if (
            vTokens.length >= 2
            && vTokens.length >= Math.ceil(cTokens.length * 0.6)
            && vTokens.every((t) => cTokens.some((ct) => ct.startsWith(t)))
        ) {
            return true;
        }

        return similarityRatio(vNorm, cNorm) >= 0.78;
    }

    function buildScanCandidate(name) {
        return normalizeSpokenText(name).replace(/\./g, "").replace(/\s+/g, " ").trim();
    }

    function buildWordRegex(phrase) {
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, "gi");
    }

    function scanTranscriptForItem(names, variants) {
        const normalizedVariants = variants.map((v) =>
            normalizeSpokenText(v).replace(/\./g, "").replace(/\s+/g, " ").trim()
        ).filter(Boolean);

        // Build searchable phrase -> canonical item name map (including simple singular/plural aliases)
        let bestMatch = null;
        const testPhrase = (phrase, canonicalName, haystack) => {
            if (!phrase || phrase.length < 3) return;
            const re = buildWordRegex(phrase);
            let match;
            while ((match = re.exec(haystack)) !== null) {
                const startPos = match.index;
                const tokenCount = phrase.split(" ").length;
                const scoreLen = phrase.length;
                if (
                    !bestMatch
                    || tokenCount > bestMatch.tokenCount
                    || (tokenCount === bestMatch.tokenCount && scoreLen > bestMatch.scoreLen)
                    || (tokenCount === bestMatch.tokenCount && scoreLen === bestMatch.scoreLen && startPos > bestMatch.startPos)
                ) {
                    bestMatch = { name: canonicalName, tokenCount, scoreLen, startPos };
                }
            }
        };

        for (const name of names) {
            const base = buildScanCandidate(name);
            if (!base) continue;
            const aliases = [base];
            const compact = compactKey(base);
            if (compact !== base.replace(/\s+/g, "")) {
                aliases.push(compact);
            }
            if (base.length > 3 && base.endsWith("s") && !base.endsWith("ss")) {
                aliases.push(base.slice(0, -1));
            } else if (base.length > 3 && !base.endsWith("s")) {
                aliases.push(`${base}s`);
            }
            for (const haystack of normalizedVariants) {
                for (const alias of aliases) {
                    if (haystack.includes(alias)) {
                        testPhrase(alias, name, haystack);
                    }
                }
            }
        }
        return bestMatch ? bestMatch.name : null;
    }

    function resolveVoiceItem(itemNames, rankFn, spokenQuery, { strict = true, allowScan = true } = {}) {
        const names = Array.isArray(itemNames) ? itemNames : [...itemNames];
        const variants = expandSpokenVariants(spokenQuery);
        if (!variants.length) return null;

        const byLower = new Map();
        const byCompact = new Map();
        for (const name of names) {
            byLower.set(name.toLowerCase(), name);
            const c = compactKey(name);
            if (!byCompact.has(c)) byCompact.set(c, name);
        }

        // 1. Exact case-insensitive match
        for (const variant of variants) {
            const exact = byLower.get(variant.toLowerCase());
            if (exact) return exact;
        }

        // 2. Compact (punctuation/space-insensitive) exact match
        for (const variant of variants) {
            const compact = byCompact.get(compactKey(variant));
            if (compact) return compact;
        }

        // 3. Word-boundary scan inside natural sentences (longest match, then last mention)
        if (allowScan) {
            const scanned = scanTranscriptForItem(names, variants);
            if (scanned) return scanned;
        }

        // 4. Ranked fuzzy match fallback
        if (typeof rankFn === "function") {
            for (const variant of variants) {
                const matches = rankFn(variant, 3) || [];
                for (const entry of matches) {
                    const candidateName = typeof entry === "string" ? entry : entry && entry.name;
                    if (!candidateName) continue;
                    if (!strict || isStrongVoiceMatch(variant, candidateName)) {
                        return candidateName;
                    }
                }
            }
        }

        return null;
    }

    return {
        normalizeSpokenText,
        cleanSpokenQuery,
        expandSpokenVariants,
        parseVoiceCommand,
        resolveVoiceItem,
    };
});
