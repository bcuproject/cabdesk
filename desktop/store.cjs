// Small encrypted file for the backup key, messages not yet passed to TaxiDesk, and the contacts already saved.
// Encrypted with Windows' own per-user protection (Electron safeStorage), so another user on the PC can't read it.
'use strict';
const fs = require('node:fs');

class Store {
  constructor(file, crypto) {
    this.file = file; this.crypto = crypto;
    this.key = ''; this.incoming = []; this.saved = {};
    this.groupKey = ''; this.group = null;   // the WhatsApp group jobs are posted to (groups.cjs)
    try {
      const raw = fs.readFileSync(file);
      const data = JSON.parse(crypto.isEncryptionAvailable() ? crypto.decryptString(raw) : raw.toString('utf8'));
      this.key = typeof data.key === 'string' ? data.key : '';
      this.incoming = Array.isArray(data.incoming) ? data.incoming : [];
      this.saved = data.saved && typeof data.saved === 'object' ? data.saved : {};   // phone -> name saved as a WhatsApp contact
      this.groupKey = typeof data.groupKey === 'string' ? data.groupKey : '';
      this.group = data.group && typeof data.group.id === 'string' ? data.group : null;
    } catch { /* first run, or unreadable: start empty */ }
  }
  save() {
    const text = JSON.stringify({ key: this.key, incoming: this.incoming, saved: this.saved, groupKey: this.groupKey, group: this.group });
    if (!this.crypto.isEncryptionAvailable()) throw new Error('This PC cannot encrypt the key, so it was not saved.');
    fs.writeFileSync(this.file + '.tmp', this.crypto.encryptString(text));
    fs.renameSync(this.file + '.tmp', this.file);
  }
}

module.exports = { Store };
