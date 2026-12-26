// Run with: node --test web/test/*.test.mjs (and web/test/browser/*.test.mjs for the site in Chrome)
import assert from "node:assert/strict";
import test from "node:test";
import * as c from "../js/crypto.js";
import { privateKeyset } from "./people.mjs";

const un = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));

// RFC 9180's own test vector for DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-256-GCM, base mode.
const V = {
  info: "4f6465206f6e2061204772656369616e2055726e",
  skRm: "497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d",
  pkRm: "430f4b9859665145a6b1ba274024487bd66f03a2dd577d7753c68d7d7d00c00c",
  skEm: "179d4b53b6365c45b600c4163b61d95cbc2f4d9e36f1695558dce265ab8bab11",
  enc: "6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256",
  key: "f50b0609186798729ed0564b36ef2ef8044f1f9d05636874d1f46c819c7a669f",
  nonce: "151d9929e2449747889bc923",
};

test("HPKE derives the same key and nonce as RFC 9180", async () => {
  const x = await crypto.subtle.deriveBits(
    { name: "X25519", public: await crypto.subtle.importKey("raw", un(V.enc), "X25519", false, []) }, await c.importPrivate(un(V.skRm)), 256);
  const { key, nonce } = await c.hpkeKey(new Uint8Array(x), un(V.enc), un(V.pkRm), un(V.info));
  assert.equal(c.hex(key), V.key);
  assert.equal(c.hex(nonce), V.nonce);
});

test("sealing with the RFC's ephemeral key opens with the recipient's", async () => {
  const eph = { privateKey: await c.importPrivate(un(V.skEm)), publicRaw: un(V.enc) };
  const sealed = await c.hpkeSeal(un(V.pkRm), c.utf8("hi"), un(V.info), eph);
  assert.equal(c.hex(sealed.slice(0, 32)), V.enc);
  assert.equal(c.text(await c.hpkeOpen(await c.importPrivate(un(V.skRm)), un(V.pkRm), sealed, un(V.info))), "hi");
});

test("a wrapped key only opens for its recipient and context", async () => {
  const me = await c.generatePair();
  const other = await c.generatePair();
  const wrapped = c.unb64(await c.wrap(c.buildPublicKeyset(me.publicRaw), un(V.key), "ctx"));
  assert.deepEqual(await c.hpkeOpen(me.privateKey, me.publicRaw, wrapped, c.utf8("ctx")), un(V.key));
  await assert.rejects(c.hpkeOpen(me.privateKey, me.publicRaw, wrapped, c.utf8("other")));
  await assert.rejects(c.hpkeOpen(other.privateKey, other.publicRaw, wrapped, c.utf8("ctx")));
});

test("public keysets round-trip, and junk is refused", () => {
  assert.deepEqual(c.parsePublicKeyset(c.buildPublicKeyset(un(V.pkRm), 4000000000)), un(V.pkRm));
  assert.throws(() => c.parsePublicKeyset("AAAA"));
});

test("messages are bound to their context", async () => {
  const key = c.randomBytes(32);
  const sealed = await c.seal(key, c.utf8("chai?"), "gng-msg-v1|a");
  assert.equal(c.text(await c.open(key, sealed, "gng-msg-v1|a")), "chai?");
  await assert.rejects(c.open(key, sealed, "gng-msg-v1|b"));
});

test("safety codes match on both sides", async () => {
  assert.equal(await c.safetyCode("a", "b"), await c.safetyCode("b", "a"));
  assert.match(await c.safetyCode("a", "b"), /^(\d{5} ){11}\d{5}$/);
});

test("encodings, including more bytes than fit in one call", () => {
  const big = new Uint8Array(200_000).map((_, i) => i * 7);
  assert.deepEqual(c.unb64(c.b64(big)), big);
  assert.equal(c.b64url(new Uint8Array([251, 255, 254, 1])), "-__-AQ");
  assert.equal(c.hex(new Uint8Array([0, 15, 255])), "000fff");
  assert.equal(c.text(c.utf8("चाय ☕")), "चाय ☕");
});

test("the same message never looks the same twice, and any change is noticed", async () => {
  const key = c.randomBytes(32);
  const [a, b] = await Promise.all([c.seal(key, c.utf8("ok"), "x"), c.seal(key, c.utf8("ok"), "x")]);
  assert.notDeepEqual(a, b);
  for (const at of [0, 12, a.length - 1]) { const bad = a.slice(); bad[at] ^= 1; await assert.rejects(c.open(key, bad, "x")); }
  await assert.rejects(c.open(c.randomBytes(32), a, "x"));
  await assert.rejects(c.open(key, a.slice(0, 10), "x"));
});

test("made and imported private keys can't be read back out", async () => {
  for (const key of [(await c.generatePair()).privateKey, await c.importPrivate(un(V.skRm))]) {
    assert.equal(key.extractable, false);
    await assert.rejects(crypto.subtle.exportKey("pkcs8", key));
  }
});

test("a rigged public key that gives everyone the same secret is refused", async () => {
  await assert.rejects(c.hpkeSeal(new Uint8Array(32), c.utf8("x"), c.utf8("")));
});

test("private keysets from the phone: read, or refused when they aren't one", () => {
  const priv = un(V.skRm), pub = un(V.pkRm);
  const set = privateKeyset(priv, pub);
  assert.deepEqual(c.parsePrivateKeyset(set), { privateRaw: priv, publicRaw: pub });
  assert.throws(() => c.parsePublicKeyset(set));
  assert.throws(() => c.parsePrivateKeyset(privateKeyset(priv, pub, "AesGcmKey")), /unsupported/);
  assert.throws(() => c.parsePrivateKeyset(c.b64(c.unb64(set).slice(0, -5))));
  assert.throws(() => c.parsePublicKeyset(c.buildPublicKeyset(pub.slice(1))), /unsupported/);
});

test("key ids are 16 hex characters that depend on the key", async () => {
  const [a, b] = [c.buildPublicKeyset(un(V.pkRm), 1), c.buildPublicKeyset(un(V.pkRm), 2)];
  assert.match(await c.keyIdOf(a), /^[0-9a-f]{16}$/);
  assert.notEqual(await c.keyIdOf(a), await c.keyIdOf(b));
});
