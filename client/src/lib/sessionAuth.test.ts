import { describe, expect, it } from "vitest";
import { extractSessionToken } from "./sessionAuth";

describe("sessionAuth", () => {
  it("extrait le cookie de session actuel dans une chaîne de cookies", () => {
    expect(extractSessionToken("theme=dark; app_session_id=jwt.current; other=value")).toBe("jwt.current");
  });

  it("accepte encore l’ancien nom de cookie et un JWT brut", () => {
    expect(extractSessionToken("manus_session=jwt.legacy")).toBe("jwt.legacy");
    expect(extractSessionToken("header.payload.signature")).toBe("header.payload.signature");
  });

  it("refuse les valeurs ambiguës au lieu de les transmettre en Bearer", () => {
    expect(extractSessionToken("javascript:alert(1)")).toBeNull();
    expect(extractSessionToken("app_session_id=")).toBeNull();
    expect(extractSessionToken("one.two.three; another=four")).toBeNull();
  });
});
