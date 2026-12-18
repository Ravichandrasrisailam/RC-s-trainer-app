import assert from "node:assert/strict";
import test from "node:test";
import { authModeFromPath, isKnownPath, pathForAuthMode } from "../src/lib/routing.js";
import { authErrorMessage } from "../src/lib/auth.js";

test("maps auth routes to modes and back", () => {
  assert.equal(authModeFromPath("/"), "register");
  assert.equal(authModeFromPath("/signup"), "register");
  assert.equal(authModeFromPath("/login"), "login");
  assert.equal(authModeFromPath("/reset"), "reset");
  assert.equal(pathForAuthMode("login"), "/login");
  assert.equal(pathForAuthMode("register"), "/signup");
  assert.equal(pathForAuthMode("reset"), "/reset");
});

test("unknown paths are not known routes", () => {
  assert.equal(isKnownPath("/login"), true);
  assert.equal(isKnownPath("/no-such-page"), false);
  assert.equal(authModeFromPath("/no-such-page"), null);
});

test("unsupported OAuth provider errors are shown in friendly language", () => {
  const message = authErrorMessage(new Error("Unsupported provider: provider is not enabled"), "sign in with Google");
  assert.match(message, /isn't available right now/);
  assert.doesNotMatch(message, /Unsupported provider/);
});
