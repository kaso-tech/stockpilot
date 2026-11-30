import { describe, expect, it } from "vitest";
import { teamPhotoKeyFromUrl } from "./teamPhotos";

describe("teamPhotoKeyFromUrl", () => {
  it("reconnaît une photo de profil de l’entreprise", () => {
    expect(teamPhotoKeyFromUrl("/manus-storage/company/7/team/agent-12_0a1b2c3d.webp", 7)).toBe("company/7/team/agent-12_0a1b2c3d.webp");
    expect(teamPhotoKeyFromUrl("/manus-storage/company/7/team/user-3_ffffffff.jpg", 7)).toBe("company/7/team/user-3_ffffffff.jpg");
  });
  it("refuse tout autre fichier (autre entreprise, logo, chemin forgé)", () => {
    expect(teamPhotoKeyFromUrl("/manus-storage/company/8/team/agent-12_0a1b2c3d.webp", 7)).toBeNull();
    expect(teamPhotoKeyFromUrl("/manus-storage/company/7/logo_0a1b2c3d.png", 7)).toBeNull();
    expect(teamPhotoKeyFromUrl("/manus-storage/company/7/team/../logo_0a1b2c3d.png", 7)).toBeNull();
    expect(teamPhotoKeyFromUrl(null, 7)).toBeNull();
  });
});
