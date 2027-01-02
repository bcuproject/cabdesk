// WhatsApp groups: the firm can post jobs to its drivers' group (TaxiDesk migration 114). No Electron here, so it can be tested.
'use strict';
const isGroup = (id) => /^[0-9-]{10,40}@g\.us$/.test(String(id));

/** The groups a person can pick from: real ones with a name, each once, in name order. */
function tidyGroups(list) {
  const out = new Map();
  for (const g of Array.isArray(list) ? list : []) {
    const name = String(g?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (isGroup(g?.id) && name) out.set(g.id, { id: g.id, name });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
}

module.exports = { isGroup, tidyGroups };
