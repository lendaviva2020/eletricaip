// ============================================================================
// Exportação PLCopen XML (TC6 XML v2.01) do Studio IEC — puro e testável.
// Exporta as POUs ST (interface pelas declarações VAR do próprio texto e corpo
// sem o cabeçalho), as POUs SFC (passos, transições, ações e ligações) e as
// tags/variáveis globais do projeto. Nada é inventado: o que não existe no
// projeto não aparece no arquivo.
// ============================================================================

import { escapeXml as esc } from "../plc/plcopen-export";
import type { IndustrialProject, POU, SFCStep, SFCTransition, Tag } from "./canonical/types";
import { declaredVariables, type DeclaredVariable } from "./st-editor-support";

const ELEMENTARY = new Set([
  "BOOL",
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "REAL",
  "LREAL",
  "TIME",
  "DATE",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

/** Tipo TC6: elementar `<INT/>`, texto `<string/>`, data/hora no nome TC6, demais `<derived/>`. */
export function tc6TypeXml(dataType: string): string {
  const t = dataType.trim().toUpperCase();
  if (ELEMENTARY.has(t)) return `<${t}/>`;
  if (t === "STRING") return "<string/>";
  if (t === "WSTRING") return "<wstring/>";
  if (t === "TIME_OF_DAY" || t === "TOD") return "<TOD/>";
  if (t === "DATE_AND_TIME" || t === "DT") return "<DT/>";
  return `<derived name="${esc(dataType.trim())}"/>`;
}

const doc = (text: string, indent: string) =>
  text.trim()
    ? `\n${indent}<documentation><xhtml:p>${esc(text.trim())}</xhtml:p></documentation>`
    : "";

function variableXml(
  name: string,
  dataType: string,
  initial: string | null,
  comment: string,
  indent: string,
): string {
  const init =
    initial !== null && initial !== ""
      ? `\n${indent}  <initialValue><simpleValue value="${esc(initial)}"/></initialValue>`
      : "";
  return `${indent}<variable name="${esc(name)}">
${indent}  <type>${tc6TypeXml(dataType)}</type>${init}${doc(comment, `${indent}  `)}
${indent}</variable>`;
}

const SECTION_TAG: Record<string, string> = {
  VAR_INPUT: "inputVars",
  VAR_OUTPUT: "outputVars",
  VAR_IN_OUT: "inOutVars",
  VAR: "localVars",
  VAR_TEMP: "tempVars",
  VAR_EXTERNAL: "externalVars",
  VAR_GLOBAL: "globalVars",
};
const SECTION_ORDER = [
  "VAR_INPUT",
  "VAR_OUTPUT",
  "VAR_IN_OUT",
  "VAR_EXTERNAL",
  "VAR_GLOBAL",
  "VAR",
  "VAR_TEMP",
];

function interfaceXml(pou: POU, declared: DeclaredVariable[]): string {
  const ind = "        ";
  const parts: string[] = [];
  if (pou.pouType === "FUNCTION") {
    parts.push(`${ind}<returnType>${tc6TypeXml(pou.returnType ?? "BOOL")}</returnType>`);
  }
  // Declarações do texto ST + variáveis estruturadas da POU (sem duplicar nomes).
  const seen = new Set(declared.map((d) => d.name.toLowerCase()));
  const all: DeclaredVariable[] = [
    ...declared,
    ...pou.variables
      .filter((v) => !seen.has(v.name.toLowerCase()))
      .map((v) => ({
        name: v.name,
        dataType: v.dataType,
        section: v.scope === "VAR_STAT" ? "VAR" : v.scope,
        initialValue:
          v.initialValue === undefined || v.initialValue === null
            ? null
            : typeof v.initialValue === "boolean"
              ? v.initialValue
                ? "TRUE"
                : "FALSE"
              : typeof v.initialValue === "object"
                ? null
                : String(v.initialValue),
        line: 0,
      })),
  ];
  for (const section of SECTION_ORDER) {
    const vars = all.filter((d) => d.section.toUpperCase() === section);
    if (vars.length === 0) continue;
    const tag = SECTION_TAG[section];
    const items = vars
      .map((v) =>
        variableXml(
          v.name,
          v.dataType,
          v.initialValue === "(expressão)" ? null : v.initialValue,
          "",
          `${ind}  `,
        ),
      )
      .join("\n");
    parts.push(`${ind}<${tag}>\n${items}\n${ind}</${tag}>`);
  }
  return parts.length
    ? `      <interface>\n${parts.join("\n")}\n      </interface>`
    : "      <interface/>";
}

/** Corpo ST sem cabeçalho (PROGRAM/FUNCTION…), sem blocos VAR e sem END_*. */
export function stBodyOf(source: string): string {
  const out: string[] = [];
  let inVar = false;
  for (const raw of source.split(/\r?\n/)) {
    const t = raw.trim();
    if (!inVar && /^(PROGRAM|FUNCTION_BLOCK|FUNCTION)\b/i.test(t)) continue;
    if (/^END_(PROGRAM|FUNCTION_BLOCK|FUNCTION)\b/i.test(t)) continue;
    if (!inVar && /^VAR(_INPUT|_OUTPUT|_IN_OUT|_TEMP|_GLOBAL|_EXTERNAL|_STAT)?\b/i.test(t)) {
      inVar = !/\bEND_VAR\b/i.test(t);
      continue;
    }
    if (inVar) {
      if (/^END_VAR\b/i.test(t)) inVar = false;
      continue;
    }
    out.push(raw);
  }
  // Remove linhas vazias nas pontas.
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join("\n");
}

const pouTypeAttr = (p: POU) =>
  p.pouType === "PROGRAM" ? "program" : p.pouType === "FUNCTION" ? "function" : "functionBlock";

function stPouXml(pou: POU): string {
  const declared = declaredVariables(pou.rawSourceST);
  const body = stBodyOf(pou.rawSourceST);
  return `    <pou name="${esc(pou.name)}" pouType="${pouTypeAttr(pou)}">
${interfaceXml(pou, declared)}
      <body>
        <ST><xhtml:p>${esc(body)}</xhtml:p></ST>
      </body>${doc(pou.comment, "      ")}
    </pou>`;
}

const msToIecTime = (ms: number) => `T#${Math.max(0, Math.round(ms))}ms`;

/** Nome IEC seguro para a ação (passo + ação), único dentro da POU. */
function actionName(step: SFCStep, action: string, used: Set<string>): string {
  const base = `${step.name}_${action}`.replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_");
  let name = /^[A-Za-z_]/.test(base) ? base : `A_${base}`;
  let i = 2;
  while (used.has(name.toLowerCase())) name = `${base}_${i++}`;
  used.add(name.toLowerCase());
  return name;
}

function sfcPouXml(pou: POU): string {
  const net = pou.networks[0];
  const steps: SFCStep[] = net?.sfcSteps ?? [];
  const transitions: SFCTransition[] = net?.sfcTransitions ?? [];
  let nextId = 1;
  const stepLocal = new Map<string, number>();
  for (const s of steps) stepLocal.set(s.id, nextId++);
  const transLocal = new Map<string, number>();
  for (const t of transitions) transLocal.set(t.id, nextId++);

  const ind = "          ";
  const pos = (i: number, col: number) => `<position x="${col * 200}" y="${i * 120}"/>`;
  const elements: string[] = [];
  const actionBodies: string[] = [];
  const usedActionNames = new Set<string>();

  steps.forEach((s, i) => {
    const local = stepLocal.get(s.id) ?? 0;
    const incoming = transitions.filter((t) => t.toStepIds.includes(s.id));
    const cin = incoming.length
      ? `\n${ind}  <connectionPointIn>\n${incoming
          .map((t) => `${ind}    <connection refLocalId="${transLocal.get(t.id)}"/>`)
          .join("\n")}\n${ind}  </connectionPointIn>`
      : "";
    elements.push(
      `${ind}<step localId="${local}" name="${esc(s.name)}" initialStep="${s.isInitial ? "true" : "false"}">
${ind}  ${pos(i * 2, 0)}${cin}
${ind}  <connectionPointOut formalParameter=""/>
${ind}</step>`,
    );
    if (s.actions.length > 0) {
      const blockId = nextId++;
      const actions = s.actions
        .map((a) => {
          // Sem código: a ação é a própria variável BOOL (qualificador sobre a variável).
          const hasCode = a.stCode.trim() !== "";
          const name = hasCode ? actionName(s, a.actionName, usedActionNames) : a.actionName;
          if (hasCode)
            actionBodies.push(`        <action name="${esc(name)}">
          <body>
            <ST><xhtml:p>${esc(a.stCode)}</xhtml:p></ST>
          </body>
        </action>`);
          const duration =
            a.timeLimitMs !== undefined && ["L", "D", "SD", "DS", "SL"].includes(a.qualifier)
              ? ` duration="${msToIecTime(a.timeLimitMs)}"`
              : "";
          return `${ind}  <action localId="${nextId++}" qualifier="${a.qualifier}"${duration}>
${ind}    <relPosition x="0" y="0"/>
${ind}    <reference name="${esc(name)}"/>
${ind}  </action>`;
        })
        .join("\n");
      elements.push(`${ind}<actionBlock localId="${blockId}">
${ind}  ${pos(i * 2, 1)}
${ind}  <connectionPointIn>
${ind}    <connection refLocalId="${local}"/>
${ind}  </connectionPointIn>
${actions}
${ind}</actionBlock>`);
    }
  });

  transitions.forEach((t, i) => {
    const from = t.fromStepIds.filter((id) => stepLocal.has(id));
    elements.push(`${ind}<transition localId="${transLocal.get(t.id)}">
${ind}  ${pos(i * 2 + 1, 0)}
${ind}  <connectionPointIn>
${from.map((id) => `${ind}    <connection refLocalId="${stepLocal.get(id)}"/>`).join("\n")}
${ind}  </connectionPointIn>
${ind}  <connectionPointOut/>
${ind}  <condition>
${ind}    <inline name="">
${ind}      <ST><xhtml:p>${esc(t.conditionST)}</xhtml:p></ST>
${ind}    </inline>
${ind}  </condition>
${ind}</transition>`);
  });

  const sfcBody = elements.length ? `<SFC>\n${elements.join("\n")}\n        </SFC>` : "<SFC/>";
  const actionsXml = actionBodies.length
    ? `\n      <actions>\n${actionBodies.join("\n")}\n      </actions>`
    : "";
  return `    <pou name="${esc(pou.name)}" pouType="${pouTypeAttr(pou)}">
${interfaceXml(pou, [])}${actionsXml}
      <body>
        ${sfcBody}
      </body>${doc(pou.comment, "      ")}
    </pou>`;
}

const tagInitial = (t: Tag): string | null => {
  const v = t.initialValue;
  if (v === undefined || v === null || typeof v === "object") return null;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v);
};

function globalVarsXml(project: IndustrialProject): string {
  const ind = "            ";
  const seen = new Set<string>();
  const items: string[] = [];
  for (const t of project.tags) {
    const key = t.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const comment = [t.description, t.engineeringUnit ? `Unidade: ${t.engineeringUnit}` : ""]
      .filter(Boolean)
      .join(" · ");
    items.push(variableXml(t.name, t.dataType, tagInitial(t), comment, `${ind}  `));
  }
  for (const list of project.globalVariableLists) {
    for (const v of list.variables) {
      const key = v.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const init =
        v.initialValue === undefined ||
        v.initialValue === null ||
        typeof v.initialValue === "object"
          ? null
          : typeof v.initialValue === "boolean"
            ? v.initialValue
              ? "TRUE"
              : "FALSE"
            : String(v.initialValue);
      items.push(variableXml(v.name, v.dataType, init, v.comment, `${ind}  `));
    }
  }
  return items.length ? `${ind}<globalVars>\n${items.join("\n")}\n${ind}</globalVars>` : "";
}

export interface StudioPlcOpenOptions {
  /** Data/hora de criação (padrão: agora). Útil para testes determinísticos. */
  now?: string;
}

/** PLCopen XML (TC6 v2.01) com as POUs ST/SFC e as tags do projeto do Studio IEC. */
export function buildStudioPlcOpenXml(
  project: IndustrialProject,
  opts: StudioPlcOpenOptions = {},
): string {
  const now = opts.now ?? new Date().toISOString();
  const pous = project.pous.filter((p) => p.language === "ST" || p.language === "SFC");
  const exportedIds = new Set(pous.map((p) => p.id));
  const pouXml = pous.map((p) => (p.language === "SFC" ? sfcPouXml(p) : stPouXml(p))).join("\n");

  const tasks = project.taskConfigurations
    .map((t) => {
      const insts = t.pouIds
        .map((id) => project.pous.find((p) => p.id === id))
        .filter((p): p is POU => !!p && exportedIds.has(p.id) && p.pouType === "PROGRAM")
        .map(
          (p) =>
            `              <pouInstance name="${esc(`${p.name}_inst`)}" typeName="${esc(p.name)}"/>`,
        )
        .join("\n");
      const interval = t.type === "CYCLIC" ? ` interval="${msToIecTime(t.intervalMs)}"` : "";
      return `            <task name="${esc(t.name)}" priority="${t.priority}"${interval}>${
        insts ? `\n${insts}\n            ` : ""
      }</task>`;
    })
    .join("\n");
  const globals = globalVarsXml(project);
  const resourceInner = [tasks, globals].filter(Boolean).join("\n");

  return `<?xml version="1.0" encoding="utf-8"?>
<project xmlns="http://www.plcopen.org/xml/tc6_0201" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <fileHeader companyName="EletricAI" productName="EletricAI Studio IEC" productVersion="1.0" creationDateTime="${esc(now)}"/>
  <contentHeader name="${esc(project.name)}" modificationDateTime="${esc(now)}">
    <coordinateInfo>
      <fbd><scaling x="1" y="1"/></fbd>
      <ld><scaling x="1" y="1"/></ld>
      <sfc><scaling x="1" y="1"/></sfc>
    </coordinateInfo>
  </contentHeader>
  <types>
    <dataTypes/>
    <pous>${pouXml ? `\n${pouXml}\n    ` : ""}</pous>
  </types>
  <instances>
    <configurations>
      <configuration name="Config">
        <resource name="Resource">${resourceInner ? `\n${resourceInner}\n        ` : ""}</resource>
      </configuration>
    </configurations>
  </instances>
</project>
`;
}

/** Nome de arquivo seguro para o download. */
export function studioPlcOpenFileName(project: IndustrialProject): string {
  const base = project.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return `${base.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "projeto"}.xml`;
}

export function downloadStudioPlcOpenXml(project: IndustrialProject): void {
  const xml = buildStudioPlcOpenXml(project);
  const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = studioPlcOpenFileName(project);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
