// End-to-end encryption, byte for byte the same as the Android app (crypto/Crypto.kt):
// AES-256-GCM for content, and HPKE (RFC 9180 base mode: X25519, HKDF-SHA256, AES-256-GCM) to wrap
// keys for people. Public keys travel as Tink keysets, which is what the app publishes.

const te = new TextEncoder();
const td = new TextDecoder();
const subtle = globalThis.crypto.subtle;

export const utf8 = (s) => te.encode(s);
export const text = (b) => td.decode(b);

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const b64url = (bytes) => b64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
/** HMAC-SHA-256. */
export async function mac(key, data) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), data));
}
export const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
export const sha256 = async (bytes) => new Uint8Array(await subtle.digest("SHA-256", bytes));

// --- AES-256-GCM: 12-byte nonce, then ciphertext and tag ---------------------------------

const aes = (key, use) => subtle.importKey("raw", key, "AES-GCM", false, [use]);

export async function seal(key, plain, aad) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(aad) }, await aes(key, "encrypt"), plain);
  return concat(iv, new Uint8Array(ct));
}

export async function open(key, sealed, aad) {
  const pt = await subtle.decrypt(
    { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: utf8(aad) }, await aes(key, "decrypt"), sealed.subarray(12));
  return new Uint8Array(pt);
}

// --- HPKE --------------------------------------------------------------------------------

const EMPTY = new Uint8Array(0);
const KEM_SUITE = concat(utf8("KEM"), new Uint8Array([0x00, 0x20]));
const HPKE_SUITE = concat(utf8("HPKE"), new Uint8Array([0x00, 0x20, 0x00, 0x01, 0x00, 0x02]));
// RFC 8410 wrapper around a raw 32-byte X25519 private key: Web Crypto only imports those as PKCS#8.
const PKCS8 = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20]);

async function hmac(key, data) {
  // Web Crypto refuses an empty HMAC key; 32 zero bytes is the same key by definition.
  const k = await subtle.importKey("raw", key.length ? key : new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", k, data));
}
const labeledExtract = (suite, salt, label, ikm) => hmac(salt, concat(utf8("HPKE-v1"), suite, utf8(label), ikm));
// Everything here needs at most 32 bytes, so one HKDF block is enough.
const labeledExpand = async (suite, prk, label, info, length) =>
  (await hmac(prk, concat(new Uint8Array([length >> 8, length & 255]), utf8("HPKE-v1"), suite, utf8(label), info, new Uint8Array([1]))))
    .slice(0, length);

const importPublic = (raw) => subtle.importKey("raw", raw, { name: "X25519" }, true, []);
export const importPrivate = (raw, extractable = false) =>
  subtle.importKey("pkcs8", concat(PKCS8, raw), { name: "X25519" }, extractable, ["deriveBits"]);

async function dh(privateKey, publicRaw) {
  const out = new Uint8Array(await subtle.deriveBits({ name: "X25519", public: await importPublic(publicRaw) }, privateKey, 256));
  if (out.every((b) => b === 0)) throw new Error("bad public key");
  return out;
}

/** The AES key and nonce for a single message. */
export async function hpkeKey(shared, enc, recipientRaw, info) {
  const prk = await labeledExtract(KEM_SUITE, EMPTY, "eae_prk", shared);
  const secret = await labeledExpand(KEM_SUITE, prk, "shared_secret", concat(enc, recipientRaw), 32);
  const pskIdHash = await labeledExtract(HPKE_SUITE, EMPTY, "psk_id_hash", EMPTY);
  const infoHash = await labeledExtract(HPKE_SUITE, EMPTY, "info_hash", info);
  const context = concat(new Uint8Array([0]), pskIdHash, infoHash);
  const s = await labeledExtract(HPKE_SUITE, secret, "secret", EMPTY);
  return { key: await labeledExpand(HPKE_SUITE, s, "key", context, 32), nonce: await labeledExpand(HPKE_SUITE, s, "base_nonce", context, 12) };
}

export async function hpkeSeal(recipientRaw, plain, info, ephemeral) {
  const pair = ephemeral ?? await generatePair();
  const { key, nonce } = await hpkeKey(await dh(pair.privateKey, recipientRaw), pair.publicRaw, recipientRaw, info);
  const ct = await subtle.encrypt({ name: "AES-GCM", iv: nonce }, await aes(key, "encrypt"), plain);
  return concat(pair.publicRaw, new Uint8Array(ct));
}

export async function hpkeOpen(privateKey, publicRaw, sealed, info) {
  const enc = sealed.slice(0, 32);
  const { key, nonce } = await hpkeKey(await dh(privateKey, enc), enc, publicRaw, info);
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, await aes(key, "decrypt"), sealed.slice(32)));
}

/** A new X25519 pair. The private half can't be read back out, not even by this page. */
export async function generatePair() {
  const pair = await subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]);
  return { privateKey: pair.privateKey, publicRaw: new Uint8Array(await subtle.exportKey("raw", pair.publicKey)) };
}

/** A pair to keep, with [privateRaw] for the keystore. The key itself can't be read out, like any other. */
export async function generateIdentity() {
  const pair = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const privateRaw = new Uint8Array(await subtle.exportKey("pkcs8", pair.privateKey)).slice(-32);
  return { privateRaw, publicRaw: new Uint8Array(await subtle.exportKey("raw", pair.publicKey)), privateKey: await importPrivate(privateRaw) };
}

// --- Tink keysets (protobuf), just the parts needed for one HPKE key -----------------------

const PUBLIC_TYPE = "type.googleapis.com/google.crypto.tink.HpkePublicKey";
const PRIVATE_TYPE = "type.googleapis.com/google.crypto.tink.HpkePrivateKey";

function varint(n) {
  const out = [];
  while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); }
  out.push(n);
  return new Uint8Array(out);
}
const intField = (field, n) => concat(varint(field << 3), varint(n));
const bytesField = (field, b) => concat(varint((field << 3) | 2), varint(b.length), b);

/** {fieldNumber: [values]}: numbers for varints, byte arrays for everything length-delimited. */
function parseProto(buf) {
  const out = {};
  let at = 0;
  const readVarint = () => {
    let n = 0, scale = 1, b;
    do {
      if (at >= buf.length) throw new Error("bad keyset");
      b = buf[at++];
      n += (b & 127) * scale;
      scale *= 128;
    } while (b & 128);
    return n;
  };
  while (at < buf.length) {
    const tag = readVarint();
    let value;
    if ((tag & 7) === 0) value = readVarint();
    else if ((tag & 7) === 2) {
      const n = readVarint();
      if (at + n > buf.length) throw new Error("bad keyset");
      value = buf.slice(at, at += n);
    } else throw new Error("bad keyset");
    (out[tag >> 3] ??= []).push(value);
  }
  return out;
}

function primaryKey(keysetB64, type) {
  const set = parseProto(unb64(keysetB64));
  const key = set[2].map(parseProto).find((k) => k[3][0] === set[1][0]);
  const data = parseProto(key[1][0]);
  // 1: enabled, 3: RAW (no prefix on ciphertexts).
  if (text(data[1][0]) !== type || key[2][0] !== 1 || key[4][0] !== 3) throw new Error("unsupported key");
  return parseProto(data[2][0]);
}

function publicRawOf(hpkePublicKey) {
  const params = parseProto(hpkePublicKey[2][0]);
  if (params[1][0] !== 1 || params[2][0] !== 1 || params[3][0] !== 2 || hpkePublicKey[3][0].length !== 32) throw new Error("unsupported key");
  return hpkePublicKey[3][0];
}

/** The raw X25519 public key in a published Tink keyset. */
export const parsePublicKeyset = (keysetB64) => publicRawOf(primaryKey(keysetB64, PUBLIC_TYPE));

/** The raw private and public key in a private Tink keyset (sent by the phone when linking). */
export function parsePrivateKeyset(keysetB64) {
  const k = primaryKey(keysetB64, PRIVATE_TYPE);
  return { privateRaw: k[3][0], publicRaw: publicRawOf(parseProto(k[2][0])) };
}

/** A raw public key as the Tink keyset other phones expect to find on the server. */
export function buildPublicKeyset(publicRaw, keyId = crypto.getRandomValues(new Uint32Array(1))[0] || 1) {
  const params = concat(intField(1, 1), intField(2, 1), intField(3, 2));
  const hpke = concat(bytesField(2, params), bytesField(3, publicRaw));
  const data = concat(bytesField(1, utf8(PUBLIC_TYPE)), bytesField(2, hpke), intField(3, 3));
  const key = concat(bytesField(1, data), intField(2, 1), intField(3, keyId), intField(4, 3));
  return b64(concat(intField(1, keyId), bytesField(2, key)));
}

export const keyIdOf = async (keysetB64) => hex(await sha256(unb64(keysetB64))).slice(0, 16);

/** Encrypts [secret] so only the owner of [keysetB64] can read it. */
export const wrap = async (keysetB64, secret, context) => b64(await hpkeSeal(parsePublicKeyset(keysetB64), secret, utf8(context)));

/** 60 digits two people compare to check nobody swapped a key; the same on both sides. */
export async function safetyCode(a, b) {
  const digest = await sha256(utf8([a, b].sort().join("|")));
  return Array.from({ length: 12 }, (_, i) => String(((digest[i * 2] << 8) | digest[i * 2 + 1]) % 100000).padStart(5, "0")).join(" ");
}
