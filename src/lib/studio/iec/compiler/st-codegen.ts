// ============================================================================
// Geração de IR (código intermediário) a partir do AST de Structured Text.
// Cobre IF/ELSIF/ELSE, CASE, FOR, WHILE, REPEAT, EXIT, RETURN, chamadas de
// blocos de função (padrão e do usuário) com parâmetros nomeados, leitura de
// saídas (`T1.Q`), funções padrão e valores iniciais declarados em VAR.
// ============================================================================

import type { Expression, POUDeclaration, Statement } from "../parser/st-ast";
import type { SymbolInfo } from "../parser/st-semantic";
import type { IRBlock, IRInstruction, IROpCode } from "./intermediate-representation";
import { STANDARD_FUNCTION_BLOCKS, parseIecTimeMs } from "../runtime/standard-library";

/** Limite de iterações por laço num ciclo: evita travar o navegador com laço infinito. */
export const MAX_LOOP_ITERATIONS = 10_000;

export interface FbInstanceInfo {
  /** Tipo do bloco (TON, CTU, nome do FB do usuário). */
  typeName: string;
  outputs: string[];
  inputs: string[];
}

export interface StCodegenContext {
  /** Tabela de símbolos locais da POU (chave minúscula). */
  symbols: Map<string, SymbolInfo>;
  /** Nome canônico das tags/variáveis globais (chave minúscula). */
  globalNames: Map<string, string>;
  /** Instâncias de bloco declaradas (chave minúscula). */
  fbInstances: Map<string, FbInstanceInfo>;
}

const BIN_OPS: Record<string, IROpCode> = {
  "+": "ADD",
  "-": "SUB",
  "*": "MUL",
  "/": "DIV",
  MOD: "MOD",
  AND: "AND",
  OR: "OR",
  XOR: "XOR",
  "=": "EQ",
  "<>": "NEQ",
  "<": "LT",
  "<=": "LE",
  ">": "GT",
  ">=": "GE",
};

/** Valor inicial padrão IEC de um tipo elementar. */
export function defaultValueForType(dataType: string): boolean | number | string {
  const t = dataType.toUpperCase();
  if (t === "BOOL") return false;
  if (t === "STRING" || t === "WSTRING") return "";
  return 0;
}

/** Valor constante de uma expressão literal (inclusive `-5` e `T#2s`); `undefined` se não for constante. */
export function constantValue(expr: Expression): boolean | number | string | undefined {
  if (expr.type === "LITERAL_EXPR") {
    if (expr.literalType === "TIME") return parseIecTimeMs(String(expr.value)) ?? undefined;
    return expr.value as boolean | number | string;
  }
  if (expr.type === "UNARY_EXPR" && expr.operator === "-") {
    const v = constantValue(expr.operand);
    return typeof v === "number" ? -v : undefined;
  }
  return undefined;
}

export function generateIRFromSTAst(
  pouName: string,
  ast: POUDeclaration,
  ctx: StCodegenContext,
): IRBlock {
  const instructions: IRInstruction[] = [];
  const localVariables: Record<string, boolean | number | string> = {};

  // Locais com valor inicial declarado (antes: tudo virava 0/FALSE).
  for (const block of ast.varBlocks) {
    if (block.scope === "VAR_EXTERNAL" || block.scope === "VAR_GLOBAL") continue;
    for (const decl of block.declarations) {
      const inst = ctx.fbInstances.get(decl.name.toLowerCase());
      if (inst) {
        for (const out of inst.outputs) {
          localVariables[`${decl.name}.${out}`] = defaultValueForType(
            STANDARD_FUNCTION_BLOCKS[inst.typeName]?.outputs.find((p) => p.name === out)
              ?.dataType ?? "INT",
          );
        }
        continue;
      }
      const init = decl.initialValue ? constantValue(decl.initialValue) : undefined;
      localVariables[decl.name] = init ?? defaultValueForType(decl.dataType);
    }
  }

  let tempCounter = 0;
  const nextTemp = () => `_t${tempCounter++}`;
  let labelCounter = 0;
  const nextLabel = (prefix: string) => `${prefix}_${labelCounter++}`;
  const loopExitLabels: string[] = [];

  /** Nome canônico (como declarado) — IEC não diferencia maiúsculas. */
  const canonical = (name: string): string =>
    ctx.symbols.get(name.toLowerCase())?.name ?? ctx.globalNames.get(name.toLowerCase()) ?? name;

  const memberName = (instance: string, member: string): string => {
    const inst = ctx.fbInstances.get(instance.toLowerCase());
    const pin = inst
      ? [...inst.outputs, ...inst.inputs].find((p) => p.toLowerCase() === member.toLowerCase())
      : undefined;
    return `${canonical(instance)}.${pin ?? member}`;
  };

  const emit = (inst: IRInstruction) => instructions.push(inst);

  const compileExpression = (expr: Expression): string => {
    const line = expr.loc?.line;
    if (expr.type === "LITERAL_EXPR") {
      const t = nextTemp();
      emit({ op: "LOAD_CONST", arg1: constantValue(expr) ?? 0, dest: t, sourceLine: line });
      return t;
    }
    if (expr.type === "IDENTIFIER_EXPR") {
      const t = nextTemp();
      emit({ op: "LOAD_VAR", arg1: canonical(expr.name), dest: t, sourceLine: line });
      return t;
    }
    if (expr.type === "MEMBER_ACCESS_EXPR" && expr.target.type === "IDENTIFIER_EXPR") {
      const t = nextTemp();
      emit({
        op: "LOAD_VAR",
        arg1: memberName(expr.target.name, expr.member),
        dest: t,
        sourceLine: line,
      });
      return t;
    }
    if (expr.type === "BINARY_EXPR") {
      const left = compileExpression(expr.left);
      const right = compileExpression(expr.right);
      const dest = nextTemp();
      emit({
        op: BIN_OPS[expr.operator] ?? "ADD",
        arg1: left,
        arg2: right,
        dest,
        sourceLine: line,
      });
      return dest;
    }
    if (expr.type === "UNARY_EXPR") {
      const operand = compileExpression(expr.operand);
      const dest = nextTemp();
      if (expr.operator === "NOT") {
        emit({ op: "NOT", arg1: operand, dest, sourceLine: line });
      } else {
        const zero = nextTemp();
        emit({ op: "LOAD_CONST", arg1: 0, dest: zero, sourceLine: line });
        emit({ op: "SUB", arg1: zero, arg2: operand, dest, sourceLine: line });
      }
      return dest;
    }
    if (expr.type === "FUNCTION_CALL_EXPR") {
      const args = expr.arguments.map((a) => compileExpression(a));
      const dest = nextTemp();
      emit({ op: "CALL_FN", arg1: expr.callee.toUpperCase(), arg2: args, dest, sourceLine: line });
      return dest;
    }
    const t = nextTemp();
    emit({ op: "LOAD_CONST", arg1: 0, dest: t, sourceLine: line });
    return t;
  };

  const storeTo = (target: Expression, valueReg: string, line: number) => {
    if (target.type === "IDENTIFIER_EXPR") {
      emit({ op: "STORE_VAR", arg1: canonical(target.name), arg2: valueReg, sourceLine: line });
    } else if (target.type === "MEMBER_ACCESS_EXPR" && target.target.type === "IDENTIFIER_EXPR") {
      emit({
        op: "STORE_VAR",
        arg1: memberName(target.target.name, target.member),
        arg2: valueReg,
        sourceLine: line,
      });
    }
  };

  const compileBlock = (statements: Statement[]) => {
    for (const s of statements) compileStatement(s);
  };

  const compileStatement = (stmt: Statement) => {
    const line = stmt.loc.line;
    switch (stmt.type) {
      case "ASSIGNMENT_STMT": {
        const val = compileExpression(stmt.value);
        storeTo(stmt.target, val, line);
        break;
      }
      case "IF_STMT": {
        const endLabel = nextLabel("L_ENDIF");
        const branches = [
          { condition: stmt.condition, statements: stmt.thenStatements, line },
          ...stmt.elsifClauses.map((c) => ({
            condition: c.condition,
            statements: c.statements,
            line: c.loc.line,
          })),
        ];
        for (const br of branches) {
          const next = nextLabel("L_NEXT");
          const cond = compileExpression(br.condition);
          emit({ op: "JUMP_IF_FALSE", arg1: cond, arg2: next, sourceLine: br.line });
          compileBlock(br.statements);
          emit({ op: "JUMP", arg1: endLabel });
          emit({ op: "NOP", label: next });
        }
        compileBlock(stmt.elseStatements);
        emit({ op: "NOP", label: endLabel });
        break;
      }
      case "CASE_STMT": {
        const endLabel = nextLabel("L_ENDCASE");
        const sel = compileExpression(stmt.selector);
        for (const br of stmt.branches) {
          const bodyLabel = nextLabel("L_CASEBODY");
          const nextBranch = nextLabel("L_CASENEXT");
          for (const mv of br.matchValues) {
            const v = compileExpression(mv);
            const eq = nextTemp();
            emit({ op: "EQ", arg1: sel, arg2: v, dest: eq, sourceLine: br.loc.line });
            emit({ op: "JUMP_IF_TRUE", arg1: eq, arg2: bodyLabel, sourceLine: br.loc.line });
          }
          emit({ op: "JUMP", arg1: nextBranch });
          emit({ op: "NOP", label: bodyLabel });
          compileBlock(br.statements);
          emit({ op: "JUMP", arg1: endLabel });
          emit({ op: "NOP", label: nextBranch });
        }
        compileBlock(stmt.elseStatements);
        emit({ op: "NOP", label: endLabel });
        break;
      }
      case "FOR_STMT": {
        const varName = canonical(stmt.variable);
        const start = compileExpression(stmt.start);
        emit({ op: "STORE_VAR", arg1: varName, arg2: start, sourceLine: line });
        const top = nextLabel("L_FOR");
        const exit = nextLabel("L_ENDFOR");
        const guard = `_loop_${labelCounter++}`;
        localVariables[guard] = 0;
        const zero = nextTemp();
        emit({ op: "LOAD_CONST", arg1: 0, dest: zero });
        emit({ op: "STORE_VAR", arg1: guard, arg2: zero });
        emit({ op: "NOP", label: top });
        emitLoopGuard(guard, exit, line);
        const cur = nextTemp();
        emit({ op: "LOAD_VAR", arg1: varName, dest: cur, sourceLine: line });
        const end = compileExpression(stmt.end);
        const step = stmt.by ? compileExpression(stmt.by) : null;
        const cond = nextTemp();
        if (step && stmt.by && Number(constantValue(stmt.by) ?? 1) < 0) {
          emit({ op: "GE", arg1: cur, arg2: end, dest: cond, sourceLine: line });
        } else {
          emit({ op: "LE", arg1: cur, arg2: end, dest: cond, sourceLine: line });
        }
        emit({ op: "JUMP_IF_FALSE", arg1: cond, arg2: exit, sourceLine: line });
        loopExitLabels.push(exit);
        compileBlock(stmt.statements);
        loopExitLabels.pop();
        const cur2 = nextTemp();
        emit({ op: "LOAD_VAR", arg1: varName, dest: cur2 });
        let inc = step;
        if (!inc) {
          inc = nextTemp();
          emit({ op: "LOAD_CONST", arg1: 1, dest: inc });
        }
        const next = nextTemp();
        emit({ op: "ADD", arg1: cur2, arg2: inc, dest: next });
        emit({ op: "STORE_VAR", arg1: varName, arg2: next });
        emit({ op: "JUMP", arg1: top });
        emit({ op: "NOP", label: exit });
        break;
      }
      case "WHILE_STMT": {
        const top = nextLabel("L_WHILE");
        const exit = nextLabel("L_ENDWHILE");
        const guard = `_loop_${labelCounter++}`;
        localVariables[guard] = 0;
        const zero = nextTemp();
        emit({ op: "LOAD_CONST", arg1: 0, dest: zero });
        emit({ op: "STORE_VAR", arg1: guard, arg2: zero });
        emit({ op: "NOP", label: top });
        emitLoopGuard(guard, exit, line);
        const cond = compileExpression(stmt.condition);
        emit({ op: "JUMP_IF_FALSE", arg1: cond, arg2: exit, sourceLine: line });
        loopExitLabels.push(exit);
        compileBlock(stmt.statements);
        loopExitLabels.pop();
        emit({ op: "JUMP", arg1: top });
        emit({ op: "NOP", label: exit });
        break;
      }
      case "REPEAT_STMT": {
        const top = nextLabel("L_REPEAT");
        const exit = nextLabel("L_ENDREPEAT");
        const guard = `_loop_${labelCounter++}`;
        localVariables[guard] = 0;
        const zero = nextTemp();
        emit({ op: "LOAD_CONST", arg1: 0, dest: zero });
        emit({ op: "STORE_VAR", arg1: guard, arg2: zero });
        emit({ op: "NOP", label: top });
        emitLoopGuard(guard, exit, line);
        loopExitLabels.push(exit);
        compileBlock(stmt.statements);
        loopExitLabels.pop();
        const cond = compileExpression(stmt.untilCondition);
        emit({ op: "JUMP_IF_FALSE", arg1: cond, arg2: top, sourceLine: line });
        emit({ op: "NOP", label: exit });
        break;
      }
      case "EXIT_STMT": {
        const exit = loopExitLabels[loopExitLabels.length - 1];
        if (exit) emit({ op: "JUMP", arg1: exit, sourceLine: line });
        break;
      }
      case "RETURN_STMT":
        emit({ op: "RETURN", sourceLine: line });
        break;
      case "INVOCATION_STMT": {
        const inst = ctx.fbInstances.get(stmt.callee.toLowerCase());
        if (!inst) break;
        const inArgs: Record<string, string> = {};
        for (const a of stmt.arguments) {
          if (!a.name || a.isOutput) continue;
          const pin = inst.inputs.find((p) => p.toLowerCase() === a.name?.toLowerCase()) ?? a.name;
          inArgs[pin] = compileExpression(a.value);
        }
        emit({
          op: "CALL_FB",
          arg1: inst.typeName,
          arg2: inArgs,
          dest: canonical(stmt.callee),
          sourceLine: line,
        });
        // Saídas `Q => var`.
        for (const a of stmt.arguments) {
          if (!a.name || !a.isOutput) continue;
          const r = nextTemp();
          emit({
            op: "LOAD_VAR",
            arg1: memberName(stmt.callee, a.name),
            dest: r,
            sourceLine: line,
          });
          storeTo(a.value, r, line);
        }
        break;
      }
    }
  };

  /** Conta iterações; acima do limite sai do laço (proteção, não semântica IEC). */
  const emitLoopGuard = (guard: string, exit: string, line: number) => {
    const g = nextTemp();
    emit({ op: "LOAD_VAR", arg1: guard, dest: g, sourceLine: line });
    const one = nextTemp();
    emit({ op: "LOAD_CONST", arg1: 1, dest: one });
    const g2 = nextTemp();
    emit({ op: "ADD", arg1: g, arg2: one, dest: g2 });
    emit({ op: "STORE_VAR", arg1: guard, arg2: g2 });
    const lim = nextTemp();
    emit({ op: "LOAD_CONST", arg1: MAX_LOOP_ITERATIONS, dest: lim });
    const ok = nextTemp();
    emit({ op: "LE", arg1: g2, arg2: lim, dest: ok });
    emit({ op: "JUMP_IF_FALSE", arg1: ok, arg2: exit });
  };

  compileBlock(ast.body);
  emit({ op: "RETURN" });

  return { pouName, instructions, localVariables };
}
