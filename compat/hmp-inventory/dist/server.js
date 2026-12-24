"use strict";
// Answers Foundations' inventory calls with fh-inventory (see shim.js).
const NAME = "hmp-inventory";
const Hmp = Imports.get("hmp-lib");
const { createShim } = require("./shim.js");

const logger = Hmp && Hmp.logger ? Hmp.logger.create(NAME) : { warn() {}, info() {} };
const shim = createShim({
  name: NAME,
  catalog: () => (typeof InventoryCatalog !== "undefined" ? InventoryCatalog : null),
  inventory: () => { try { const api = Imports.get("fh-inventory"); return api && api.inventory; } catch (_) { return null; } },
  setTimeout, clearTimeout, logger,
});
for (const name of ["items", "inventory", "native", "status"]) {
  try { Exports.register(name, shim[name]); } catch (error) { logger.warn(`Export '${name}' not registered: ${error && error.message}`); }
}
Events.on("resourceStart", (name) => {
  if (name !== "fh-inventory") return;
  shim.attach();
  setTimeout(shim.checkPromised, 2000);   // other resources add their items to fh-inventory right after it
});
logger.info("Compatibility layer ready: Foundations item calls go to fh-inventory.");
