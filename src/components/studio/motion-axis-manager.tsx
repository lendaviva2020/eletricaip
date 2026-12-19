import React, { useState } from "react";
import { Plus, PencilSimple, Trash, X } from "@phosphor-icons/react";
import { useStudioStore } from "../../lib/studio/studio-store";
import {
  EMPTY_AXIS_FORM,
  axisToForm,
  type AxisFormErrors,
  type AxisFormInput,
} from "../../lib/studio/motion/axis-editing";

const FIELDS: { key: keyof AxisFormInput; label: string; placeholder: string; numeric: boolean }[] =
  [
    { key: "name", label: "Nome IEC", placeholder: "Eixo_X", numeric: false },
    { key: "unit", label: "Unidade", placeholder: "mm, graus…", numeric: false },
    { key: "minPosition", label: "Limite inferior", placeholder: "—", numeric: true },
    { key: "maxPosition", label: "Limite superior", placeholder: "—", numeric: true },
    { key: "maxVelocity", label: "Velocidade máx. (unid./s)", placeholder: "—", numeric: true },
    {
      key: "maxAcceleration",
      label: "Aceleração máx. (unid./s²)",
      placeholder: "—",
      numeric: true,
    },
    {
      key: "maxDeceleration",
      label: "Desaceleração máx. (unid./s²)",
      placeholder: "—",
      numeric: true,
    },
  ];

/** Cadastro de eixos: adicionar, editar e excluir — só com valores digitados. */
export const AxisManager: React.FC = () => {
  const { project, selectedAxisId, selectAxis, addMotionAxis, updateMotionAxis, deleteMotionAxis } =
    useStudioStore();
  const [editing, setEditing] = useState<"new" | string | null>(null);
  const [form, setForm] = useState<AxisFormInput>(EMPTY_AXIS_FORM);
  const [errors, setErrors] = useState<AxisFormErrors>({});

  const openNew = () => {
    setEditing("new");
    setForm(EMPTY_AXIS_FORM);
    setErrors({});
  };
  const openEdit = (id: string) => {
    const axis = project.motionAxes.find((a) => a.id === id);
    if (!axis) return;
    setEditing(id);
    setForm(axisToForm(axis));
    setErrors({});
  };
  const close = () => {
    setEditing(null);
    setErrors({});
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = editing === "new" ? addMotionAxis(form) : updateMotionAxis(editing ?? "", form);
    if (r.ok) close();
    else setErrors(r.errors);
  };

  return (
    <section
      className="bg-[#121215] p-4 rounded-xl border border-zinc-800 space-y-3"
      data-testid="motion-axis-manager"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
          Eixos do projeto ({project.motionAxes.length})
        </h3>
        <button
          type="button"
          onClick={openNew}
          className="flex items-center gap-1.5 min-h-9 px-3 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          data-testid="motion-axis-add"
        >
          <Plus className="w-4 h-4" /> Adicionar eixo
        </button>
      </div>

      {project.motionAxes.length > 0 && (
        <ul className="divide-y divide-zinc-800 rounded border border-zinc-800">
          {project.motionAxes.map((a) => (
            <li
              key={a.id}
              className={`flex flex-wrap items-center gap-2 px-3 py-2 text-xs ${
                a.id === selectedAxisId ? "bg-indigo-950/40" : ""
              }`}
              data-testid="motion-axis-row"
            >
              <button
                type="button"
                onClick={() => selectAxis(a.id)}
                className="flex-1 min-w-0 text-left min-h-9"
                aria-pressed={a.id === selectedAxisId}
              >
                <span className="font-mono font-semibold text-zinc-100">{a.name}</span>
                <span className="ml-2 text-zinc-400">
                  {a.minPosition ?? "—"} … {a.maxPosition ?? "—"} {a.unit} · v máx. {a.maxVelocity}{" "}
                  {a.unit}/s
                </span>
              </button>
              <button
                type="button"
                onClick={() => openEdit(a.id)}
                className="min-h-9 min-w-9 flex items-center justify-center rounded hover:bg-zinc-800 text-zinc-300"
                aria-label={`Editar eixo ${a.name}`}
              >
                <PencilSimple className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Excluir o eixo ${a.name}?`)) deleteMotionAxis(a.id);
                }}
                className="min-h-9 min-w-9 flex items-center justify-center rounded hover:bg-rose-950 text-rose-300"
                aria-label={`Excluir eixo ${a.name}`}
              >
                <Trash className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <form
          onSubmit={submit}
          className="space-y-3 border-t border-zinc-800 pt-3"
          data-testid="motion-axis-form"
          noValidate
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-zinc-200">
              {editing === "new" ? "Novo eixo" : "Editar eixo"}
            </p>
            <button
              type="button"
              onClick={close}
              className="min-h-9 min-w-9 flex items-center justify-center rounded hover:bg-zinc-800"
              aria-label="Fechar formulário"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[11px] text-zinc-400">
            Use os dados do acionamento/mecânica. Todos os campos são obrigatórios; nenhum valor é
            presumido.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FIELDS.map((f) => (
              <label key={f.key} className="flex flex-col gap-1 text-xs text-zinc-300">
                {f.label}
                <input
                  name={f.key}
                  value={form[f.key]}
                  inputMode={f.numeric ? "decimal" : "text"}
                  placeholder={f.placeholder}
                  onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  aria-invalid={Boolean(errors[f.key])}
                  className={`bg-zinc-900 border rounded px-2 min-h-9 text-zinc-100 font-mono focus:outline-none focus:border-indigo-500 ${
                    errors[f.key] ? "border-rose-600" : "border-zinc-700"
                  }`}
                />
                {errors[f.key] && <span className="text-rose-300">{errors[f.key]}</span>}
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="min-h-9 px-4 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              data-testid="motion-axis-save"
            >
              Salvar eixo
            </button>
            <button
              type="button"
              onClick={close}
              className="min-h-9 px-4 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
