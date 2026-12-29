"use strict";
// The game's own loot (chests, pouches, plants, things lying about). The player's game hands it out by itself and
// ArcaneMP only reports it: here it is let into the server's inventory, which the bag shows and saves.
// The report comes from the player's computer, so what may come in is limited by the config.

const DEFAULTS = {
  enabled: true,
  kinds: ["item", "gear", "money"], // also "mount" and "tool"
  blocked: [],                      // game item ids never taken in
  maxAmount: 50,                    // most of one item in one pickup
  maxMoney: 1000,                   // most Galleons in one pickup
  maxPerMinute: 60,                 // pickups per player
};

function createLoot({ config, native, isCoin, util, allowed, ready, lock, logger, playerKey, isLent }) {
  const { lower, clampInt, messageOf } = util;
  const own = config && typeof config === "object" ? config : {};
  const rules = { ...DEFAULTS, ...own };
  const names = (v) => new Set((Array.isArray(v) ? v : []).map(lower));
  const kinds = names(rules.kinds), blocked = names(rules.blocked);
  const maxAmount = clampInt(rules.maxAmount, 1, 999999, DEFAULTS.maxAmount);
  const maxMoney = clampInt(rules.maxMoney, 1, 999999, DEFAULTS.maxMoney);
  const pickups = util.createLimiter({ limit: clampInt(rules.maxPerMinute, 1, 1000, DEFAULTS.maxPerMinute), windowMs: 60000, now: () => Date.now() });
  const warnings = util.createLimiter({ limit: 5, windowMs: 60000, now: () => Date.now() });

  // Clothing: the game reports a looted piece without its variation, and ArcaneMP adopts none without one. The server
  // gives the same piece itself and the reported one is dropped. Until the player's game shows that, it may report the
  // piece again: `given` remembers it, so it is not handed out twice.
  const given = new Map(); // "playerId:itemId" -> the inventory revision it was given with
  function settling(player, itemId) {
    const key = `${player.id}:${lower(itemId)}`;
    if (!given.has(key)) return false;
    const state = player.inventory.native();
    if (state && state.appliedRevision >= given.get(key)) given.delete(key);
    return given.has(key);
  }
  async function takeIn(player, delta, kind) {
    const { itemId, stats } = delta.item;
    try { return await native.call(player, "adoptNative", [delta.adoptionId, { itemIds: [itemId] }]); }
    catch (error) { if (kind !== "gear" || error.code !== "NATIVE_DELTA_NOT_ALLOWED") throw error; }
    given.set(`${player.id}:${lower(itemId)}`, Infinity);
    try {
      for (let i = 0; i < delta.change; i++) await native.call(player, "give", [itemId, 1, { identified: true, ...(stats ? { stats } : {}) }]);
    } finally { given.set(`${player.id}:${lower(itemId)}`, player.inventory.revision); }
  }

  const totals = (rows) => rows.reduce((map, r) => map.set(lower(r.itemId), (map.get(lower(r.itemId)) || 0) + r.count), new Map());
  // The game's own shops look like loot: something new, paid with something else. The server does not see the
  // payment, so taking the purchase in would make it free. True when the player's game holds less than the server.
  function isTrade(player, coin) {
    let state;
    try { state = player.inventory.native(); } catch (_) { return false; }
    if (!state || !Array.isArray(state.items) || state.appliedRevision !== player.inventory.revision) return false; // still settling: nothing to compare
    const game = totals(state.items);
    for (const [id, count] of totals(native.rows(player))) {
      if (isCoin({ itemId: id }) !== coin && (game.get(id) || 0) < count) return true;
    }
    return false;
  }
  function refusal(player, item, amount, kind, coin) {
    if (!kinds.has(kind)) return "kind";
    if (blocked.has(lower(item.itemId))) return "blocked";
    if (!Number.isInteger(amount) || amount < 1 || amount > (coin ? maxMoney : maxAmount)) return "over the limit for one pickup";
    if (isTrade(player, coin)) return "bought or sold in one of the game's own shops";
    if (!pickups.allow(player.id)) return "too many pickups in a minute";
    return null;
  }
  function onDelta(player, delta) {
    const item = delta && delta.item;
    if (rules.enabled === false || !player || !item || !item.itemId || !ready(player) || isLent(player, item.itemId)) return;
    const amount = delta.change, coin = isCoin(item), kind = coin ? "money" : lower(item.kind || "item");
    const why = refusal(player, item, amount, kind, coin);
    if (why) {
      // What the config leaves out on purpose is not worth a line.
      if (why !== "kind" && why !== "blocked" && warnings.allow(player.id)) logger.warn(`Loot of #${player.id} refused: ${item.itemId} x${amount}, ${why}.`);
      return;
    }
    lock([playerKey(player)], async () => {
      if (!ready(player) || settling(player, item.itemId)) return;
      const info = native.describe(item.itemId);
      try { await allowed("loot", { player, item: { itemId: item.itemId, label: info.label, kind, variation: item.variation || "" }, amount }); } catch (_) { return; }
      await takeIn(player, delta, kind);
    }).catch((error) => {
      if (warnings.allow(player.id)) logger.warn(`Loot of #${player.id} not taken in: ${item.itemId} x${amount}, ${error.code || messageOf(error)}.`);
    });
  }
  return { onDelta, forget(id) { pickups.forget(id); warnings.forget(id); for (const key of given.keys()) if (key.startsWith(`${id}:`)) given.delete(key); } };
}
module.exports = createLoot;
module.exports.DEFAULTS = DEFAULTS;
