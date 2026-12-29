"use strict";
// The compatibility layer between Foundations and fh-inventory. The same file is used under two names:
// "hrp-inventario" on our server and "hmp-inventory" (compat/hmp-inventory) next to an unmodified Foundations.
// Several Foundations resources (banking, shops, business, interact, characters, quidditch) ask a service named
// "hrp-inventario" to count, give and take items. This resource keeps that name and answers with fh-inventory,
// so nothing else has to change. It owns no data: custom items live in fh-inventory, game items in player.inventory.
//
// Item names:  "native:<name>" is a game item (a readable name such as "native:galleons", or "native:<itemid lower case>"),
//              anything else is an item of fh-inventory. A raw game item id (e.g. "Knuts") also works.

const NAMES = require("./native-names.json");

const lower = (v) => String(v || "").trim().toLowerCase();
const prettify = (v) => String(v || "").replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/\s+/g, " ").trim();

function createShim(ctx) {
  const { catalog, inventory, setTimeout, clearTimeout, logger } = ctx;
  const NAME = ctx.name || "hrp-inventario";
  const curatedById = new Map(NAMES.map((n) => [lower(n.itemId), n]));

  // ---- game items: built from the game's own catalog, with readable names for the ones we know
  let index = null;
  function natives() {
    if (index && index.list.length) return index;
    let rows = [];
    try { const c = catalog(); rows = c ? c.list({ inventoryable: true }) : []; } catch (error) { if (logger) logger.warn(`Game item catalog unavailable: ${error && error.message}`); }
    if (!rows.length) rows = NAMES.map((n) => ({ itemId: n.itemId, itemType: n.itemType, kind: "item", maxStack: 999 }));
    const list = rows.map((row) => {
      const curated = curatedById.get(lower(row.itemId));
      return {
        name: `native:${curated ? curated.name : lower(row.itemId)}`,
        aliases: curated ? curated.aliases.map(lower) : [],
        label: (curated && curated.label) || prettify(row.itemId) || row.itemId,
        nativeId: row.itemId,
        category: prettify(row.itemType) || "Native",
        kind: row.kind || "item",
        unique: row.kind === "gear",
        maxStack: Math.max(1, Number(row.maxStack) || 1),
        referenceValue: Number.isFinite(row.economyValue) && Number(row.economyValue) > 0 ? Math.trunc(Number(row.economyValue)) : undefined,
      };
    });
    const byName = new Map();
    for (const def of list) {
      byName.set(lower(def.name), def);
      byName.set(`native:${lower(def.nativeId)}`, def);
      for (const alias of def.aliases) byName.set(alias, def);
    }
    const byId = new Map(list.map((def) => [lower(def.nativeId), def]));
    index = { list, byName, byId };
    return index;
  }
  const customApi = () => { const api = inventory(); if (!api) throw new Error("fh-inventory is not running."); return api; };

  // Banks and shops start before fh-inventory. Until it runs, a name that may be one of its items is taken on trust, or
  // hmp-shops would refuse every configured shop that sells one; checkPromised() names those that never turn up.
  const promised = new Set();
  const running = () => { try { return inventory() || null; } catch (_) { return null; } };
  function checkPromised() {
    const api = running();
    if (!api) return;
    for (const word of promised) if (!api.getItem(word) && logger) logger.warn(`A shop or script uses the item '${word}', which nobody has registered with fh-inventory: it cannot be bought or given.`);
    promised.clear();
  }

  // The definition a name stands for: { native: def } for a game item, { custom: def } for an fh-inventory item, or null.
  function resolve(name) {
    if (name && typeof name === "object" && name.nativeId) return { native: name };
    const word = String(name || "").trim();
    if (!word) return null;
    if (/^native:/i.test(word)) {
      const { byName, byId } = natives();
      const def = byName.get(lower(word)) || byId.get(lower(word.slice(7)));
      return def ? { native: def } : null;
    }
    const api = running();
    let custom = null;
    try { custom = api && api.getItem(word); } catch (_) { custom = null; }
    if (custom) return { custom };
    const def = natives().byId.get(lower(word));
    if (def) return { native: def };
    if (api || !/^[a-z0-9_]{2,48}$/i.test(word)) return null;
    promised.add(lower(word));
    return { custom: { name: lower(word), label: prettify(word) } };
  }
  const need = (name) => {
    const found = resolve(name);
    if (!found) throw new Error(`Unknown item '${name}'.`);
    return found;
  };

  // ---- player.inventory. The answer of the server is final: the player's game copies it a moment later. Its delay is not
  // a failure, and must not be reported as one: a bank would give back money that has already been handed over.
  // An answer later than that is undone, for whoever asked has been told it failed.
  function callNative(player, method, args, result, late) {
    return new Promise((resolve_, reject) => {
      let over = false;
      if (!player || !player.inventory || typeof player.inventory[method] !== "function") return reject(new Error("The game inventory is not ready."));
      const timer = setTimeout(() => { over = true; reject(new Error("The game inventory did not answer.")); }, 8000);
      try {
        player.inventory[method](...args, (error, answer) => {
          clearTimeout(timer);
          if (over) { if (!error && late) late(answer || {}).catch((e) => logger && logger.error && logger.error(`#${player.id}: a late ${method} could not be undone: ${e.message}`)); return; }
          if (error) reject(Object.assign(new Error(error.message || error.code || "Refused."), { code: error.code }));
          else resolve_(result);
        });
      } catch (error) { clearTimeout(timer); reject(error); }
    });
  }
  // Without what is only lent to them: a shop would buy it.
  const rowsOf = (player) => { const api = running(); if (api && api.ownRows) return api.ownRows(player) || []; try { return (player.inventory && player.inventory.list()) || []; } catch (_) { return []; } };
  const amountOf = (value) => {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error("Invalid amount.");
    return n;
  };
  const giveOptions = (def, options) => {
    const out = {};
    if (options && options.variation) out.variation = String(options.variation).slice(0, 96);
    if (options && options.identified === true) out.identified = true;
    if (def.unique) out.unique = true;
    return out;
  };
  const countNative = (player, def, options) => {
    const variation = options && options.variation ? String(options.variation) : null;
    return rowsOf(player)
      .filter((r) => lower(r.itemId) === lower(def.nativeId) && (variation === null || (r.variation || "") === variation))
      .reduce((t, r) => t + (Number(r.count) || 0), 0);
  };

  const giveNative = (player, def, n, options) => callNative(player, "give", [def.nativeId, n, giveOptions(def, options)], n, (answer) => {
    const variation = (answer.item && answer.item.variation) || (options && options.variation);
    return callNative(player, "remove", [def.nativeId, n, variation ? { variation } : {}], n);
  });
  // Every piece of clothing is a row of its own: without a variation, those that are theirs are named, the ones they are not wearing first.
  async function removeNative(player, def, n, options) {
    const wanted = options && options.variation ? String(options.variation).slice(0, 96) : null;
    if (countNative(player, def, options) < n) throw new Error("Not enough items.");
    const rows = rowsOf(player).filter((r) => lower(r.itemId) === lower(def.nativeId) && (wanted === null || (r.variation || "") === wanted)).sort((a, b) => Number(a.equipped === true) - Number(b.equipped === true));
    if (rows.every((r) => !r.variation)) return callNative(player, "remove", [def.nativeId, n, {}], n, () => callNative(player, "give", [def.nativeId, n, {}], n));
    const ops = [];
    for (let left = n, i = 0; left > 0; i++) { const count = Math.min(left, Number(rows[i].count) || 0); left -= count; if (count) ops.push({ op: "remove", itemId: rows[i].itemId, count, ...(rows[i].variation ? { variation: rows[i].variation } : {}) }); }
    const back = () => callNative(player, "patch", [ops.map((o) => ({ ...o, op: "give", ...(o.variation ? { identified: true } : {}) })), {}], n);
    if (ops.length === 1) return callNative(player, "remove", [ops[0].itemId, n, ops[0].variation ? { variation: ops[0].variation } : {}], n, back);
    return callNative(player, "patch", [ops, {}], n, back);
  }

  const registered = new Map();   // name -> definition given to items.register

  // ---- what the Foundations resources call
  const items = Object.freeze({
    get(name) {
      const found = resolve(name);
      if (!found) return null;
      if (found.native) return { ...found.native, resource: NAME };
      const c = found.custom;
      return { ...c, name: c.name, label: c.label || c.name, resource: "fh-inventory" };
    },
    list() {
      const api = running();
      let own = [];
      try { own = api && api.listItems ? api.listItems() : []; } catch (_) { own = []; }
      return [...natives().list.map((def) => ({ ...def, resource: NAME })), ...own.map((def) => ({ ...def, resource: "fh-inventory" }))];
    },
    // Items of other resources go to fh-inventory; those that come before it starts wait for it.
    register(def) {
      if (!def || !/^[a-z0-9_]{2,48}$/i.test(String(def.name || ""))) throw new Error(`Invalid item name '${def && def.name}'.`);
      registered.set(lower(def.name), def);
      const api = running();
      if (api) api.registerItem(def);
      return () => registered.delete(lower(def.name));
    },
  });
  // fh-inventory has (re)started and knows none of them.
  function attach() {
    const api = running();
    if (!api) return;
    for (const def of registered.values()) { try { api.registerItem(def); } catch (error) { if (logger) logger.warn(`Item '${def.name}' not registered: ${error && error.message}`); } }
  }

  const inventoryApi = Object.freeze({
    async add(player, name, amount = 1, options = {}) {
      const n = amountOf(amount), found = need(name);
      if (found.native) return giveNative(player, found.native, n, options);
      await customApi().addItem(player, found.custom.name, n, options && options.metadata);
      return n;
    },
    async remove(player, name, amount = 1, options = {}) {
      const n = amountOf(amount), found = need(name);
      if (found.native) return removeNative(player, found.native, n, options);
      await customApi().removeItem(player, found.custom.name, n, options && options.metadata);
      return n;
    },
    async count(player, name, options = {}) {
      const found = need(name);
      if (found.native) return countNative(player, found.native, options);
      return Number(await customApi().getCount(player, found.custom.name)) || 0;
    },
    async has(player, name, amount = 1, options = {}) {
      const found = resolve(name);
      if (!found) return false;
      return (await inventoryApi.count(player, name, options)) >= amountOf(amount);
    },
  });

  const native = Object.freeze({
    list: (player) => rowsOf(player),
    // fh-inventory saves the game inventory by itself; nothing is left to write here.
    save: async () => true,
    give: async (player, item, amount, options = {}) => {
      const def = need(item).native;
      if (!def) throw new Error("A game item is required.");
      const n = amountOf(amount);
      return giveNative(player, def, n, options);
    },
    remove: async (player, item, amount, options = {}) => {
      const def = need(item).native;
      if (!def) throw new Error("A game item is required.");
      const n = amountOf(amount);
      return removeNative(player, def, n, options);
    },
  });

  const status = () => ({ state: "ready", provider: "fh-inventory", itemDefinitions: natives().list.length });
  return { items, inventory: inventoryApi, native, status, attach, checkPromised };
}

module.exports = { createShim };
