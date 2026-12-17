// Auditoria 2026-12-17 (F-1): snapshot salvo ilegível não pode virar projeto
// vazio silencioso (o autosave seguinte apagava o projeto real).
import { describe, expect, it } from "vitest";
import { readStoredSnapshot } from "@/lib/projects.functions";

describe("readStoredSnapshot", () => {
  it("snapshot ausente = vazio (projeto novo), sem erro", () => {
    expect(readStoredSnapshot(null).status).toBe("empty");
    expect(readStoredSnapshot(undefined).status).toBe("empty");
  });

  it("snapshot válido = ok", () => {
    const r = readStoredSnapshot({ schemaVersion: 3 });
    expect(r.status).toBe("ok");
    expect(r.issues).toEqual([]);
  });

  it("snapshot inválido = invalid, com caminhos do problema e sem valores", () => {
    const r = readStoredSnapshot({ schemaVersion: 3, plc: { cycleTimeMs: "rápido" } });
    expect(r.status).toBe("invalid");
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.issues.join(" ")).toContain("plc.cycleTimeMs");
    expect(r.issues.join(" ")).not.toContain("rápido");
  });

  it("limita a quantidade de problemas devolvidos", () => {
    const r = readStoredSnapshot("isto não é um snapshot");
    expect(r.status).toBe("invalid");
    expect(r.issues.length).toBeLessThanOrEqual(10);
  });
});

describe("bloqueio de salvamento no cliente", () => {
  it("'Salvar versão' recusa gravar enquanto o projeto não foi lido", async () => {
    const { useProjectStore } = await import("@/lib/project-store");
    const { snapshotVersion, UNREADABLE_SNAPSHOT_MESSAGE } =
      await import("@/lib/use-project-persistence");
    useProjectStore.getState().setPersistenceBlocked(UNREADABLE_SNAPSHOT_MESSAGE);
    let called = false;
    const save = (async () => {
      called = true;
      return { diagramId: "d", version: 2, savedAt: "" };
    }) as unknown as Parameters<typeof snapshotVersion>[1];
    await expect(snapshotVersion("p", save)).rejects.toThrow(UNREADABLE_SNAPSHOT_MESSAGE);
    expect(called).toBe(false);
    useProjectStore.getState().setPersistenceBlocked(null);
  });
});
