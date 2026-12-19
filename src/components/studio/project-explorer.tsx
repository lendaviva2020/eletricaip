// ============================================================================
// Explorador do projeto do Studio IEC: dispositivos, POUs (criar, abrir,
// renomear, excluir), tags globais (criar, excluir) e atalhos para as abas.
// ============================================================================

import React, { useMemo, useState } from "react";
import { useStudioStore, type StudioEditorTab } from "@/lib/studio/studio-store";
import { TAG_DATA_TYPES } from "@/lib/studio/pou-editing";
import type { ElementaryDataType, POUType } from "@/lib/studio/canonical/types";
import {
  FolderOpen,
  Cpu,
  Circuitry,
  Code,
  TreeStructure,
  MonitorPlay,
  PencilSimple,
  Plus,
  Compass,
  ShieldCheck,
  Graph,
  CaretRight,
  CaretDown,
  Trash,
  Check,
  X,
} from "@phosphor-icons/react";

const POU_TYPE_LABEL: Record<POUType, string> = {
  PROGRAM: "Programa",
  FUNCTION_BLOCK: "Bloco de função",
  FUNCTION: "Função",
};

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const rowBtn =
  "h-8 w-8 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9 grid place-items-center rounded text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#212638] shrink-0";
const inputCls =
  "w-full bg-[#0d1017] border border-[#262c3d] rounded px-2 h-8 text-xs text-[#e6edf3] placeholder-[#64748b] focus:outline-none focus:border-[#f59e0b]";

export function ProjectExplorer() {
  const project = useStudioStore((s) => s.project);
  const selectedPouId = useStudioStore((s) => s.selectedPouId);
  const selectedDeviceId = useStudioStore((s) => s.selectedDeviceId);
  const activeTab = useStudioStore((s) => s.activeTab);
  const selectPou = useStudioStore((s) => s.selectPou);
  const selectDevice = useStudioStore((s) => s.selectDevice);
  const renamePouChecked = useStudioStore((s) => s.renamePouChecked);
  const createPou = useStudioStore((s) => s.createPou);
  const deletePou = useStudioStore((s) => s.deletePou);
  const createTag = useStudioStore((s) => s.createTag);
  const deleteTag = useStudioStore((s) => s.deleteTag);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);

  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    devices: true,
    pous: true,
    gvl: true,
  });
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [newPouOpen, setNewPouOpen] = useState(false);
  const [pouName, setPouName] = useState("");
  const [pouType, setPouType] = useState<POUType>("PROGRAM");
  const [pouLang, setPouLang] = useState<"ST" | "SFC">("ST");
  const [pouReturn, setPouReturn] = useState("BOOL");
  const [pouError, setPouError] = useState<string | null>(null);

  const [newTagOpen, setNewTagOpen] = useState(false);
  const [tagName, setTagName] = useState("");
  const [tagType, setTagType] = useState<ElementaryDataType>("BOOL");
  const [tagInitial, setTagInitial] = useState("");
  const [tagUnit, setTagUnit] = useState("");
  const [tagDesc, setTagDesc] = useState("");
  const [tagError, setTagError] = useState<string | null>(null);

  const q = normalize(search.trim());
  const pous = useMemo(
    () => project.pous.filter((p) => !q || normalize(p.name).includes(q)),
    [project.pous, q],
  );
  const tags = useMemo(
    () =>
      project.tags.filter(
        (t) => !q || normalize(t.name).includes(q) || normalize(t.description).includes(q),
      ),
    [project.tags, q],
  );

  const toggle = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const commitRename = (id: string) => {
    const r = renamePouChecked(id, editingName);
    if (!r.ok) {
      setRenameError(r.error);
      return;
    }
    setRenameError(null);
    setEditingId(null);
  };

  const submitPou = (e: React.FormEvent) => {
    e.preventDefault();
    const r = createPou({
      name: pouName,
      pouType,
      language: pouType === "PROGRAM" ? pouLang : "ST",
      returnType: pouType === "FUNCTION" ? pouReturn : undefined,
    });
    if (!r.ok) {
      setPouError(r.error);
      return;
    }
    setPouError(null);
    setPouName("");
    setNewPouOpen(false);
    setExpanded((prev) => ({ ...prev, pous: true }));
  };

  const submitTag = (e: React.FormEvent) => {
    e.preventDefault();
    const r = createTag({
      name: tagName,
      dataType: tagType,
      initialValue: tagInitial,
      engineeringUnit: tagUnit,
      description: tagDesc,
    });
    if (!r.ok) {
      setTagError(r.error);
      return;
    }
    setTagError(null);
    setTagName("");
    setTagInitial("");
    setTagUnit("");
    setTagDesc("");
    setNewTagOpen(false);
    setExpanded((prev) => ({ ...prev, gvl: true }));
  };

  const shortcut = (tab: StudioEditorTab, label: string, icon: React.ReactNode) => (
    <button
      type="button"
      onClick={() => setActiveTab(tab)}
      className={`w-full flex items-center gap-1.5 px-1.5 min-h-8 rounded text-left ${
        activeTab === tab ? "bg-[#212638] text-[#f8fafc]" : "hover:bg-[#1a2030] text-[#94a3b8]"
      }`}
    >
      {icon}
      <span className="font-medium text-[#e2e8f0]">{label}</span>
    </button>
  );

  return (
    <div
      className="flex flex-col h-full w-full bg-[#11141c] text-[#c9d1d9] text-xs select-none font-sans"
      data-testid="studio-explorer"
    >
      <div className="flex items-center justify-between px-3 py-2 bg-[#161b26] border-b border-[#262c3d]">
        <div className="flex items-center gap-1.5 font-semibold text-[#e6edf3]">
          <TreeStructure size={16} className="text-[#f59e0b]" />
          <span>Explorador do projeto</span>
        </div>
        <span className="text-[10px] bg-[#212638] text-[#94a3b8] px-1.5 py-0.5 rounded font-mono">
          v{project.activeVersion}
        </span>
      </div>

      <div className="p-2 border-b border-[#212638]">
        <input
          type="search"
          placeholder="Buscar POUs e tags…"
          aria-label="Buscar POUs e tags"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={inputCls}
        />
      </div>

      <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
        <div className="flex items-center gap-1 px-1.5 py-1 text-[#f59e0b] font-semibold">
          <FolderOpen size={15} />
          <span className="truncate">{project.name}</span>
        </div>

        {/* POUs */}
        <div className="pl-1">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => toggle("pous")}
              className="flex-1 flex items-center gap-1.5 px-1.5 min-h-8 hover:bg-[#1a2030] rounded text-left"
              aria-expanded={expanded.pous}
            >
              {expanded.pous ? <CaretDown size={12} /> : <CaretRight size={12} />}
              <Code size={14} className="text-[#a855f7]" />
              <span className="font-medium text-[#e2e8f0]">POUs (programas e blocos)</span>
              <span className="ml-auto text-[10px] bg-[#212638] text-[#94a3b8] px-1 rounded">
                {project.pous.length}
              </span>
            </button>
            <button
              type="button"
              className={rowBtn}
              onClick={() => {
                setNewPouOpen((v) => !v);
                setPouError(null);
              }}
              aria-label="Nova POU"
              title="Nova POU"
              data-testid="studio-new-pou"
            >
              <Plus size={14} />
            </button>
          </div>

          {newPouOpen && (
            <form
              onSubmit={submitPou}
              className="mx-1 my-1 p-2 rounded border border-[#262c3d] bg-[#0d1017] space-y-1.5"
              data-testid="studio-new-pou-form"
            >
              <input
                autoFocus
                value={pouName}
                onChange={(e) => setPouName(e.target.value)}
                placeholder="Nome (ex.: Esteira_Principal)"
                aria-label="Nome da POU"
                className={inputCls}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={pouType}
                  onChange={(e) => setPouType(e.target.value as POUType)}
                  aria-label="Tipo da POU"
                  className={inputCls}
                >
                  {(Object.keys(POU_TYPE_LABEL) as POUType[]).map((t) => (
                    <option key={t} value={t}>
                      {POU_TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
                {pouType === "PROGRAM" ? (
                  <select
                    value={pouLang}
                    onChange={(e) => setPouLang(e.target.value as "ST" | "SFC")}
                    aria-label="Linguagem"
                    className={inputCls}
                  >
                    <option value="ST">Texto estruturado (ST)</option>
                    <option value="SFC">Sequencial (SFC)</option>
                  </select>
                ) : pouType === "FUNCTION" ? (
                  <select
                    value={pouReturn}
                    onChange={(e) => setPouReturn(e.target.value)}
                    aria-label="Tipo de retorno"
                    className={inputCls}
                  >
                    {["BOOL", "INT", "DINT", "REAL"].map((t) => (
                      <option key={t} value={t}>
                        Retorna {t}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[10px] text-[#64748b] self-center">Linguagem ST</span>
                )}
              </div>
              {pouError && (
                <p role="alert" className="text-[11px] text-rose-400">
                  {pouError}
                </p>
              )}
              <div className="flex gap-1.5 justify-end">
                <button
                  type="button"
                  onClick={() => setNewPouOpen(false)}
                  className="h-8 px-3 rounded border border-[#262c3d] text-[#94a3b8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="h-8 px-3 rounded bg-indigo-600 text-white font-semibold"
                >
                  Criar
                </button>
              </div>
            </form>
          )}

          {expanded.pous && (
            <div className="pl-3 space-y-0.5 mt-0.5">
              {project.pous.length === 0 && !newPouOpen && (
                <button
                  type="button"
                  onClick={() => setNewPouOpen(true)}
                  className="w-full text-left px-2 py-2 rounded border border-dashed border-[#262c3d] text-[#94a3b8] hover:text-[#e2e8f0]"
                >
                  Nenhuma POU. Toque em + para criar o primeiro programa.
                </button>
              )}
              {pous.map((pou) => {
                const isSelected = selectedPouId === pou.id;
                const langColor =
                  pou.language === "ST"
                    ? "text-[#38bdf8]"
                    : pou.language === "SFC"
                      ? "text-[#ec4899]"
                      : "text-[#22c55e]";
                return (
                  <div key={pou.id}>
                    <div
                      className={`flex items-center gap-1 pl-2 rounded ${
                        isSelected
                          ? "bg-[#a855f7]/20 text-[#d8b4fe] font-medium"
                          : "hover:bg-[#161b26]"
                      }`}
                    >
                      {editingId === pou.id ? (
                        <form
                          className="flex-1 flex items-center gap-1 py-0.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitRename(pou.id);
                          }}
                        >
                          <input
                            autoFocus
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => e.key === "Escape" && setEditingId(null)}
                            aria-label="Novo nome da POU"
                            className={inputCls}
                          />
                          <button type="submit" className={rowBtn} aria-label="Confirmar nome">
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            className={rowBtn}
                            aria-label="Cancelar renomear"
                            onClick={() => setEditingId(null)}
                          >
                            <X size={14} />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => selectPou(pou.id)}
                            className="flex-1 min-w-0 flex items-center gap-1.5 min-h-8 text-left"
                            title={`${POU_TYPE_LABEL[pou.pouType]} · ${pou.language}`}
                          >
                            <span className={`text-[10px] font-mono font-bold ${langColor}`}>
                              [{pou.language}]
                            </span>
                            <span className="truncate">{pou.name}</span>
                            <span className="text-[9px] text-[#64748b] shrink-0">
                              {pou.pouType === "PROGRAM"
                                ? "PRG"
                                : pou.pouType === "FUNCTION_BLOCK"
                                  ? "FB"
                                  : "FUN"}
                            </span>
                          </button>
                          <button
                            type="button"
                            className={rowBtn}
                            onClick={() => {
                              setEditingId(pou.id);
                              setEditingName(pou.name);
                              setRenameError(null);
                            }}
                            aria-label={`Renomear ${pou.name}`}
                            title="Renomear"
                          >
                            <PencilSimple size={13} />
                          </button>
                          <button
                            type="button"
                            className={rowBtn}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Excluir a POU '${pou.name}'? Esta ação pode ser desfeita só se você não salvar.`,
                                )
                              )
                                deletePou(pou.id);
                            }}
                            aria-label={`Excluir ${pou.name}`}
                            title="Excluir"
                          >
                            <Trash size={13} />
                          </button>
                        </>
                      )}
                    </div>
                    {editingId === pou.id && renameError && (
                      <p role="alert" className="text-[11px] text-rose-400 px-2">
                        {renameError}
                      </p>
                    )}
                  </div>
                );
              })}
              {q && pous.length === 0 && project.pous.length > 0 && (
                <p className="px-2 py-1 text-[#64748b]">Nenhuma POU encontrada.</p>
              )}
            </div>
          )}
        </div>

        {/* Tags globais */}
        <div className="pl-1">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => toggle("gvl")}
              className="flex-1 flex items-center gap-1.5 px-1.5 min-h-8 hover:bg-[#1a2030] rounded text-left"
              aria-expanded={expanded.gvl}
            >
              {expanded.gvl ? <CaretDown size={12} /> : <CaretRight size={12} />}
              <Graph size={14} className="text-[#22c55e]" />
              <span className="font-medium text-[#e2e8f0]">Tags globais</span>
              <span className="ml-auto text-[10px] bg-[#212638] text-[#94a3b8] px-1 rounded">
                {project.tags.length}
              </span>
            </button>
            <button
              type="button"
              className={rowBtn}
              onClick={() => {
                setNewTagOpen((v) => !v);
                setTagError(null);
              }}
              aria-label="Nova tag"
              title="Nova tag"
              data-testid="studio-new-tag"
            >
              <Plus size={14} />
            </button>
          </div>

          {newTagOpen && (
            <form
              onSubmit={submitTag}
              className="mx-1 my-1 p-2 rounded border border-[#262c3d] bg-[#0d1017] space-y-1.5"
              data-testid="studio-new-tag-form"
            >
              <input
                autoFocus
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="Nome (ex.: Botao_Liga)"
                aria-label="Nome da tag"
                className={inputCls}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={tagType}
                  onChange={(e) => setTagType(e.target.value as ElementaryDataType)}
                  aria-label="Tipo da tag"
                  className={inputCls}
                >
                  {TAG_DATA_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <input
                  value={tagInitial}
                  onChange={(e) => setTagInitial(e.target.value)}
                  placeholder={
                    tagType === "BOOL"
                      ? "Inicial: FALSE"
                      : tagType === "TIME"
                        ? "Inicial (ms)"
                        : "Valor inicial"
                  }
                  aria-label="Valor inicial"
                  className={inputCls}
                />
                <input
                  value={tagUnit}
                  onChange={(e) => setTagUnit(e.target.value)}
                  placeholder="Unidade (opcional)"
                  aria-label="Unidade"
                  className={inputCls}
                />
                <input
                  value={tagDesc}
                  onChange={(e) => setTagDesc(e.target.value)}
                  placeholder="Descrição (opcional)"
                  aria-label="Descrição"
                  className={inputCls}
                />
              </div>
              {tagError && (
                <p role="alert" className="text-[11px] text-rose-400">
                  {tagError}
                </p>
              )}
              <div className="flex gap-1.5 justify-end">
                <button
                  type="button"
                  onClick={() => setNewTagOpen(false)}
                  className="h-8 px-3 rounded border border-[#262c3d] text-[#94a3b8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="h-8 px-3 rounded bg-emerald-600 text-white font-semibold"
                >
                  Criar tag
                </button>
              </div>
            </form>
          )}

          {expanded.gvl && (
            <div className="pl-3 space-y-0.5 mt-0.5">
              {project.tags.length === 0 && !newTagOpen && (
                <p className="px-2 py-1 text-[#64748b]">
                  Sem tags. Crie as entradas e saídas que a lógica vai usar.
                </p>
              )}
              {tags.map((tag) => (
                <div
                  key={tag.id}
                  className="flex items-center justify-between gap-1 pl-2 rounded hover:bg-[#161b26] text-[11px]"
                >
                  <div
                    className="flex items-center gap-1.5 min-w-0 min-h-8"
                    title={tag.description}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e] shrink-0" />
                    <span className="truncate text-[#e2e8f0]">{tag.name}</span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <span className="text-[9px] font-mono text-[#64748b]">{tag.dataType}</span>
                    <button
                      type="button"
                      className={rowBtn}
                      onClick={() => {
                        if (window.confirm(`Excluir a tag '${tag.name}'?`)) deleteTag(tag.id);
                      }}
                      aria-label={`Excluir tag ${tag.name}`}
                      title="Excluir"
                    >
                      <Trash size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Dispositivos */}
        <div className="pl-1">
          <button
            type="button"
            onClick={() => toggle("devices")}
            className="w-full flex items-center gap-1.5 px-1.5 min-h-8 hover:bg-[#1a2030] rounded text-left"
            aria-expanded={expanded.devices}
          >
            {expanded.devices ? <CaretDown size={12} /> : <CaretRight size={12} />}
            <Cpu size={14} className="text-[#38bdf8]" />
            <span className="font-medium text-[#e2e8f0]">Controlador e E/S</span>
          </button>
          {expanded.devices && (
            <div className="pl-3 space-y-0.5 mt-0.5">
              {project.controllers.map((ctrl) => (
                <button
                  type="button"
                  key={ctrl.id}
                  onClick={() => selectDevice(ctrl.id)}
                  className={`w-full flex items-center justify-between px-2 min-h-8 rounded text-left ${
                    selectedDeviceId === ctrl.id && activeTab === "DEVICE_TREE"
                      ? "bg-[#f59e0b]/20 text-[#f59e0b] font-medium"
                      : "hover:bg-[#161b26]"
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Circuitry size={13} className="text-[#38bdf8]" />
                    <span className="truncate">{ctrl.name}</span>
                  </span>
                  <span className="text-[9px] text-[#64748b] font-mono">
                    {ctrl.rackModules.length} módulos
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="pl-1 pt-1 border-t border-[#212638] space-y-0.5">
          {shortcut(
            "HMI_VIEW",
            "Tela de operação (IHM)",
            <MonitorPlay size={14} className="text-[#ec4899]" />,
          )}
          {shortcut(
            "SAFETY_ADVISOR",
            "Segurança (E-STOP)",
            <ShieldCheck size={14} className="text-[#ef4444]" />,
          )}
          {shortcut(
            "MOTION_CONTROLLER",
            "Movimento (eixos)",
            <Compass size={14} className="text-[#f97316]" />,
          )}
        </div>
      </div>
    </div>
  );
}
