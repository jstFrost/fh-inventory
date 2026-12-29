"use strict";
// Game items (clothing, potions, brooms...) live in ArcaneMP's own server-side inventory,
// player.inventory. Both stores go through here.

const GEAR_TYPES = ["Head", "Face", "Neck", "Back", "Hand", "Outfit"];
const gearTypeOf = (itemId) => {
  const head = String(itemId || "").split("_")[0].toLowerCase();
  return GEAR_TYPES.find((t) => t.toLowerCase() === head) || null;
};
// The game's money. Its item id is Knuts; players (and hmp-banking, hmp-shops) know it as Galleons.
const COIN_ID = "Knuts";
const COIN = { label: "Galleons", description: "Wizarding money.", icon: "./icons/coin.svg", category: "Money", kind: "money" };
const isCoinName = (name) => /^(knuts|galleons?|money)$/i.test(String(name || ""));
const isCoin = (row) => /^knuts$/i.test(row.itemId || "");
const pretty = (id) => String(id || "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");

module.exports = function createNative(ctx) {
  const { catalog, setTimeout, clearTimeout, before } = ctx;
  // The game spells an item of its own in two ways (Back_103_Legendary is "BAck_103_Legendary" once worn), and ArcaneMP, which goes by
  // the letter, then takes it for not worn. The variation says it is the same piece.
  function rows(player) {
    let list = [], worn = null;
    try { list = (player.inventory && player.inventory.list()) || []; } catch (_) { return []; }
    try { worn = player.gear && player.gear.equipped(); } catch (_) {}
    for (const on of Object.values(worn || {})) {
      if (!on || !on.itemId || !on.variation || list.some((r) => r.itemId === on.itemId)) continue;
      const id = on.itemId.toLowerCase();
      list = list.map((r) => (r.variation === on.variation && String(r.itemId).toLowerCase() === id ? { ...r, equipped: true } : r));
    }
    return list;
  }
  const definition = (itemId) => { try { return catalog() && catalog().get(itemId); } catch (_) { return null; } };
  const groups = (player) => rows(player).filter((r) => !r.equipped).length;
  function describe(itemId, fromStore) {
    if (isCoin({ itemId })) return { ...COIN };
    const def = definition(itemId) || {};
    const type = gearTypeOf(itemId);
    return {
      label: (fromStore && fromStore.label) || pretty(itemId), description: (fromStore && fromStore.description) || "",
      icon: (fromStore && fromStore.icon) || "", category: (fromStore && fromStore.category) || def.itemType || "",
      kind: def.kind || (fromStore && fromStore.kind) || (type ? "gear" : "item"),
    };
  }
  // late(result): the answer came after we had given up on it. Whoever asked has been told it failed, so it is undone.
  function call(player, method, args, late) {
    return new Promise((resolve, reject) => {
      let over = false;
      if (!player.inventory || typeof player.inventory[method] !== "function") return reject(new Error("The game inventory is not ready."));
      const timer = setTimeout(() => { over = true; reject(new Error("The game inventory did not answer.")); }, 8000);
      const done = (error, result) => {
        clearTimeout(timer);
        if (over) { if (!error && late) late(result || {}); return; }
        if (error) reject(Object.assign(new Error(error.message || error.code || "Refused."), { code: error.code }));
        else resolve(result);
      };
      try { before(player); player.inventory[method](...args, done); } catch (error) { clearTimeout(timer); reject(error); }
    });
  }
  const undo = (player, what, stack, work) => { work().catch((error) => ctx.logger.error(`#${player.id}: a late ${what} of ${stack.itemId} x${stack.amount} could not be undone: ${error.message}`)); };
  const optionsOf = (stack) => (stack.variation ? { variation: stack.variation } : {});
  const take = (player, stack) => call(player, "remove", [stack.itemId, stack.amount, optionsOf(stack)],
    () => undo(player, "removal", stack, () => call(player, "give", [stack.itemId, stack.amount, giveOptions(stack)])));
  // A piece of clothing keeps its identity and its roll when it changes hands.
  function giveOptions(stack) {
    const options = {};
    if (stack.variation) options.variation = stack.variation;
    if (stack.gearType) {
      options.identified = stack.identified === true;
      if (stack.stats) options.stats = stack.stats;
    }
    return options;
  }
  function give(player, stack) {
    return call(player, "give", [stack.itemId, stack.amount, giveOptions(stack)], (result) => {
      const variation = (result.item && result.item.variation) || stack.variation || "";
      undo(player, "gift", stack, () => call(player, "remove", [stack.itemId, stack.amount, variation ? { variation } : {}]));
    });
  }
  return { rows, definition, groups, describe, call, take, give };
};
Object.assign(module.exports, { GEAR_TYPES, gearTypeOf, isCoin, isCoinName, COIN_ID, pretty });
