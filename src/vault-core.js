// Velo Vault core — shared by Velo browser and standalone Velo Vault app.
// Zero-knowledge local encryption: master password -> scrypt -> AES-256-GCM.
// The vault file and the sync blob only ever contain ciphertext; the master
// password and derived key never leave the device / are never uploaded.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VERIFIER = 'velo-vault-ok-v1';
function deriveKey(password, salt) {
  return crypto.scryptSync(String(password), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}
function encryptWithKey(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function decryptWithKey(key, box) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8');
}
// Encrypt an arbitrary JSON payload under a password (used for Echo sync blob).
function encryptPayload(password, obj) {
  const salt = crypto.randomBytes(16);
  const key = deriveKey(password, salt);
  const box = encryptWithKey(key, JSON.stringify(obj));
  return Buffer.from(JSON.stringify({ v: 1, app: 'velo-vault-sync', salt: salt.toString('base64'), ...box }), 'utf8').toString('base64');
}
function decryptPayload(password, blobB64) {
  const o = JSON.parse(Buffer.from(String(blobB64), 'base64').toString('utf8'));
  if (o.app !== 'velo-vault-sync') throw new Error('Not a Velo sync blob');
  const key = deriveKey(password, Buffer.from(o.salt, 'base64'));
  return JSON.parse(decryptWithKey(key, o));
}
function generatePassword(len = 20) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^&*()-_=+';
  const out = [];
  while (out.length < len) {
    for (const b of crypto.randomBytes(len)) {
      if (b < 256 - (256 % chars.length) && out.length < len) out.push(chars[b % chars.length]);
    }
  }
  return out.join('');
}

class Vault {
  constructor(file) { this.file = file; this.key = null; this.entries = null; this.salt = null; }
  exists() { return fs.existsSync(this.file); }
  get unlocked() { return !!this.key; }
  create(password) {
    if (!password || String(password).length < 8) return { ok: false, error: 'Master password needs at least 8 characters' };
    if (this.exists()) return { ok: false, error: 'Vault already exists — unlock it instead' };
    this.salt = crypto.randomBytes(16);
    this.key = deriveKey(password, this.salt);
    this.entries = [];
    this._save();
    return { ok: true };
  }
  unlock(password) {
    if (!this.exists()) return { ok: false, error: 'No vault yet — create one' };
    let raw;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return { ok: false, error: 'Vault file is damaged' }; }
    const key = deriveKey(password, Buffer.from(raw.salt, 'base64'));
    try {
      if (decryptWithKey(key, raw.verifier) !== VERIFIER) throw new Error('bad');
      this.entries = JSON.parse(decryptWithKey(key, raw.entries));
    } catch { return { ok: false, error: 'Wrong master password' }; }
    this.key = key; this.salt = Buffer.from(raw.salt, 'base64');
    return { ok: true, count: this.entries.length };
  }
  lock() { if (this.key) this.key.fill(0); this.key = null; this.entries = null; return { ok: true }; }
  _save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const raw = {
      v: 1, app: 'velo-vault', salt: this.salt.toString('base64'),
      verifier: encryptWithKey(this.key, VERIFIER),
      entries: encryptWithKey(this.key, JSON.stringify(this.entries)),
      updatedAt: new Date().toISOString(),
    };
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(raw), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  status() { return { exists: this.exists(), unlocked: this.unlocked, count: this.unlocked ? this.entries.length : null }; }
  list() {
    if (!this.unlocked) return { ok: false, error: 'Vault is locked' };
    // Never hand passwords to the renderer list; reveal is per-entry on demand.
    return { ok: true, entries: this.entries.map(({ password, ...e }) => ({ ...e, hasPassword: !!password })) };
  }
  reveal(id) {
    if (!this.unlocked) return { ok: false, error: 'Vault is locked' };
    const e = this.entries.find(x => x.id === id);
    return e ? { ok: true, password: e.password || '' } : { ok: false, error: 'Not found' };
  }
  upsert(entry) {
    if (!this.unlocked) return { ok: false, error: 'Vault is locked' };
    const now = Date.now();
    const clean = {
      id: entry.id || crypto.randomUUID(),
      site: String(entry.site || '').trim(), url: String(entry.url || '').trim(),
      username: String(entry.username || ''), password: String(entry.password || ''),
      notes: String(entry.notes || ''), updatedAt: now,
    };
    if (!clean.site && !clean.url) return { ok: false, error: 'Site name or URL needed' };
    const i = this.entries.findIndex(x => x.id === clean.id);
    if (i >= 0) { clean.createdAt = this.entries[i].createdAt; this.entries[i] = clean; }
    else { clean.createdAt = now; this.entries.push(clean); }
    this._save();
    return { ok: true, id: clean.id };
  }
  remove(id) {
    if (!this.unlocked) return { ok: false, error: 'Vault is locked' };
    this.entries = this.entries.filter(x => x.id !== id);
    this._save();
    return { ok: true };
  }
  matchForUrl(url) {
    if (!this.unlocked) return [];
    let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return []; }
    return this.entries.filter(e => {
      try { return new URL(e.url).hostname.replace(/^www\./, '') === host; }
      catch { return (e.site || '').toLowerCase() === host; }
    });
  }
  exportRaw() { return this.exists() ? fs.readFileSync(this.file, 'utf8') : null; }
  importRaw(rawText) {
    const raw = JSON.parse(rawText);
    if (raw.app !== 'velo-vault') throw new Error('Not a Velo Vault file');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(raw), { mode: 0o600 });
    this.lock();
  }
}
module.exports = { Vault, encryptPayload, decryptPayload, generatePassword };
