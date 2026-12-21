import test from "node:test";
import assert from "node:assert/strict";
import {
  LANDING_SLIDES,
  clampSlide,
  nextSlide,
  previousSlide,
  googleAuthEnabled,
  friendlyOAuthError,
  oauthReturnError
} from "../src/lib/frontDoor.js";
import { authErrorMessage } from "../src/lib/auth.js";

test("landing has exactly four slides with copy and points", () => {
  assert.equal(LANDING_SLIDES.length, 4);
  for (const slide of LANDING_SLIDES) {
    assert.ok(slide.title.length > 0);
    assert.ok(slide.body.length > 0);
    assert.ok(slide.points.length >= 2);
    assert.match(slide.image, /^\/landing\/slide-\d-[a-z]+\.webp$/);
    assert.ok(slide.imageAlt.length > 10);
  }
});

test("slide navigation clamps at both ends", () => {
  assert.equal(clampSlide(-3), 0);
  assert.equal(clampSlide(99), 3);
  assert.equal(clampSlide(Number.NaN), 0);
  assert.equal(nextSlide(0), 1);
  assert.equal(nextSlide(3), 3);
  assert.equal(previousSlide(2), 1);
  assert.equal(previousSlide(0), 0);
});

test("google sign-in is off unless the flag is exactly true", () => {
  assert.equal(googleAuthEnabled(undefined), false);
  assert.equal(googleAuthEnabled(""), false);
  assert.equal(googleAuthEnabled("false"), false);
  assert.equal(googleAuthEnabled("1"), false);
  assert.equal(googleAuthEnabled("yes"), false);
  assert.equal(googleAuthEnabled("true"), true);
  assert.equal(googleAuthEnabled(" TRUE "), true);
});

test("provider-not-enabled becomes friendly copy, never raw JSON", () => {
  const raw = '{"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}';
  const friendly = friendlyOAuthError("Unsupported provider: provider is not enabled");
  assert.match(friendly, /isn't switched on/);
  assert.doesNotMatch(friendly, /Unsupported provider/);
  assert.doesNotMatch(friendlyOAuthError(raw), /\{/);
  assert.match(
    authErrorMessage(new Error("Unsupported provider: provider is not enabled"), "sign in with Google"),
    /isn't switched on/
  );
});

test("oauth return errors are parsed from query and hash", () => {
  assert.equal(oauthReturnError("", ""), "");
  assert.equal(oauthReturnError("?code=abc", "#access_token=xyz"), "");
  assert.match(
    oauthReturnError("?error=access_denied&error_description=User+cancelled", ""),
    /cancelled/
  );
  assert.match(
    oauthReturnError("", "#error=server_error&error_description=Unsupported+provider%3A+provider+is+not+enabled"),
    /isn't switched on/
  );
});
