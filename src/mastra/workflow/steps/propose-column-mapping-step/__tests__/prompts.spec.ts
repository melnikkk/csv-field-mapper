import { describe, expect, it } from "bun:test";
import { buildColumnMappingPrompt } from "../prompts";

describe("buildColumnMappingPrompt", () => {
  it("includes each CSV header in the prompt", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "first_name", samples: [] }],
      [{ title: "Name", required: true }],
    );

    expect(prompt).toContain('"first_name"');
  });

  it("includes sample values in parentheses when present", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "first_name", samples: ["Alice", "Bob"] }],
      [{ title: "Name", required: true }],
    );

    expect(prompt).toContain('(samples: "Alice", "Bob")');
  });

  it("omits samples section when samples are empty", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "first_name", samples: [] }],
      [{ title: "Name", required: true }],
    );

    expect(prompt).not.toContain("samples:");
  });

  it("includes template column titles", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "col", samples: [] }],
      [
        { title: "Name", required: true },
        { title: "Email", required: false },
      ],
    );

    expect(prompt).toContain("Name");
    expect(prompt).toContain("Email");
  });

  it("marks required columns with (required)", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "col", samples: [] }],
      [{ title: "Name", required: true }],
    );

    expect(prompt).toContain("Name (required)");
  });

  it("does not mark optional columns with (required)", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "col", samples: [] }],
      [{ title: "Email", required: false }],
    );

    expect(prompt).toContain("Email");
    expect(prompt).not.toContain("Email (required)");
  });

  it("includes instruction to set templateColumnTitle null for low-confidence matches", () => {
    const prompt = buildColumnMappingPrompt([], []);

    expect(prompt).toContain("Set templateColumnTitle to null");
  });

  it("includes template column descriptions so the model can disambiguate", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "col", samples: [] }],
      [
        { title: "price", required: true, description: "Retail selling price" },
        { title: "sku", required: false },
      ],
    );

    expect(prompt).toContain("- price (required): Retail selling price");
    expect(prompt).toEndWith("- sku");
  });

  it("tells the model to judge by sample values, not shared words", () => {
    const prompt = buildColumnMappingPrompt(
      [{ header: "Phone Type", samples: ["Mobile"] }],
      [{ title: "phone", required: false }],
    );

    expect(prompt).toContain(
      "map a header only if its values are the data the template column describes",
    );
  });
});
