import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createDefaultPlcProject } from "@/lib/plc/types";

const read = (p: string): string => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("guardas da auditoria de canvas (50ª rodada)", () => {
  it("Studio IEC carrega o Monaco pelo carregador local (CSP bloqueia o CDN)", () => {
    const src = read("components/studio/st-editor.tsx");
    expect(src).not.toMatch(/import\s+Editor\b[^;]*from\s+"@monaco-editor\/react"/);
    expect(src).toContain("LazyMonacoEditor");
  });

  it("projeto de CLP novo não traz fabricante, variáveis nem blocos inventados", () => {
    const plc = createDefaultPlcProject();
    expect(plc.vendor).toBe("generic");
    expect(plc.variables).toHaveLength(0);
    expect(plc.programBlocks.map((b) => b.name)).toEqual(["Main"]);
  });

  it("Studio IEC não ocupa a tela inteira dentro do workspace", () => {
    const src = read("components/studio/engineering-studio.tsx");
    expect(src).not.toContain("h-screen w-screen");
  });
});
