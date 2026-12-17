// @vitest-environment jsdom
// Auditoria 2026-12-17 (F-3): o Studio IEC (ST/SFC/movimento/segurança) salvava
// SÓ no localStorage, dizia "salvo" e registrava um autor inventado. Agora a
// programação vai no snapshot do projeto (servidor) e o autor é o usuário real.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "u-1", email: "eng@empresa.com.br" } } },
      }),
    },
  },
}));

import { useStudioStore } from "@/lib/studio/studio-store";
import { CanonicalProjectService } from "@/lib/studio/canonical/project-service";

const PROJECT_ID = "6f1c2a52-8a0e-4c55-9d7b-2f2f8f0b1a11";

function serverProject() {
  return JSON.parse(
    JSON.stringify(CanonicalProjectService.createEmptyProject("Planta", undefined, PROJECT_ID)),
  ) as unknown;
}

describe("Studio IEC — persistência no servidor", () => {
  beforeEach(() => {
    localStorage.clear();
    useStudioStore.setState({ projectId: null, persisted: null, loadError: null, saveRevision: 0 });
  });

  it("abre a programação que veio do servidor", async () => {
    const raw = serverProject() as { name: string };
    raw.name = "Planta do servidor";
    useStudioStore.getState().hydrateFromServer(PROJECT_ID, raw);
    await useStudioStore.getState().initProject(PROJECT_ID);
    expect(useStudioStore.getState().project.name).toBe("Planta do servidor");
    expect(useStudioStore.getState().loadError).toBeNull();
  });

  it("sem abrir o Studio, a seção do servidor volta intacta ao salvar (nunca é apagada)", () => {
    const raw = { qualquer: "coisa", versao: 7 };
    useStudioStore.getState().hydrateFromServer(PROJECT_ID, raw);
    expect(useStudioStore.getState().getSnapshotSection(PROJECT_ID)).toBe(raw);
    expect(useStudioStore.getState().getSnapshotSection("outro")).toBeUndefined();
  });

  it("conteúdo salvo ilegível: preserva o original e recusa salvar por cima", async () => {
    const raw = { formato: "desconhecido" };
    useStudioStore.getState().hydrateFromServer(PROJECT_ID, raw);
    await useStudioStore.getState().initProject(PROJECT_ID);
    expect(useStudioStore.getState().loadError).not.toBeNull();
    expect(useStudioStore.getState().getSnapshotSection(PROJECT_ID)).toBe(raw);
    expect(await useStudioStore.getState().saveProject()).toBe(false);
  });

  it("Salvar: autor real, sem gravar no navegador e pedindo o salvamento do projeto", async () => {
    useStudioStore.getState().hydrateFromServer(PROJECT_ID, serverProject());
    await useStudioStore.getState().initProject(PROJECT_ID);
    const before = useStudioStore.getState().project;
    const revision = useStudioStore.getState().saveRevision;

    expect(await useStudioStore.getState().saveProject()).toBe(true);
    const st = useStudioStore.getState();
    const last = st.project.versionsHistory.at(-1);
    expect(last?.author).toBe("eng@empresa.com.br");
    expect(st.saveRevision).toBe(revision + 1);
    expect(st.persistenceState).toBe("saving");
    expect(st.project).not.toBe(before); // sem mutar o estado anterior
    expect(before.versionsHistory.length).toBe(st.project.versionsHistory.length - 1);
    expect(localStorage.getItem(`eletricai:studio:project:${PROJECT_ID}`)).toBeNull();

    // A seção do snapshot é JSON puro (aceita pelo z.json() do servidor).
    const section = st.getSnapshotSection(PROJECT_ID);
    expect(JSON.parse(JSON.stringify(section))).toEqual(section);

    st.markPersisted(true);
    expect(useStudioStore.getState().persistenceState).toBe("saved");
  });

  it("migra uma única vez o que versões antigas deixaram só no navegador", async () => {
    const legacy = serverProject() as { name: string };
    legacy.name = "Só no navegador";
    localStorage.setItem(`eletricai:studio:project:${PROJECT_ID}`, JSON.stringify(legacy));
    useStudioStore.getState().hydrateFromServer(PROJECT_ID, undefined);
    await useStudioStore.getState().initProject(PROJECT_ID);
    const st = useStudioStore.getState();
    expect(st.project.name).toBe("Só no navegador");
    expect(st.isDirty).toBe(true);
    expect(st.saveRevision).toBe(1);
  });
});
