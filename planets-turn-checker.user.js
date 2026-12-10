// ==UserScript==
// @name         planets.nu Turn Checker
// @namespace    planets-turn-checker
// @version      0.7.0
// @description  Checks your planets.nu turn for common manual mistakes. Nothing is changed or sent to the game.
// @license      Apache-2.0
// @match        https://planets.nu/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * The script only reads the turn and lists findings. It never changes game
 * data and never ends a turn on its own: when the player ends the turn and
 * there are errors, it asks first and then passes the player's click on to
 * the client. Rules are taken from the planets.nu client
 * (nu.js 1.24): vgap.getFuelUsage, vgap.colonistTaxChange,
 * vgap.nativeTaxChange, vgap.cloneCheck and the ship screen's mission checks.
 */
(function () {
    "use strict";

    const PLUGIN_NAME = "TurnChecker";
    const STORAGE_PREFIX = "planets-turn-checker:";
    const RECORD_INTERVAL_MS = 3000; // throttle for recording friendly codes on map redraws
    const KEPT_TURNS = 3; // turns of friendly code history kept per game

    // Ship missions (nu.js, shipScreen.getMissionArray)
    const MISSION = { EXPLORE: 0, MINESWEEP: 1, LAY_MINES: 2, TOW: 6, INTERCEPT: 7, SPECIAL: 8, CLOAK_INTERCEPT: 20, LAY_HIDDEN_MINES: 28, BUILD_FIGHTERS: 34 };
    const RACE = { CRYSTAL: 7, EMPIRE: 8, ROBOTS: 9, REBELS: 10, COLONIES: 11 };
    const FIGHTER_BUILDING_RACES = [RACE.EMPIRE, RACE.ROBOTS, RACE.REBELS, RACE.COLONIES]; // carriers build fighters on board
    const NATIVE_AMORPHOUS = 5;
    const TRANSFER_TARGET_PLANET = 1; // ship.transfertargettype for a planet
    const NEW_COLONY_HAPPINESS = 100; // colonist happiness assumed for a new colony when the planet shows none
    const DANGEROUS_PLANET_FC = /^(bum|dmp)$/i;
    const CLONE_FC = /^cln$/i;
    const MAKE_TORPEDOES_FC = /^mkt$/i;
    const LOAD_FIGHTERS_FC = /^lfm$/i;
    const HULL_MERLIN = 105; // Merlin Class Alchemy Ship: turns supplies into minerals
    const HULL_NEUTRONIC_REFINERY = 104; // Neutronic Refinery Ship: turns supplies and minerals into fuel
    const ALCHEMY_FC = /^(alm|ald|alt)$/i; // Merlin makes only molybdenum / duranium / tritanium
    const FOREIGN_BASE_FC =["mkt", "lfm", "HYP"]; // exact spelling, case-sensitive

    // The checks. "error" findings are likely mistakes, "hint" findings may be intended.
    const CHECKS = [
        { id: "S1", level: "error", title: "Not enough fuel for the course" },
        { id: "S3", level: "error", title: "Mission does not fit the ship" },
        { id: "S5", level: "hint", title: "Ship with cargo idle at own planet" },
        { id: "S6", level: "hint", title: "Idle ship (no destination, no mission)" },
        { id: "S8", level: "error", title: "mkt / lfm / HYP at a foreign starbase" },
        { id: "S9", level: "hint", title: "Clans on board at an unowned planet, none dropped" },
        { id: "S10", level: "error", title: "Dropped clans do not survive the first host run" },
        { id: "S11", level: "hint", title: "Some dropped clans die (climate or amorphous natives)" },
        { id: "P1", level: "error", title: "Colonist happiness drops below threshold" },
        { id: "P2", level: "error", title: "Native happiness drops below threshold" },
        { id: "P3", level: "hint", title: "Natives untaxed at high happiness" },
        { id: "P5", level: "error", title: "bum / dmp friendly code for 2+ turns" },
        { id: "P6", level: "hint", title: "Captured planet keeps its friendly code" },
        { id: "P7", level: "hint", title: "Amorphous natives leave the planet without clans soon" },
        { id: "B1", level: "error", title: "Clone (cln) without enough minerals" },
    ];

    const DEFAULT_SETTINGS = {
        enabled: Object.fromEntries(CHECKS.map((c) => [c.id, true])),
        colonistHappinessMin: 40, // P1
        nativeHappinessMin: 40, // P2
        nativeUntaxedHappiness: 100, // P3
        amorphousTurns: 5, // P7
        warnOnEndTurn: true,
    };

    let settings = loadSettings();
    let compatible = true;
    let panel = null;
    let lastRecord = 0;

    // ---------- game adapter ----------
    // The only place that touches the planets.nu client (vgap). All of it is
    // the client's internal code, not a public API, so a client update may
    // change it. missingFeatures() names what the script needs and no longer
    // finds; the script then turns itself off instead of giving wrong results.

    const isFn = (f) => typeof f === "function";

    const REQUIRED_FEATURES = [
        ["vgap.registerPlugin", () => isFn(vgap.registerPlugin)],
        ["vgap.myships / myplanets / planets", () =>
            Array.isArray(vgap.myships) && Array.isArray(vgap.myplanets) && Array.isArray(vgap.planets)],
        ["vgap.getShip / getPlanet / getStarbase / planetAt", () =>
            isFn(vgap.getShip) && isFn(vgap.getPlanet) && isFn(vgap.getStarbase) && isFn(vgap.planetAt)],
        ["vgap.getPath / getFuelUsage", () => isFn(vgap.getPath) && isFn(vgap.getFuelUsage)],
        ["vgap.cloakFuel", () => isFn(vgap.cloakFuel)],
        ["vgap.colonistTaxChange / nativeTaxChange", () => isFn(vgap.colonistTaxChange) && isFn(vgap.nativeTaxChange)],
        ["vgap.cloneCheck", () => isFn(vgap.cloneCheck)],
        ["vgap.pl.maxClansForClimate", () => !!vgap.pl && isFn(vgap.pl.maxClansForClimate)],
        ["vgap.pred.nextTurnPlanet / nextTurnPlanetBefore / nextTurnPlanetAfter", () =>
            !!vgap.pred && isFn(vgap.pred.nextTurnPlanet) && isFn(vgap.pred.nextTurnPlanetBefore) && isFn(vgap.pred.nextTurnPlanetAfter)],
        ["vgap.isSamePoint", () => isFn(vgap.isSamePoint)],
        ["vgap.turnReady", () => isFn(vgap.turnReady)],
        ["vgap.map.selectShip / selectPlanet / selectStarbase", () =>
            !!vgap.map && isFn(vgap.map.selectShip) && isFn(vgap.map.selectPlanet) && isFn(vgap.map.selectStarbase)],
    ];

    const game = {
        // The client script has loaded.
        loaded() {
            return typeof vgap !== "undefined" && !!vgap && isFn(vgap.registerPlugin);
        },

        // A game is open and its turn data exists.
        ready() {
            return game.loaded() && !!vgap.map && !!vgap.player && vgap.player.id > 0 && Array.isArray(vgap.myships);
        },

        missingFeatures() {
            return REQUIRED_FEATURES.filter(([, test]) => {
                try {
                    return !test();
                } catch (e) {
                    return true;
                }
            }).map(([name]) => name);
        },

        gameId() {
            return vgap.game && vgap.game.id ? vgap.game.id : null;
        },

        // The current turn, or null while a past turn is shown.
        currentTurn() {
            if (vgap.inHistory) return null;
            const turn = vgap.nowTurn || (vgap.settings && vgap.settings.turn);
            return turn > 0 ? turn : null;
        },

        raceId() {
            return vgap.player.raceid;
        },

        registerPlugin(hooks, name) {
            vgap.registerPlugin(hooks, name);
        },

        // Own ships and planets; sphere wrap-around copies have negative ids.
        ships() {
            return vgap.myships.filter((s) => s.id > 0);
        },
        planets() {
            return vgap.myplanets.filter((p) => p.id > 0);
        },
        // Owner per planet for the planets another player owns, as far as
        // the player knows them: { planetId: ownerId }.
        foreignOwners() {
            const owners = {};
            for (const p of vgap.planets)
                if (p.id > 0 && p.ownerid > 0 && p.ownerid !== vgap.player.id) owners[p.id] = p.ownerid;
            return owners;
        },

        ship(id) {
            return vgap.getShip(id);
        },
        ownPlanetAt(x, y) {
            const p = vgap.planetAt(x, y);
            return p && p.ownerid === vgap.player.id ? p : null;
        },
        // The planet at x, y if nobody owns it (natives allowed).
        unownedPlanetAt(x, y) {
            const p = vgap.planetAt(x, y);
            return p && p.id > 0 && !(p.ownerid > 0) ? p : null;
        },
        planet(id) {
            return vgap.getPlanet(id);
        },

        // Clans the planet's climate supports if the player owns it. The
        // client returns 100000 for an unowned planet, so it is asked with a
        // copy that the player owns (race, advantages, natives included).
        climateCapacity(planet) {
            return vgap.pl.maxClansForClimate({ ...planet, ownerid: vgap.player.id });
        },
        playerId() {
            return vgap.player.id;
        },
        // The planet after the next host run, as the client predicts it for
        // the population change on the planet screen: happiness, growth,
        // climate death, amorphous natives. The client works on a copy; a
        // planet without clans gets ownerid 0.
        predictNextTurn(planet) {
            return vgap.pred.nextTurnPlanet(planet);
        },
        // Clans that die from overpopulation (climate) in the next host run,
        // from the same prediction.
        predictClimateDeath(planet) {
            const before = vgap.pred.nextTurnPlanetBefore(planet, "overPopulation");
            const after = vgap.pred.nextTurnPlanetAfter(planet, "overPopulation");
            return Math.max(0, before.clans - after.clans);
        },
        starbase(planetId) {
            return vgap.getStarbase(planetId);
        },
        // The planet at x, y if it has a starbase that is not the player's.
        foreignBasePlanetAt(x, y) {
            const p = vgap.planetAt(x, y);
            if (!p || p.ownerid === vgap.player.id) return null;
            return p.isbase || vgap.getStarbase(p.id) ? p : null;
        },
        samePoint(x1, y1, x2, y2) {
            return vgap.isSamePoint(x1, y1, x2, y2);
        },

        path(ship) {
            return vgap.getPath(ship);
        },

        // Fuel for the whole route, the way the ship screen computes it
        // (vgapShipScreen.getFuelUsage). Includes cloak / chameleon fuel.
        fuelNeeded(ship) {
            const fuelBefore = ship.neutronium;
            let fuel = 0;
            try {
                for (const hop of vgap.getPath(ship))
                    fuel += vgap.getFuelUsage(hop.x1, hop.y1, hop.x2, hop.y2, ship);
                if (fuel === 0) {
                    fuel += vgap.cloakFuel(ship);
                    if (isFn(vgap.chameleonFuel)) fuel += vgap.chameleonFuel(ship);
                    const chunnel = isFn(vgap.isChunnelling) && vgap.isChunnelling(ship);
                    const lance = isFn(vgap.isTemporalLancing) && vgap.isTemporalLancing(ship);
                    if (chunnel || lance) fuel += 50;
                }
            } finally {
                ship.neutronium = fuelBefore; // the client's calculation changes it temporarily
            }
            return fuel;
        },

        // The ship tows this ship (a mission 6 ship at the same point).
        isTowed(ship) {
            return game.ships().some((s) => s.mission === MISSION.TOW && s.mission1target === ship.id && s.x === ship.x && s.y === ship.y);
        },

        colonistHappinessChange(planet) {
            return vgap.colonistTaxChange(planet);
        },
        nativeHappinessChange(planet) {
            return vgap.nativeTaxChange(planet);
        },

        cloneCheck(ship) {
            return vgap.cloneCheck(ship);
        },

        selectShip(id) {
            vgap.map.selectShip(id);
        },
        selectPlanet(id) {
            vgap.map.selectPlanet(id);
        },
        selectStarbase(planetId) {
            vgap.map.selectStarbase(planetId);
        },

        // Every way to end a turn in the client (dashboard, task list,
        // "Tap again to confirm") calls vgap.turnReady(true). The guard
        // receives the call's arguments and a function that passes the call
        // on to the client. Un-marking (turnReady(false)) is passed on at once.
        guardTurnReady(guard) {
            const original = vgap.turnReady;
            if (original.turnCheckerWrapped) return;
            const wrapped = function (...args) {
                const proceed = () => original.apply(this, args);
                if (args[0] !== true) return proceed();
                return guard(proceed);
            };
            wrapped.turnCheckerWrapped = true;
            vgap.turnReady = wrapped;
        },
    };

    // ---------- storage ----------

    function readJson(key, fallback) {
        try {
            const raw = localStorage.getItem(STORAGE_PREFIX + key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function writeJson(key, value) {
        try {
            localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
        } catch (e) {
            // storage full or blocked: the script still works for this session
        }
    }

    function loadSettings() {
        const stored = readJson("settings", {});
        const merged = { ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled } };
        if (stored && typeof stored === "object") {
            for (const key of ["colonistHappinessMin", "nativeHappinessMin", "nativeUntaxedHappiness", "amorphousTurns"])
                if (Number.isFinite(stored[key])) merged[key] = stored[key];
            if (typeof stored.warnOnEndTurn === "boolean") merged.warnOnEndTurn = stored.warnOnEndTurn;
            if (stored.enabled && typeof stored.enabled === "object")
                for (const c of CHECKS)
                    if (typeof stored.enabled[c.id] === "boolean") merged.enabled[c.id] = stored.enabled[c.id];
        }
        return merged;
    }

    // ---------- friendly code history (P5, P6) ----------
    // The client only knows the current friendly code and owner. To tell how
    // long a planet has had bum / dmp, and which planets were captured, the
    // script records per game and turn:
    //   first:   the bum / dmp codes when the turn was first seen (= the codes sent last turn)
    //   last:    the bum / dmp codes when last seen during that turn
    //   foreign: the owner of each planet another player owns
    // Only own planets with bum / dmp are stored in first / last.
    //
    // A planet that is own now and was another player's in the previous
    // turn was captured. When the script first sees that turn, it stores the
    // planet's friendly code as the captured code (key "captured:<game>").
    // The entry is removed once the code differs or the planet is lost.

    function historyKey() {
        return "fc:" + (game.gameId() || "unknown");
    }

    function capturedKey() {
        return "captured:" + (game.gameId() || "unknown");
    }

    // Updates the captured codes. newTurn: the current turn is seen for the first time.
    function recordCaptures(history, turn, newTurn) {
        const captured = readJson(capturedKey(), {});
        const own = {};
        for (const p of game.planets()) own[p.id] = p;
        const before = history[turn - 1];
        if (newTurn && before && before.foreign) {
            for (const p of Object.values(own))
                if (before.foreign[p.id] && !captured[p.id])
                    captured[p.id] = { code: p.friendlycode || "", turn, from: before.foreign[p.id] };
        }
        for (const id of Object.keys(captured)) {
            const p = own[id];
            if (!p || (p.friendlycode || "") !== captured[id].code) delete captured[id];
        }
        writeJson(capturedKey(), captured);
    }

    // The captured code entry for the planet, or null.
    function capturedCode(planetId) {
        const captured = readJson(capturedKey(), {});
        return captured[planetId] || null;
    }

    function dangerousCodes() {
        const codes = {};
        for (const p of game.planets())
            if (DANGEROUS_PLANET_FC.test(p.friendlycode || "")) codes[p.id] = p.friendlycode.toLowerCase();
        return codes;
    }

    function recordCodes() {
        if (!compatible || !game.ready()) return;
        const turn = game.currentTurn();
        if (!turn) return;
        const history = readJson(historyKey(), {});
        const codes = dangerousCodes();
        const newTurn = !history[turn];
        const entry = history[turn] || { first: codes };
        entry.last = codes;
        entry.foreign = game.foreignOwners();
        history[turn] = entry;
        for (const t of Object.keys(history))
            if (Number(t) <= turn - KEPT_TURNS) delete history[t];
        writeJson(historyKey(), history);
        recordCaptures(history, turn, newTurn);
        lastRecord = Date.now();
    }

    function recordCodesThrottled() {
        if (Date.now() - lastRecord >= RECORD_INTERVAL_MS) recordCodes();
    }

    // The planet's code in the previous turn, or null if unknown.
    function previousCode(planetId) {
        const turn = game.currentTurn();
        if (!turn) return null;
        const history = readJson(historyKey(), {});
        const before = history[turn - 1];
        if (before && before.last) return before.last[planetId] || null;
        const now = history[turn];
        if (now && now.first) return now.first[planetId] || null;
        return null;
    }

    // ---------- checks ----------

    const shipName = (s) => "Ship " + s.id + " " + (s.name || "");
    const planetName = (p) => "Planet " + p.id + " " + (p.name || "");

    function finding(checkId, target, text) {
        const check = CHECKS.find((c) => c.id === checkId);
        return { check: checkId, level: check.level, title: check.title, target, text };
    }

    function isMoving(ship) {
        return ship.warp > 0 && game.path(ship).length > 0;
    }

    function cargoOf(ship) {
        const parts = [];
        if (ship.clans > 0) parts.push(ship.clans + " clans");
        if (ship.duranium > 0) parts.push(ship.duranium + " Dur");
        if (ship.tritanium > 0) parts.push(ship.tritanium + " Tri");
        if (ship.molybdenum > 0) parts.push(ship.molybdenum + " Mol");
        if (ship.supplies > 0) parts.push(ship.supplies + " supplies");
        if (ship.megacredits > 0) parts.push(ship.megacredits + " MC");
        return parts;
    }

    // mkt (any case) on a ship with torpedo launchers.
    function buildsTorpedoes(ship) {
        return MAKE_TORPEDOES_FC.test(ship.friendlycode || "") && ship.torps > 0;
    }

    // A carrier of a fighter-building race with lfm (any case) or the mission
    // Build Fighters (34, or the Robots' race special 8).
    function buildsFighters(ship) {
        const race = game.raceId();
        if (!FIGHTER_BUILDING_RACES.includes(race) || !(ship.bays > 0)) return false;
        return LOAD_FIGHTERS_FC.test(ship.friendlycode || "") || ship.mission === MISSION.BUILD_FIGHTERS ||
            (ship.mission === MISSION.SPECIAL && race === RACE.ROBOTS);
    }

    const hasAmorphous = (planet) => planet.nativetype === NATIVE_AMORPHOUS && planet.nativeclans > 0;

    const turnsText = (n) => n + (n === 1 ? " turn" : " turns");

    // The turn in which the planet has no clans left, following the client's
    // prediction turn by turn with taxes as they are now; null if it keeps
    // clans for the given number of turns.
    function turnsUntilLost(planet, turns) {
        let next = planet;
        for (let turn = 1; turn <= turns; turn++) {
            next = game.predictNextTurn(next);
            if (!(next.clans > 0) || next.ownerid !== planet.ownerid) return turn;
        }
        return null;
    }

    // The clans own ships drop on unowned planets this turn, per planet:
    // { planetId: { planet, ships, clans, supplies } }. The host drops them
    // before the ships move, and the planet is the player's at once.
    function clanDrops() {
        const drops = {};
        for (const ship of game.ships()) {
            if (ship.transfertargettype !== TRANSFER_TARGET_PLANET || !(ship.transferclans > 0)) continue;
            const planet = game.planet(ship.transfertargetid);
            if (!planet || planet.ownerid > 0) continue;
            const drop = drops[planet.id] || (drops[planet.id] = { planet, ships: [], clans: 0, supplies: 0 });
            drop.ships.push(ship);
            drop.clans += ship.transferclans;
            drop.supplies += ship.transfersupplies > 0 ? ship.transfersupplies : 0;
        }
        return drops;
    }

    // The planet as it is right after the drop: the player's new colony,
    // the way the host sets it up (tax 0). A planet that shows no colonist
    // happiness is assumed at 100.
    function colonyAfterDrop(drop) {
        const p = drop.planet;
        return {
            ...p,
            ownerid: game.playerId(),
            clans: drop.clans,
            supplies: (p.supplies > 0 ? p.supplies : 0) + drop.supplies,
            colonisttaxrate: 0,
            nativetaxrate: 0,
            colonisthappypoints: p.colonisthappypoints > 0 ? p.colonisthappypoints : NEW_COLONY_HAPPINESS,
            developmentlevel: 0,
        };
    }

    // S10 / S11: the new colony after the drop, as the client predicts it
    // (the same population change the planet screen shows).
    // S10: no clans are left after the first host run, the planet is lost again.
    // S11: clans die from the climate in the first host run, or, with
    // amorphous natives, the colony has no clans left within the set number
    // of turns. Growth that makes up for the eaten clans is no finding.
    function dropFinding(drop) {
        const { planet, clans } = drop;
        const colony = colonyAfterDrop(drop);
        const next = game.predictNextTurn(colony);
        const died = game.predictClimateDeath(colony);
        const parts = [];
        if (died > 0) parts.push("planet supports " + game.climateCapacity(planet) + ": " + died + " die this turn");
        const lostIn = next.clans > 0 && next.ownerid === colony.ownerid ? null : 1;
        const amorphousLoss = !lostIn && hasAmorphous(planet) ? turnsUntilLost(colony, settings.amorphousTurns) : null;
        if (amorphousLoss)
            parts.push("population change " + (next.clans - colony.clans) + " per turn with amorphous natives: no clans left in " + turnsText(amorphousLoss));
        if (!lostIn && parts.length === 0) return null;
        const ship = drop.ships[0];
        const who = drop.ships.length === 1 ? shipName(ship) : "Ships " + drop.ships.map((s) => s.id).join(", ");
        const text = who + " drop" + (drop.ships.length === 1 ? "s " : " ") + clans + " clans on " + planetName(planet);
        const target = { type: "ship", id: ship.id };
        if (lostIn) {
            const why = parts.length > 0 ? " (" + parts.join(", ") + ")" : (hasAmorphous(planet) ? " (amorphous natives)" : "");
            return finding("S10", target, text + ": no clans survive the first host run" + why + "; the planet is lost again.");
        }
        return finding("S11", target, text + ": " + parts.join("; ") + ".");
    }

    const shipChecks = {
        // S1: the fuel on board is less than the route needs. Arriving with 0 fuel is fine.
        S1(ship) {
            const needed = game.fuelNeeded(ship);
            if (needed > ship.neutronium)
                return "needs " + needed + " fuel for its route, has " + ship.neutronium + ".";
            return null;
        },

        // S3: missions that cannot work with the ship's equipment or target.
        S3(ship) {
            const race = game.raceId();
            const m = ship.mission;
            if ((m === MISSION.LAY_MINES || m === MISSION.LAY_HIDDEN_MINES || (m === MISSION.SPECIAL && race === RACE.CRYSTAL)) &&
                !(ship.torps > 0 && ship.ammo > 0))
                return "lays mines but has no torpedoes.";
            if (m === MISSION.MINESWEEP) {
                const fighterSweep = race === RACE.COLONIES && ship.bays > 0 && ship.ammo > 0;
                if (!(ship.beams > 0) && !fighterSweep) return "sweeps mines but has no beams" + (race === RACE.COLONIES ? " or fighters." : ".");
            }
            if (m === MISSION.TOW) {
                const target = ship.mission1target ? game.ship(ship.mission1target) : null;
                if (!target) return "tows, but no target is set.";
                if (!game.samePoint(ship.x, ship.y, target.x, target.y)) return "tows ship " + target.id + ", which is not at its position.";
            }
            if (m === MISSION.INTERCEPT || m === MISSION.CLOAK_INTERCEPT) {
                const target = ship.mission1target ? game.ship(ship.mission1target) : null;
                if (!target) return "intercepts, but the target is not set or not visible.";
            }
            return null;
        },

        // S5: cargo on board, standing at an own planet, not moving.
        // Cargo the ship works with on board is not counted: supplies on a
        // Merlin (alchemy), minerals and MC on a torpedo ship with mkt, and
        // Tri, Mol and supplies (fighter material) on a fighter-building carrier.
        // A Neutronic Refinery whose supplies equal its minerals
        // (Dur + Tri + Mol) is loaded for refining and not listed at all.
        S5(ship) {
            if (isMoving(ship) || game.isTowed(ship)) return null;
            const planet = game.ownPlanetAt(ship.x, ship.y);
            if (!planet) return null;
            if (ship.hullid === HULL_NEUTRONIC_REFINERY && ship.supplies > 0 &&
                ship.supplies === (ship.duranium || 0) + (ship.tritanium || 0) + (ship.molybdenum || 0))
                return null;
            const counted = { ...ship };
            if (ship.hullid === HULL_MERLIN) counted.supplies = 0;
            if (buildsTorpedoes(ship))
                counted.duranium = counted.tritanium = counted.molybdenum = counted.megacredits = 0;
            if (buildsFighters(ship))
                counted.tritanium = counted.molybdenum = counted.supplies = 0;
            const cargo = cargoOf(counted);
            if (cargo.length === 0) return null;
            return "stays at " + planetName(planet) + " with " + cargo.join(", ") + ". Unloading forgotten?";
        },

        // S6: no destination and mission Explore (the default). Not repeated
        // for ships S5 reports, and not for a Merlin set to make one mineral
        // (alm / ald / alt, any case).
        S6(ship) {
            if (game.path(ship).length > 0 || ship.mission !== MISSION.EXPLORE || game.isTowed(ship)) return null;
            if (ship.hullid === HULL_MERLIN && ALCHEMY_FC.test(ship.friendlycode || "")) return null;
            if (settings.enabled.S5 && shipChecks.S5(ship)) return null;
            return "has no destination and no mission.";
        },

        // S8: mkt / lfm / HYP (exact spelling) while at a foreign starbase.
        S8(ship) {
            if (!FOREIGN_BASE_FC.includes(ship.friendlycode)) return null;
            const planet = game.foreignBasePlanetAt(ship.x, ship.y);
            if (!planet) return null;
            return "has friendly code " + ship.friendlycode + " at the foreign starbase of " + planetName(planet) + ".";
        },

        // S9: clans on board at an unowned planet, and no own ship drops
        // clans there this turn. Moving ships count too: the host drops
        // cargo before the ships move.
        S9(ship) {
            if (!(ship.clans > 0)) return null;
            const planet = game.unownedPlanetAt(ship.x, ship.y);
            if (!planet || clanDrops()[planet.id]) return null;
            return "has " + ship.clans + " clans on board at " + planetName(planet) + " (unowned) and drops none. Dropping forgotten?";
        },
    };

    const planetChecks = {
        // P1: colonist happiness after this turn's tax change ends below the threshold.
        P1(planet) {
            if (!(planet.clans > 0)) return null;
            const change = game.colonistHappinessChange(planet);
            const after = planet.colonisthappypoints + change;
            if (change < 0 && after < settings.colonistHappinessMin)
                return "colonist happiness " + planet.colonisthappypoints + " → " + after + " (tax " + planet.colonisttaxrate + "%).";
            return null;
        },

        // P2: native happiness after this turn's tax change ends below the threshold.
        P2(planet) {
            if (!(planet.nativeclans > 0)) return null;
            const change = game.nativeHappinessChange(planet);
            const after = planet.nativehappypoints + change;
            if (change < 0 && after < settings.nativeHappinessMin)
                return "native happiness " + planet.nativehappypoints + " → " + after + " (tax " + planet.nativetaxrate + "%).";
            return null;
        },

        // P3: natives at 0% tax although their happiness is at the threshold or above.
        P3(planet) {
            if (!(planet.nativeclans > 0) || planet.nativetype === NATIVE_AMORPHOUS || planet.nativeautotax) return null;
            if (planet.nativetaxrate === 0 && planet.nativehappypoints >= settings.nativeUntaxedHappiness)
                return "natives pay no tax at happiness " + planet.nativehappypoints + ".";
            return null;
        },

        // P5: bum / dmp (any case) now, and the same code in the previous turn.
        P5(planet) {
            const code = planet.friendlycode || "";
            if (!DANGEROUS_PLANET_FC.test(code)) return null;
            const before = previousCode(planet.id);
            if (before && before === code.toLowerCase())
                return "friendly code " + code + " is set for at least 2 turns.";
            return null;
        },

        // P6: a planet captured from another player still has the friendly
        // code it had when the script first saw it after the capture (exact
        // spelling, friendly codes are case-sensitive).
        P6(planet) {
            const entry = capturedCode(planet.id);
            if (!entry || (planet.friendlycode || "") !== entry.code) return null;
            return "friendly code " + entry.code + " is unchanged since the capture in turn " + entry.turn +
                ". The former owner (player " + entry.from + ") knows it.";
        },

        // P7: a planet with amorphous natives has no clans left within the
        // set number of turns, following the client's population prediction
        // turn by turn (growth against the eaten clans). Taxes stay as they
        // are now.
        P7(planet) {
            if (!hasAmorphous(planet) || !(planet.clans > 0)) return null;
            const lostIn = turnsUntilLost(planet, settings.amorphousTurns);
            if (!lostIn) return null;
            const change = game.predictNextTurn(planet).clans - planet.clans;
            return planet.clans + " clans, population change " + change + " per turn (as the client shows): no clans left in " +
                turnsText(lostIn) + ".";
        },
    };

    // B1: ships with cln (any case) at an own starbase whose planet lacks the minerals.
    function cloneFinding(ship) {
        if (!CLONE_FC.test(ship.friendlycode || "")) return null;
        const planet = game.ownPlanetAt(ship.x, ship.y);
        if (!planet || !game.starbase(planet.id)) return null;
        const check = game.cloneCheck(ship);
        const missing = [];
        for (const [key, label] of [["duranium", "Dur"], ["tritanium", "Tri"], ["molybdenum", "Mol"]])
            if (check[key] && !check[key].ok) missing.push(label + " " + planet[key] + "/" + check[key].val);
        if (missing.length === 0) return null;
        return finding("B1", { type: "starbase", id: planet.id },
            shipName(ship) + " has cln at " + planetName(planet) + ", minerals too low: " + missing.join(", ") + ".");
    }

    function runChecks() {
        const findings = [];
        const failed = [];
        const guard = (label, fn) => {
            try {
                fn();
            } catch (e) {
                failed.push(label);
                console.warn("[" + PLUGIN_NAME + "] check failed: " + label, e);
            }
        };

        for (const ship of game.ships()) {
            for (const [id, check] of Object.entries(shipChecks)) {
                if (!settings.enabled[id]) continue;
                guard(id + " " + shipName(ship), () => {
                    const text = check(ship);
                    if (text) findings.push(finding(id, { type: "ship", id: ship.id }, shipName(ship) + " " + text));
                });
            }
            if (settings.enabled.B1)
                guard("B1 " + shipName(ship), () => {
                    const f = cloneFinding(ship);
                    if (f) findings.push(f);
                });
        }
        if (settings.enabled.S10 || settings.enabled.S11)
            for (const drop of Object.values(clanDrops()))
                guard("S10/S11 " + planetName(drop.planet), () => {
                    const f = dropFinding(drop);
                    if (f && settings.enabled[f.check]) findings.push(f);
                });
        for (const planet of game.planets()) {
            for (const [id, check] of Object.entries(planetChecks)) {
                if (!settings.enabled[id]) continue;
                guard(id + " " + planetName(planet), () => {
                    const text = check(planet);
                    if (text) findings.push(finding(id, { type: "planet", id: planet.id }, planetName(planet) + ": " + text));
                });
            }
        }
        return { findings, failed };
    }

    // ---------- panel ----------

    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    function renderFindings() {
        const list = panel.querySelector("#tc-results");
        if (!compatible) {
            list.innerHTML = "";
            return;
        }
        if (!game.ready()) {
            list.innerHTML = "<div class='tc-empty'>Open a game first.</div>";
            return;
        }
        if (!game.currentTurn()) {
            list.innerHTML = "<div class='tc-empty'>A past turn is shown. Checks run on the current turn only.</div>";
            return;
        }
        recordCodes();
        const { findings, failed } = runChecks();
        const errors = findings.filter((f) => f.level === "error");
        const hints = findings.filter((f) => f.level === "hint");

        const group = (title, items, cls) => {
            if (items.length === 0) return "";
            let html = "<div class='tc-group " + cls + "'><div class='tc-group-title'>" + escapeHtml(title) + " (" + items.length + ")</div>";
            for (const f of items)
                html += "<div class='tc-item' data-type='" + escapeHtml(f.target.type) + "' data-id='" + escapeHtml(f.target.id) + "'" +
                    " title='" + escapeHtml(f.check + ": " + f.title) + "'><span class='tc-code'>" + escapeHtml(f.check) + "</span> " +
                    escapeHtml(f.text) + "</div>";
            return html + "</div>";
        };

        let html = "";
        if (findings.length === 0) html += "<div class='tc-ok'>No findings.</div>";
        html += group("Errors", errors, "tc-errors") + group("Hints", hints, "tc-hints");
        if (failed.length > 0)
            html += "<div class='tc-failed'>" + failed.length + " checks failed to run (see browser console).</div>";
        list.innerHTML = html;
    }

    function renderSettings() {
        const box = panel.querySelector("#tc-settings");
        let html = "<label class='tc-check'><input type='checkbox' data-setting-flag='warnOnEndTurn'" + (settings.warnOnEndTurn ? " checked" : "") +
            "> Warn on End Turn when there are errors</label>";
        for (const c of CHECKS)
            html += "<label class='tc-check'><input type='checkbox' data-check='" + c.id + "'" + (settings.enabled[c.id] ? " checked" : "") +
                "> <span class='tc-code'>" + c.id + "</span> " + escapeHtml(c.title) + "</label>";
        html +=
            "<label class='tc-num'>P1 colonist happiness below <input type='number' min='0' max='100' data-setting='colonistHappinessMin' value='" + settings.colonistHappinessMin + "'></label>" +
            "<label class='tc-num'>P2 native happiness below <input type='number' min='0' max='100' data-setting='nativeHappinessMin' value='" + settings.nativeHappinessMin + "'></label>" +
            "<label class='tc-num'>P3 native happiness at least <input type='number' min='0' max='100' data-setting='nativeUntaxedHappiness' value='" + settings.nativeUntaxedHappiness + "'></label>" +
            "<label class='tc-num'>P7 / S11 turns ahead <input type='number' min='1' max='20' data-setting='amorphousTurns' value='" + settings.amorphousTurns + "'></label>" +
            "<button id='tc-defaults'>Reset to defaults</button>";
        box.innerHTML = html;
    }

    // ---------- shared button bar ----------
    // The planets.nu userscripts Minefields, MS calc, Check turn, Turn tasks
    // and Send Info share one button bar at the bottom left of the map. Each
    // script carries this same code and works on its own: the first script
    // that starts creates the bar, the others add their button to it. The
    // buttons are sorted by their order number, whichever script starts first:
    // Minefields 10, MS calc 20, Check turn 30, Turn tasks 40, Send Info 50.
    // Change this block only in all five scripts at once, so it stays the same.

    const BUTTON_BAR_ID = "planets-addon-bar";

    function addToButtonBar(button, order) {
        let bar = document.getElementById(BUTTON_BAR_ID);
        if (!bar) {
            bar = document.createElement("div");
            bar.id = BUTTON_BAR_ID;
            // pointer-events: the gaps between the buttons do not block the map
            bar.style.cssText = "position: fixed; left: 10px; bottom: 10px; z-index: 10001; display: flex; gap: 8px; " +
                "align-items: flex-end; pointer-events: none;";
            document.body.appendChild(bar);
        }
        button.setAttribute("data-order", String(order));
        button.style.pointerEvents = "auto";
        const next = Array.from(bar.children).find((b) => Number(b.getAttribute("data-order")) > order);
        bar.insertBefore(button, next || null);
    }

    // Only one panel of these scripts is open at a time. A script that opens
    // its panel sends this event; the other scripts close their own panels.
    const PANEL_OPEN_EVENT = "planets-addon-panel-open";

    // Call before a panel opens: places it above its button and tells the
    // other scripts to close their panels.
    function prepareOpenPanel(panelElement, button) {
        if (!panelElement) return;
        if (button) {
            const rect = button.getBoundingClientRect();
            if (rect.width > 0) panelElement.style.left = Math.max(0, Math.round(rect.left)) + "px";
        }
        document.dispatchEvent(new CustomEvent(PANEL_OPEN_EVENT, { detail: { id: panelElement.id } }));
    }

    // Calls close() when another script's panel opens while this one is open.
    function closeWhenOtherPanelOpens(panelElement, close) {
        document.addEventListener(PANEL_OPEN_EVENT, (e) => {
            if (e.detail && e.detail.id !== panelElement.id && panelElement.style.display === "block") close();
        });
    }

    // The client has no plugin hook for leaving a game (End Turn or Exit): it
    // removes the game and shows the account page. The first script wraps
    // vgap.continueExiting once and sends this event; each script then hides
    // its own button and panel.
    const GAME_EXIT_EVENT = "planets-addon-game-exit";

    // Calls callback() when the player leaves the game.
    function onGameExit(callback) {
        document.addEventListener(GAME_EXIT_EVENT, callback);
        if (typeof vgap === "undefined" || !vgap || typeof vgap.continueExiting !== "function") return;
        if (vgap.continueExiting.planetsAddonWrapped) return;
        const original = vgap.continueExiting;
        const wrapped = function (...args) {
            try {
                return original.apply(this, args);
            } finally {
                document.dispatchEvent(new CustomEvent(GAME_EXIT_EVENT));
            }
        };
        wrapped.planetsAddonWrapped = true;
        vgap.continueExiting = wrapped;
    }

    function createPanel() {
        const style = document.createElement("style");
        style.textContent = `
#tc-toggle { padding: 6px 10px; background: #1d2533; color: #7fd4ff;
  border: 1px solid #7fd4ff; border-radius: 4px; font: 13px sans-serif; cursor: pointer; display: none; }
#tc-panel { position: fixed; left: 110px; bottom: 46px; z-index: 10001; width: 380px; max-height: 70vh; overflow-y: auto;
  background: rgba(20, 26, 38, 0.96); color: #dde; border: 1px solid #7fd4ff; border-radius: 4px; padding: 10px;
  font: 12px sans-serif; display: none; }
#tc-panel button { background: #2b3850; color: #dde; border: 1px solid #556; border-radius: 3px; padding: 3px 8px; cursor: pointer; font: 12px sans-serif; }
#tc-panel .tc-bar { display: flex; gap: 6px; margin-bottom: 8px; }
#tc-panel .tc-group { margin-bottom: 8px; }
#tc-panel .tc-group-title { font-weight: bold; margin-bottom: 3px; }
#tc-panel .tc-errors .tc-group-title { color: #ff7b7b; }
#tc-panel .tc-hints .tc-group-title { color: #ffcc66; }
#tc-panel .tc-item { padding: 3px 4px; border-radius: 3px; cursor: pointer; }
#tc-panel .tc-item:hover { background: #2b3850; }
#tc-panel .tc-code { color: #889; font-family: monospace; }
#tc-panel .tc-ok { color: #7fdc8f; margin-bottom: 8px; }
#tc-panel .tc-empty, #tc-panel .tc-failed { color: #aab; }
#tc-panel .tc-failed { color: #ff9b9b; }
#tc-settings { display: none; border-top: 1px solid #445; padding-top: 8px; margin-top: 8px; }
#tc-settings label { display: block; margin-bottom: 4px; }
#tc-settings input[type=number] { width: 50px; background: #111824; color: #dde; border: 1px solid #556; }
#tc-confirm-overlay { position: fixed; inset: 0; z-index: 10010; background: rgba(0, 0, 0, 0.55); display: flex;
  align-items: center; justify-content: center; }
#tc-confirm { width: 420px; max-width: calc(100vw - 32px); max-height: 70vh; overflow-y: auto; background: #141a26; color: #dde;
  border: 1px solid #ff7b7b; border-radius: 4px; padding: 14px; font: 13px sans-serif; }
#tc-confirm h3 { margin: 0 0 8px; color: #ff7b7b; font-size: 15px; }
#tc-confirm ul { margin: 0 0 12px; padding-left: 18px; }
#tc-confirm li { margin-bottom: 3px; }
#tc-confirm .tc-bar { display: flex; gap: 6px; justify-content: flex-end; }
#tc-confirm button { background: #2b3850; color: #dde; border: 1px solid #556; border-radius: 3px; padding: 4px 10px; cursor: pointer; font: 13px sans-serif; }
#tc-confirm button.tc-danger { border-color: #ff7b7b; color: #ffb0b0; }
#tc-compat { display: none; color: #ff7b7b; border: 1px solid #ff7b7b; border-radius: 3px; padding: 4px; margin-bottom: 8px; }
`;
        document.head.appendChild(style);

        const toggle = document.createElement("button");
        toggle.id = "tc-toggle";
        toggle.textContent = "Check turn";
        addToButtonBar(toggle, 30);

        panel = document.createElement("div");
        panel.id = "tc-panel";
        panel.innerHTML =
            "<div id='tc-compat'></div>" +
            "<div class='tc-bar'><button id='tc-recheck'>Check again</button><button id='tc-settings-toggle'>Settings</button>" +
            "<button id='tc-close'>Close</button></div>" +
            "<div id='tc-results'></div><div id='tc-settings'></div>";
        document.body.appendChild(panel);
        closeWhenOtherPanelOpens(panel, () => {
            panel.style.display = "none";
        });
        renderSettings();

        toggle.addEventListener("click", () => {
            const open = panel.style.display !== "block";
            if (open) prepareOpenPanel(panel, toggle);
            panel.style.display = open ? "block" : "none";
            if (open) renderFindings();
        });
        panel.querySelector("#tc-recheck").addEventListener("click", renderFindings);
        panel.querySelector("#tc-close").addEventListener("click", () => (panel.style.display = "none"));
        panel.querySelector("#tc-settings-toggle").addEventListener("click", () => {
            const box = panel.querySelector("#tc-settings");
            box.style.display = box.style.display === "block" ? "none" : "block";
        });

        panel.querySelector("#tc-results").addEventListener("click", (e) => {
            const item = e.target.closest && e.target.closest(".tc-item");
            if (!item || !compatible) return;
            const id = parseInt(item.getAttribute("data-id"), 10);
            const type = item.getAttribute("data-type");
            try {
                if (type === "ship") game.selectShip(id);
                else if (type === "planet") game.selectPlanet(id);
                else if (type === "starbase") game.selectStarbase(id);
            } catch (err) {
                console.warn("[" + PLUGIN_NAME + "] could not select " + type + " " + id, err);
            }
        });

        const settingsBox = panel.querySelector("#tc-settings");
        settingsBox.addEventListener("change", (e) => {
            const check = e.target.getAttribute("data-check");
            const key = e.target.getAttribute("data-setting");
            const flag = e.target.getAttribute("data-setting-flag");
            if (check) settings.enabled[check] = e.target.checked;
            if (flag) settings[flag] = e.target.checked;
            if (key) {
                const value = parseInt(e.target.value, 10);
                const min = Number(e.target.min) || 0;
                const max = Number(e.target.max) || 100;
                if (Number.isFinite(value)) settings[key] = Math.max(min, Math.min(max, value));
                e.target.value = settings[key];
            }
            writeJson("settings", settings);
            renderFindings();
        });
        settingsBox.addEventListener("click", (e) => {
            if (e.target.id !== "tc-defaults") return;
            settings = { ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled } };
            writeJson("settings", settings);
            renderSettings();
            renderFindings();
        });

        return toggle;
    }

    // ---------- end turn warning ----------

    const MAX_LISTED_ERRORS = 10;

    // Called instead of the client's turnReady(true). Ends the turn at once
    // when there are no errors; otherwise asks first. The script never ends a
    // turn on its own: proceed() only passes on the player's own click.
    function onEndTurn(proceed) {
        let errors = [];
        try {
            if (settings.warnOnEndTurn && compatible && game.ready() && game.currentTurn()) {
                recordCodes();
                errors = runChecks().findings.filter((f) => f.level === "error");
            }
        } catch (e) {
            console.warn("[" + PLUGIN_NAME + "] end turn check failed", e);
            errors = [];
        }
        if (errors.length === 0) return proceed();
        showEndTurnWarning(errors, proceed);
    }

    function showEndTurnWarning(errors, proceed) {
        const old = document.getElementById("tc-confirm-overlay");
        if (old) old.remove();

        const overlay = document.createElement("div");
        overlay.id = "tc-confirm-overlay";
        let items = "";
        for (const f of errors.slice(0, MAX_LISTED_ERRORS))
            items += "<li><span class='tc-code'>" + escapeHtml(f.check) + "</span> " + escapeHtml(f.text) + "</li>";
        if (errors.length > MAX_LISTED_ERRORS) items += "<li>… and " + (errors.length - MAX_LISTED_ERRORS) + " more</li>";
        overlay.innerHTML =
            "<div id='tc-confirm'><h3>Turn checker: " + errors.length + " error" + (errors.length === 1 ? "" : "s") + "</h3>" +
            "<ul>" + items + "</ul><div class='tc-bar'>" +
            "<button id='tc-confirm-show'>Show findings</button>" +
            "<button id='tc-confirm-cancel'>Cancel</button>" +
            "<button id='tc-confirm-end' class='tc-danger'>End turn anyway</button></div></div>";
        document.body.appendChild(overlay);

        const close = () => overlay.remove();
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) close();
        });
        overlay.querySelector("#tc-confirm-cancel").addEventListener("click", close);
        overlay.querySelector("#tc-confirm-show").addEventListener("click", () => {
            close();
            prepareOpenPanel(panel, document.getElementById("tc-toggle"));
            panel.style.display = "block";
            renderFindings();
        });
        overlay.querySelector("#tc-confirm-end").addEventListener("click", () => {
            close();
            proceed();
        });
    }

    function checkCompatibility() {
        const missing = game.missingFeatures();
        compatible = missing.length === 0;
        const box = panel.querySelector("#tc-compat");
        if (compatible) {
            box.style.display = "none";
            return;
        }
        box.style.display = "block";
        box.innerHTML = "The planets.nu client has changed. The turn checker is off because it no longer finds: " +
            missing.map(escapeHtml).join(", ") + ".";
    }

    // ---------- start ----------

    function init() {
        if (!game.loaded()) {
            setTimeout(init, 500);
            return;
        }
        const toggle = createPanel();

        const onGameShown = () => {
            if (!game.ready()) return;
            toggle.style.display = "block";
            checkCompatibility();
            if (compatible) game.guardTurnReady(onEndTurn);
            recordCodes();
        };

        // On the dashboard and after leaving the game
        const hideAddon = () => {
            toggle.style.display = "none";
            panel.style.display = "none";
        };

        game.registerPlugin({
            processload: onGameShown,
            loadmap: onGameShown,
            showmap: onGameShown,
            draw: recordCodesThrottled,
            loadplanet: recordCodesThrottled,
            showdashboard: hideAddon,
        }, PLUGIN_NAME);
        onGameExit(hideAddon);

        // The script may start after a game is already open.
        onGameShown();
    }

    init();
})();
