// ============================================================================
// ELÉTRICAI INDUSTRIAL OS — IEC COMPILER PIPELINE
// Orchestrates Lexing, Parsing, Semantic Checking and IR Bytecode Generation
// ============================================================================

import { StParser } from "../parser/st-parser";
import { StSemanticAnalyzer, type UserFbSignature } from "../parser/st-semantic";
import { generateIRFromSTAst, type FbInstanceInfo } from "./st-codegen";
import type {
  IndustrialProject,
  POU,
  CompilationResult,
  CompilerDiagnostic,
} from "../../canonical/types";
import type {
  CompiledProjectIR,
  CompiledTask,
  IRBlock,
  IRInstruction,
} from "./intermediate-representation";
import type { Statement, Expression, BinaryExpression } from "../parser/st-ast";
import { generateUuid as uuidv4 } from "../../canonical/uuid";
import { LadderEngine } from "../languages/ladder-engine";
import { FBDEngine } from "../languages/fbd-engine";
import { ILEngine } from "../languages/il-engine";

export class IECCompilerPipeline {
  /**
   * Compila o projeto industrial completo em Representação Intermediária (IR) executável.
   */
  public static compile(project: IndustrialProject): {
    success: boolean;
    compiledIR?: CompiledProjectIR;
    compilationResult: CompilationResult;
  } {
    const diagnostics: CompilerDiagnostic[] = [];
    const irBlocks: Record<string, IRBlock> = {};
    const globalVariables: Record<string, any> = {};

    // 1. Carrega variáveis globais e tags na tabela de símbolos externa
    const externalSymbols = new Map<string, string>();
    for (const tag of project.tags) {
      externalSymbols.set(tag.name.toLowerCase(), tag.dataType);
      externalSymbols.set(tag.code.toLowerCase(), tag.dataType);
      globalVariables[tag.name] = tag.initialValue !== undefined ? tag.initialValue : 0;
    }

    for (const gvl of project.globalVariableLists) {
      for (const v of gvl.variables) {
        externalSymbols.set(v.name.toLowerCase(), v.dataType);
        globalVariables[v.name] = v.initialValue !== undefined ? v.initialValue : 0;
      }
    }

    // 2a. Assinaturas dos FUNCTION_BLOCKs do usuário (para instâncias e chamadas).
    const userFbs = new Map<string, UserFbSignature>();
    for (const pou of project.pous) {
      if (pou.language !== "ST" || pou.pouType !== "FUNCTION_BLOCK") continue;
      const res = new StParser(pou.rawSourceST || "").parse();
      if (!res.ast) continue;
      const pin = (scope: string) =>
        res
          .ast!.varBlocks.filter((b) => b.scope === scope)
          .flatMap((b) => b.declarations)
          .map((d) => ({ name: d.name, dataType: d.dataType.toUpperCase(), description: "" }));
      userFbs.set(pou.name.toLowerCase(), {
        name: pou.name,
        inputs: [...pin("VAR_INPUT"), ...pin("VAR_IN_OUT")],
        outputs: pin("VAR_OUTPUT"),
      });
    }
    const globalNames = new Map<string, string>();
    for (const tag of project.tags) globalNames.set(tag.name.toLowerCase(), tag.name);
    for (const gvl of project.globalVariableLists) {
      for (const v of gvl.variables) globalNames.set(v.name.toLowerCase(), v.name);
    }

    // 2. Compila cada POU
    for (const pou of project.pous) {
      if (pou.language === "ST") {
        const source =
          pou.rawSourceST.trim() ||
          `${pou.pouType} ${pou.name}${pou.pouType === "FUNCTION" ? ` : ${pou.returnType ?? "BOOL"}` : ""}\nEND_${pou.pouType}`;
        const parser = new StParser(source);
        const parseRes = parser.parse();

        for (const d of parseRes.diagnostics) {
          diagnostics.push({
            id: uuidv4(),
            pouId: pou.id,
            line: d.line,
            column: d.column,
            severity: d.severity,
            code: "IEC_SYNTAX_ERROR",
            message: `[${pou.name}] ${d.message}`,
          });
        }

        if (parseRes.ast) {
          if (parseRes.ast.name.toLowerCase() !== pou.name.toLowerCase()) {
            diagnostics.push({
              id: uuidv4(),
              pouId: pou.id,
              line: parseRes.ast.loc.line,
              column: parseRes.ast.loc.column,
              severity: "WARNING",
              code: "IEC_POU_NAME",
              message: `[${pou.name}] O nome no código ('${parseRes.ast.name}') difere do nome da POU no projeto.`,
            });
          }
          const semantic = new StSemanticAnalyzer(parseRes.ast, externalSymbols, userFbs);
          const semDiagnostics = semantic.analyze();
          for (const sd of semDiagnostics) {
            sd.pouId = pou.id;
            sd.message = `[${pou.name}] ${sd.message}`;
            diagnostics.push(sd);
          }

          const hasFatal = diagnostics.some((d) => d.pouId === pou.id && d.severity === "ERROR");
          if (!hasFatal) {
            const symbols = semantic.getSymbolTable();
            const fbInstances = new Map<string, FbInstanceInfo>();
            for (const [key, sym] of symbols.entries()) {
              const pins = semantic.fbPinsOfInstance(sym.name);
              if (pins) {
                fbInstances.set(key, {
                  typeName: pins.typeName,
                  inputs: pins.inputs.map((p) => p.name),
                  outputs: pins.outputs.map((p) => p.name),
                });
              }
            }
            irBlocks[pou.name] = generateIRFromSTAst(pou.name, parseRes.ast, {
              symbols,
              globalNames,
              fbInstances,
            });
          }
        }
      } else if (pou.language === "LD") {
        // Compila rungs do Ladder com suporte a branches
        const rungs = pou.networks.flatMap((n) => n.rungs);
        const block = LadderEngine.ladderToIR(pou.name, rungs);
        irBlocks[pou.name] = block;
      } else if (pou.language === "FBD") {
        // Compila nós e conexões do FBD com ordenação topológica e propagação
        const nodes = pou.networks.flatMap((n) => n.fbdNodes);
        const conns = pou.networks.flatMap((n) => n.fbdConnections);
        const block = FBDEngine.fbdToIR(pou.name, nodes, conns);
        irBlocks[pou.name] = block;
      } else if (pou.language === "IL") {
        // Compila Instruction List (IL) com acumulador CR
        const ilSource = pou.rawSourceST || (pou as any).sourceST || "";
        const block = ILEngine.ilToIR(pou.name, ilSource);
        irBlocks[pou.name] = block;
      } else if (pou.language === "SFC") {
        // Compila grafo SFC
        const block = this.generateIRFromSFC(pou);
        irBlocks[pou.name] = block;
      }
    }

    // 3. Mapeia a ordem das tarefas e metadados completos
    const tasksOrder: { taskName: string; pouNames: string[]; intervalMs: number }[] = [];
    const compiledTasks: CompiledTask[] = [];

    for (const task of project.taskConfigurations) {
      if (task.enabled) {
        const tAny = task as any;
        const pouNames =
          task.pouIds && task.pouIds.length > 0
            ? task.pouIds
                .map((id) => project.pous.find((p) => p.id === id)?.name)
                .filter((name): name is string => Boolean(name))
            : tAny.pouNames || [];

        tasksOrder.push({
          taskName: task.name,
          pouNames,
          intervalMs: task.intervalMs,
        });

        compiledTasks.push({
          id: task.id,
          name: task.name,
          type: task.type,
          priority: task.priority,
          intervalMs: task.intervalMs,
          watchdogEnabled: tAny.watchdogEnabled ?? true,
          watchdogMs: task.watchdogMs,
          watchdogSensitivity: task.watchdogSensitivity ?? 1,
          pouNames,
          triggerEventVariable: tAny.triggerEventVariable || task.eventTriggerTagId,
        });
      }
    }

    const hasErrors = diagnostics.some((d) => d.severity === "ERROR");
    const result: CompilationResult = {
      id: uuidv4(),
      projectId: project.id,
      success: !hasErrors,
      compiledAt: new Date().toISOString(),
      compilerVersion: "1.0.0-IEC61131-3",
      diagnostics,
      irBytecodeSize: Object.keys(irBlocks).reduce(
        (acc, k) => acc + irBlocks[k].instructions.length,
        0,
      ),
    };

    if (hasErrors) {
      return {
        success: false,
        compilationResult: result,
      };
    }

    const compiledIR: CompiledProjectIR = {
      blocks: irBlocks,
      globalVariables,
      tasksOrder,
      tasks: compiledTasks,
    };

    return {
      success: true,
      compiledIR,
      compilationResult: result,
    };
  }

  // --------------------------------------------------------------------------
  // Geradores de IR
  // --------------------------------------------------------------------------
  private static generateIRFromLadder(pou: POU): IRBlock {
    const instructions: IRInstruction[] = [];
    const localVariables: Record<string, any> = {};

    for (const net of pou.networks) {
      for (const rung of net.rungs) {
        // Avaliação sequencial de rungs: AND de contatos, atribuição em bobinas
        const lastResultReg = "_rung_pwr";
        instructions.push({
          op: "LOAD_CONST",
          arg1: true,
          dest: lastResultReg,
          sourceLine: rung.number,
        });

        for (const elem of rung.elements) {
          if (elem.type === "CONTACT_NO" || elem.type === "CONTACT_NC") {
            const sym = elem.symbolName || "BOOL_IN";
            const valReg = `_contact_${elem.id.slice(0, 4)}`;
            instructions.push({ op: "LOAD_VAR", arg1: sym, dest: valReg });
            if (elem.negated || elem.type === "CONTACT_NC") {
              instructions.push({ op: "NOT", arg1: valReg, dest: valReg });
            }
            instructions.push({
              op: "AND",
              arg1: lastResultReg,
              arg2: valReg,
              dest: lastResultReg,
            });
          } else if (elem.type.startsWith("COIL")) {
            const sym = elem.symbolName || "BOOL_OUT";
            instructions.push({ op: "STORE_VAR", arg1: sym, arg2: lastResultReg });
          }
        }
      }
    }

    instructions.push({ op: "RETURN" });
    return { pouName: pou.name, instructions, localVariables };
  }

  private static generateIRFromFBD(pou: POU): IRBlock {
    const instructions: IRInstruction[] = [];
    const localVariables: Record<string, any> = {};

    for (const net of pou.networks) {
      for (const node of net.fbdNodes) {
        // Exemplo: TON, AND, OR
        if (node.blockType === "TON") {
          instructions.push({
            op: "CALL_FB",
            arg1: "TON",
            arg2: {
              IN: node.inputs[0]?.currentValue ?? false,
              PT: node.inputs[1]?.defaultValue ?? "T#5s",
            },
            dest: node.name,
          });
        }
      }
    }

    instructions.push({ op: "RETURN" });
    return { pouName: pou.name, instructions, localVariables };
  }

  private static generateIRFromSFC(pou: POU): IRBlock {
    const instructions: IRInstruction[] = [];
    const localVariables: Record<string, any> = {};

    for (const net of pou.networks) {
      for (const step of net.sfcSteps) {
        localVariables[`_step_${step.stepNumber}_active`] = step.isInitial;
        localVariables[`_step_${step.stepNumber}_timeMs`] = 0;
      }
    }

    instructions.push({ op: "RETURN" });
    return { pouName: pou.name, instructions, localVariables };
  }
}
