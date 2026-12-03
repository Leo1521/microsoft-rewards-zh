import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ALGORITHM = "aes-256-gcm";
const MAGIC_VERSION = 1;

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
}

function safeWriteFile(filePath, content, mode = 0o600) {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  const fd = fs.openSync(tmpPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC, mode);
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    fs.fchmodSync(fd, mode);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, mode);
  } catch {
    // Ignore chmod failures on filesystems that do not support POSIX permissions.
  }
}

export function loadOrCreateKey(keyPath, masterSecret = "") {
  if (masterSecret && masterSecret.trim()) {
    return crypto.createHash("sha256").update(masterSecret.trim(), "utf8").digest();
  }
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, "utf8").trim();
    const buf = Buffer.from(raw, "hex");
    if (buf.length === 32) return buf;
  }
  const key = crypto.randomBytes(32);
  safeWriteFile(keyPath, `${key.toString("hex")}\n`, 0o600);
  return key;
}

export function encryptJson(data, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: MAGIC_VERSION,
    alg: ALGORITHM,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  });
}

export function decryptJson(payload, key) {
  const parsed = JSON.parse(payload);
  if (!parsed || parsed.v !== MAGIC_VERSION || parsed.alg !== ALGORITHM) {
    throw new Error("Unsupported vault payload format.");
  }
  const iv = Buffer.from(parsed.iv, "base64");
  const tag = Buffer.from(parsed.tag, "base64");
  const ciphertext = Buffer.from(parsed.data, "base64");
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString("utf8"));
}

export class EncryptedVault {
  constructor({ dataDir, filename, keyFilename = ".vault.key", masterSecret = "" }) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, filename);
    this.keyPath = path.join(dataDir, keyFilename);
    this.masterSecret = masterSecret;
  }

  _key() {
    return loadOrCreateKey(this.keyPath, this.masterSecret);
  }

  read(defaultValue) {
    if (!fs.existsSync(this.filePath)) return defaultValue;
    const raw = fs.readFileSync(this.filePath, "utf8").trim();
    if (!raw) return defaultValue;
    return decryptJson(raw, this._key());
  }

  write(data) {
    const encrypted = encryptJson(data, this._key());
    safeWriteFile(this.filePath, `${encrypted}\n`, 0o600);
  }
}
