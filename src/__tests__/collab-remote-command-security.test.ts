// Auditoria 2026-12-17 (D-1): comandos remotos da colaboração são dado não
// confiável. Só entram se o envelope for válido e o documento resultante
// continuar válido; o canal é privado e escopado pela organização.
import { beforeEach, describe, expect, it } from "vitest";
import { useDiagramStore } from "@/lib/diagram/store";
import { cmd } from "@/lib/diagram/commands";
import {
  applyRemoteCommandSafely,
  collabTopic,
  MAX_REMOTE_BATCH_DEPTH,
  MAX_REMOTE_COMMAND_CHARS,
} from "@/lib/diagram/remote-command";
import { createEmptyDoc } from "@/lib/diagram/model";

const addBreaker = () =>
  cmd.addNode({
    sheet: "unifilar",
    position: { x: 0, y: 0 },
    label: "Q1",
    params: { kind: "breaker", in_A: 16, curve: "C", poles: 3 },
  });

describe("colaboração — validação de comandos remotos", () => {
  beforeEach(() => useDiagramStore.getState().resetDoc());

  it("tópico do canal é escopado pela organização (casa com as policies de realtime.messages)", () => {
    expect(collabTopic("t-1", "p-1")).toBe("tenant:t-1:diagram:p-1");
    expect(collabTopic("t-1", "p-1").startsWith("tenant:t-1:")).toBe(true);
  });

  it("aceita comando válido de outro usuário", () => {
    const r = applyRemoteCommandSafely(
      createEmptyDoc(),
      { command: addBreaker(), senderId: "b", seq: 1 },
      "a",
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(r.doc.nodes)).toHaveLength(1);
  });

  it("recusa envelope malformado sem lançar", () => {
    const doc = createEmptyDoc();
    for (const bad of [null, 42, "x", {}, { command: null }, { command: { type: 1 } }]) {
      const r = applyRemoteCommandSafely(doc, bad, "a");
      expect(r.ok).toBe(false);
    }
  });

  it("recusa tipo de comando desconhecido", () => {
    const r = applyRemoteCommandSafely(
      createEmptyDoc(),
      { command: { type: "DropDatabase" }, senderId: "b", seq: 1 },
      "a",
    );
    expect(r).toEqual({ ok: false, reason: "unknown_command" });
  });

  it("ignora o eco do próprio usuário", () => {
    const r = applyRemoteCommandSafely(
      createEmptyDoc(),
      { command: addBreaker(), senderId: "a", seq: 1 },
      "a",
    );
    expect(r).toEqual({ ok: false, reason: "own_command" });
  });

  it("recusa comando que deixaria o documento inválido", () => {
    const evil = {
      type: "AddNode",
      node: { id: "n1", sheet: "unifilar", params: { kind: "nao-existe" } },
    };
    const r = applyRemoteCommandSafely(
      createEmptyDoc(),
      { command: evil, senderId: "b", seq: 1 },
      "a",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(["invalid_result", "apply_failed"]).toContain(r.reason);
  });

  it("recusa payload grande demais e Batch profundo demais", () => {
    const huge = {
      command: addBreaker(),
      senderId: "b",
      seq: 1,
      pad: "x".repeat(MAX_REMOTE_COMMAND_CHARS),
    };
    expect(applyRemoteCommandSafely(createEmptyDoc(), huge, "a")).toEqual({
      ok: false,
      reason: "too_large",
    });

    let nested: unknown = addBreaker();
    for (let i = 0; i <= MAX_REMOTE_BATCH_DEPTH; i++)
      nested = { type: "Batch", commands: [nested] };
    expect(
      applyRemoteCommandSafely(createEmptyDoc(), { command: nested, senderId: "b", seq: 1 }, "a"),
    ).toEqual({ ok: false, reason: "too_deep" });
  });

  it("store não altera o documento quando o comando é recusado", () => {
    const before = useDiagramStore.getState().doc;
    const r = useDiagramStore
      .getState()
      .applyRemoteCommand(
        { command: { type: "AddNode", node: { id: "x" } }, senderId: "b", seq: 1 },
        "a",
      );
    expect(r.ok).toBe(false);
    expect(useDiagramStore.getState().doc).toBe(before);
  });
});
