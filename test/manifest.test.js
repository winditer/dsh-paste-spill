import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("the package targets the DSH 0.4 release line with its exact rc lower bound", () => {
  assert.equal(manifest.engines.dsh, "^0.4.0-rc.1");
});

test("the client boot graph names the DSH 0.4 input-trigger provider", () => {
  assert.equal(manifest.dsh.client.platform, "web");
  assert.equal(manifest.dsh.client.immediately, true);
  const inject = manifest.dsh.client.inject;
  assert.ok(inject.includes("@deepseek-ai/dsh-client-input-trigger"), "inputTriggers moved to this package in 0.4");
  assert.ok(!inject.includes("@deepseek-ai/dsh-client-ui-input-trigger"), "the 0.3 provider no longer owns the service");
  for (const name of [
    "@deepseek-ai/dsh-client-ui-conversation",
    "@deepseek-ai/dsh-client-ui-renderer",
    "@deepseek-ai/dsh-client-ui-session",
    "@deepseek-ai/dsh-client-locale",
  ]) {
    assert.ok(inject.includes(name), `missing client dependency ${name}`);
  }
});

test("the package exposes both faces and its bundle patch", () => {
  assert.equal(manifest.main, "lib/index.js");
  assert.equal(manifest.exports["."], "./lib/index.js");
  assert.equal(manifest.exports["./client"], "./lib/client.js");
  assert.equal(manifest.exports["./cordis.patch.yml"], "./cordis.patch.yml");
  assert.equal(manifest.dsh.bundle.patch, "./cordis.patch.yml");
});

test("the transcript card does not depend on DSH 0.4's reset width variables", () => {
  const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
  assert.ok(!source.includes("--dsh-chat-content-width"), "the message column resets this variable in 0.4");
  assert.ok(!source.includes("--dsh-composer-card-max-width"), "the message column resets this variable in 0.4");
  assert.match(source, /\.dshps-card\{display:inline-block;box-sizing:border-box;width:100%;/);
});
