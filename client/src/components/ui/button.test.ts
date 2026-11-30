import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "./button";

describe("Button loading", () => {
  it("désactive l’action, expose aria-busy et conserve le libellé accessible", () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        Button,
        {
          loading: true,
          loadingLabel: "Enregistrement en cours",
          type: "submit",
        },
        "Enregistrer",
      ),
    );

    expect(markup).toContain('data-loading="true"');
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('aria-label="Enregistrement en cours"');
    expect(markup).toContain("disabled");
    expect(markup).toContain("Enregistrer");
    expect(markup).toContain("animate-spin");
  });

  it("ne modifie pas le bouton lorsqu’il n’est pas en chargement", () => {
    const markup = renderToStaticMarkup(
      React.createElement(Button, { type: "button" }, "Annuler"),
    );

    expect(markup).not.toContain('data-loading="true"');
    expect(markup).not.toContain('aria-busy="true"');
    expect(markup).not.toContain("animate-spin");
    expect(markup).toContain("Annuler");
  });
});
