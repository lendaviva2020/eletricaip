// ============================================================================
// ELÉTRICAI INDUSTRIAL OS — IEC 61131-3 STRUCTURED TEXT (ST) SEMANTIC ANALYZER
// Symbol Table, Scope Resolution, Type Verification & Diagnostic Reporting
// ============================================================================

import type {
  POUDeclaration,
  Statement,
  Expression,
  BinaryExpression,
  UnaryExpression,
  IdentifierExpression,
  LiteralExpression,
  FunctionCallExpression,
  AssignmentStatement,
  IfStatement,
  CaseStatement,
  ForStatement,
  WhileStatement,
  RepeatStatement,
} from "./st-ast";
import type { CompilerDiagnostic } from "../../canonical/types";
import type { InvocationStatement } from "./st-ast";
import {
  STANDARD_FUNCTION_BLOCKS,
  STANDARD_FUNCTIONS,
  type StdPin,
} from "../runtime/standard-library";

/** Assinatura de um FUNCTION_BLOCK do usuário (pinos declarados em VAR_INPUT/VAR_OUTPUT). */
export interface UserFbSignature {
  name: string;
  inputs: StdPin[];
  outputs: StdPin[];
}

const ELEMENTARY_TYPES = new Set([
  "BOOL",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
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
  "TOD",
  "DT",
  "STRING",
  "WSTRING",
]);

export function isElementaryType(t: string): boolean {
  return ELEMENTARY_TYPES.has(t.toUpperCase());
}

function integerRank(t: string): number {
  const ranks: Record<string, number> = {
    SINT: 1,
    USINT: 1,
    BYTE: 1,
    INT: 2,
    UINT: 2,
    WORD: 2,
    DINT: 3,
    UDINT: 3,
    DWORD: 3,
    LINT: 4,
    ULINT: 4,
    LWORD: 4,
  };
  return ranks[t] ?? 0;
}
import { generateUuid as uuidv4 } from "../../canonical/uuid";

export interface SymbolInfo {
  name: string;
  dataType: string;
  scope: string;
  isConstant: boolean;
  isRetain: boolean;
}

export class StSemanticAnalyzer {
  private symbols: Map<string, SymbolInfo> = new Map();
  private diagnostics: CompilerDiagnostic[] = [];
  /** Erros de declaração (ex.: variável duplicada), preservados em cada análise. */
  private declarationDiagnostics: CompilerDiagnostic[] = [];

  constructor(
    private readonly ast: POUDeclaration,
    private readonly externalSymbols: Map<string, string> = new Map(), // Global Tags & GVL
    /** Blocos de função do usuário: nome (minúsculo) → pinos de entrada/saída. */
    private readonly userFunctionBlocks: Map<string, UserFbSignature> = new Map(),
  ) {
    this.populateSymbolTable();
  }

  public analyze(): CompilerDiagnostic[] {
    this.diagnostics = [...this.declarationDiagnostics];

    for (const stmt of this.ast.body) {
      this.checkStatement(stmt);
    }

    return this.diagnostics;
  }

  public getSymbolTable(): Map<string, SymbolInfo> {
    return this.symbols;
  }

  private populateSymbolTable(): void {
    // Carrega variáveis declaradas nos blocos VAR
    for (const block of this.ast.varBlocks) {
      for (const decl of block.declarations) {
        const lower = decl.name.toLowerCase();
        if (this.symbols.has(lower)) {
          this.declarationDiagnostics.push({
            id: uuidv4(),
            line: decl.loc.line,
            column: decl.loc.column,
            severity: "ERROR",
            code: "IEC_SYM_DUPLICATE",
            message: `Variável '${decl.name}' já foi declarada anteriormente neste POU.`,
          });
        } else {
          const upperType = decl.dataType.toUpperCase();
          const known =
            isElementaryType(upperType) ||
            upperType in STANDARD_FUNCTION_BLOCKS ||
            this.userFunctionBlocks.has(decl.dataType.toLowerCase());
          if (!known) {
            this.declarationDiagnostics.push({
              id: uuidv4(),
              line: decl.loc.line,
              column: decl.loc.column,
              severity: "ERROR",
              code: "IEC_TYPE_UNKNOWN",
              message: `Tipo desconhecido '${decl.dataType}' na variável '${decl.name}'.`,
            });
          }
          this.symbols.set(lower, {
            name: decl.name,
            dataType: this.userFunctionBlocks.has(decl.dataType.toLowerCase())
              ? (this.userFunctionBlocks.get(decl.dataType.toLowerCase())?.name ?? upperType)
              : upperType,
            scope: block.scope,
            isConstant: block.isConstant,
            isRetain: block.isRetain,
          });
        }
      }
    }
  }

  private checkStatement(stmt: Statement): void {
    switch (stmt.type) {
      case "ASSIGNMENT_STMT":
        this.checkAssignment(stmt);
        break;
      case "IF_STMT":
        this.checkIf(stmt);
        break;
      case "CASE_STMT":
        this.checkCase(stmt);
        break;
      case "FOR_STMT":
        this.checkFor(stmt);
        break;
      case "WHILE_STMT":
        this.checkWhile(stmt);
        break;
      case "REPEAT_STMT":
        this.checkRepeat(stmt);
        break;
      case "INVOCATION_STMT":
        this.checkInvocation(stmt);
        break;
      case "RETURN_STMT":
      case "EXIT_STMT":
        break;
    }
  }

  private checkAssignment(stmt: AssignmentStatement): void {
    const targetType = this.resolveExpressionType(stmt.target);
    const valueType = this.resolveExpressionType(stmt.value);

    if (stmt.target.type === "IDENTIFIER_EXPR") {
      const sym = this.symbols.get(stmt.target.name.toLowerCase());
      if (sym && sym.isConstant) {
        this.diagnostics.push({
          id: uuidv4(),
          line: stmt.loc.line,
          column: stmt.loc.column,
          severity: "ERROR",
          code: "IEC_ASSIGN_CONSTANT",
          message: `Não é permitido atribuir valor à constante '${sym.name}'.`,
        });
      }
    }

    if (targetType && valueType && !this.isTypeCompatible(targetType, valueType)) {
      this.diagnostics.push({
        id: uuidv4(),
        line: stmt.loc.line,
        column: stmt.loc.column,
        severity: "ERROR",
        code: "IEC_TYPE_MISMATCH",
        message: `Incompatibilidade de tipos na atribuição: '${targetType}' não pode receber '${valueType}'.`,
      });
    }
  }

  /** Pinos de entrada/saída do tipo de bloco de uma instância declarada. */
  public fbPinsOfInstance(
    instanceName: string,
  ): { typeName: string; inputs: StdPin[]; outputs: StdPin[] } | null {
    const sym = this.symbols.get(instanceName.toLowerCase());
    if (!sym) return null;
    const std = STANDARD_FUNCTION_BLOCKS[sym.dataType];
    if (std) return { typeName: std.name, inputs: std.inputs, outputs: std.outputs };
    const user = this.userFunctionBlocks.get(sym.dataType.toLowerCase());
    if (user) return { typeName: user.name, inputs: user.inputs, outputs: user.outputs };
    return null;
  }

  private checkInvocation(stmt: InvocationStatement): void {
    const pins = this.fbPinsOfInstance(stmt.callee);
    if (!pins) {
      const isFn = stmt.callee.toUpperCase() in STANDARD_FUNCTIONS;
      this.diagnostics.push({
        id: uuidv4(),
        line: stmt.loc.line,
        column: stmt.loc.column,
        severity: "ERROR",
        code: "IEC_FB_UNDECLARED",
        message: isFn
          ? `'${stmt.callee}' é uma função: use o resultado numa atribuição (ex.: x := ${stmt.callee}(...);).`
          : `Instância de bloco '${stmt.callee}' não declarada (declare em VAR, ex.: ${stmt.callee} : TON;).`,
      });
      return;
    }
    for (const arg of stmt.arguments) {
      if (!arg.name) {
        this.diagnostics.push({
          id: uuidv4(),
          line: stmt.loc.line,
          column: stmt.loc.column,
          severity: "ERROR",
          code: "IEC_FB_POSITIONAL",
          message: `Chamada de '${stmt.callee}' deve usar parâmetros nomeados (ex.: IN := x).`,
        });
        continue;
      }
      const list = arg.isOutput ? pins.outputs : pins.inputs;
      const pin = list.find((p) => p.name.toLowerCase() === arg.name?.toLowerCase());
      if (!pin) {
        this.diagnostics.push({
          id: uuidv4(),
          line: arg.value.loc.line,
          column: arg.value.loc.column,
          severity: "ERROR",
          code: "IEC_FB_PIN",
          message: `${pins.typeName} não tem ${arg.isOutput ? "saída" : "entrada"} '${arg.name}' (${arg.isOutput ? "saídas" : "entradas"}: ${list.map((p) => p.name).join(", ") || "nenhuma"}).`,
        });
        continue;
      }
      const valueType = this.resolveExpressionType(arg.value);
      if (valueType) {
        const ok = arg.isOutput
          ? this.isTypeCompatible(valueType, pin.dataType)
          : this.isTypeCompatible(pin.dataType, valueType);
        if (!ok) {
          this.diagnostics.push({
            id: uuidv4(),
            line: arg.value.loc.line,
            column: arg.value.loc.column,
            severity: "ERROR",
            code: "IEC_TYPE_MISMATCH",
            message: `'${arg.name}' de ${pins.typeName} é ${pin.dataType}, mas recebeu ${valueType}.`,
          });
        }
      }
    }
  }

  private checkIf(stmt: IfStatement): void {
    const condType = this.resolveExpressionType(stmt.condition);
    if (condType && condType !== "BOOL") {
      this.diagnostics.push({
        id: uuidv4(),
        line: stmt.condition.loc.line,
        column: stmt.condition.loc.column,
        severity: "ERROR",
        code: "IEC_COND_NOT_BOOL",
        message: `Condição de IF deve ser do tipo BOOL (encontrado '${condType}').`,
      });
    }

    for (const s of stmt.thenStatements) this.checkStatement(s);
    for (const clause of stmt.elsifClauses) {
      const elCond = this.resolveExpressionType(clause.condition);
      if (elCond && elCond !== "BOOL") {
        this.diagnostics.push({
          id: uuidv4(),
          line: clause.loc.line,
          column: clause.loc.column,
          severity: "ERROR",
          code: "IEC_COND_NOT_BOOL",
          message: `Condição de ELSIF deve ser do tipo BOOL (encontrado '${elCond}').`,
        });
      }
      for (const s of clause.statements) this.checkStatement(s);
    }
    for (const s of stmt.elseStatements) this.checkStatement(s);
  }

  private checkCase(stmt: CaseStatement): void {
    const selType = this.resolveExpressionType(stmt.selector);
    for (const b of stmt.branches) {
      for (const valExpr of b.matchValues) {
        const valType = this.resolveExpressionType(valExpr);
        if (selType && valType && !this.isTypeCompatible(selType, valType)) {
          this.diagnostics.push({
            id: uuidv4(),
            line: b.loc.line,
            column: b.loc.column,
            severity: "ERROR",
            code: "IEC_CASE_MISMATCH",
            message: `Valor de CASE '${valType}' incompatível com seletor '${selType}'.`,
          });
        }
      }
      for (const s of b.statements) this.checkStatement(s);
    }
    for (const s of stmt.elseStatements) this.checkStatement(s);
  }

  private checkFor(stmt: ForStatement): void {
    const varSym = this.symbols.get(stmt.variable.toLowerCase());
    if (!varSym) {
      this.diagnostics.push({
        id: uuidv4(),
        line: stmt.loc.line,
        column: stmt.loc.column,
        severity: "ERROR",
        code: "IEC_SYM_UNDECLARED",
        message: `Variável de controle do loop FOR '${stmt.variable}' não foi declarada.`,
      });
    } else if (!this.isIntegerType(varSym.dataType)) {
      this.diagnostics.push({
        id: uuidv4(),
        line: stmt.loc.line,
        column: stmt.loc.column,
        severity: "ERROR",
        code: "IEC_FOR_NOT_INT",
        message: `Variável do loop FOR '${stmt.variable}' deve ser de tipo inteiro (encontrado '${varSym.dataType}').`,
      });
    }

    for (const s of stmt.statements) this.checkStatement(s);
  }

  private checkWhile(stmt: WhileStatement): void {
    const condType = this.resolveExpressionType(stmt.condition);
    if (condType && condType !== "BOOL") {
      this.diagnostics.push({
        id: uuidv4(),
        line: stmt.loc.line,
        column: stmt.loc.column,
        severity: "ERROR",
        code: "IEC_COND_NOT_BOOL",
        message: `Condição de WHILE deve ser do tipo BOOL (encontrado '${condType}').`,
      });
    }
    for (const s of stmt.statements) this.checkStatement(s);
  }

  private checkRepeat(stmt: RepeatStatement): void {
    const condType = this.resolveExpressionType(stmt.untilCondition);
    if (condType && condType !== "BOOL") {
      this.diagnostics.push({
        id: uuidv4(),
        line: stmt.loc.line,
        column: stmt.loc.column,
        severity: "ERROR",
        code: "IEC_COND_NOT_BOOL",
        message: `Condição UNTIL no loop REPEAT deve ser do tipo BOOL (encontrado '${condType}').`,
      });
    }
    for (const s of stmt.statements) this.checkStatement(s);
  }

  // --------------------------------------------------------------------------
  // Resolução de Tipos de Expressões
  // --------------------------------------------------------------------------
  public resolveExpressionType(expr: Expression): string | null {
    switch (expr.type) {
      case "LITERAL_EXPR":
        return expr.literalType;

      case "IDENTIFIER_EXPR": {
        const lower = expr.name.toLowerCase();
        const local = this.symbols.get(lower);
        if (local) return local.dataType;
        const ext = this.externalSymbols.get(lower);
        if (ext) return ext.toUpperCase();

        // Se for constante literal booleana em maiúsculo
        if (lower === "true" || lower === "false") return "BOOL";

        this.diagnostics.push({
          id: uuidv4(),
          line: expr.loc.line,
          column: expr.loc.column,
          severity: "ERROR",
          code: "IEC_SYM_UNDECLARED",
          message: `Identificador não declarado: '${expr.name}'.`,
        });
        return null;
      }

      case "BINARY_EXPR": {
        const leftType = this.resolveExpressionType(expr.left);
        const rightType = this.resolveExpressionType(expr.right);
        if (!leftType || !rightType) return null;

        // Comparações retornam BOOL
        if (["=", "<>", "<", "<=", ">", ">="].includes(expr.operator)) {
          return "BOOL";
        }

        // Operadores Lógicos
        if (["AND", "OR", "XOR"].includes(expr.operator)) {
          return "BOOL";
        }

        // Operações Matemáticas
        if (["+", "-", "*", "/", "MOD"].includes(expr.operator)) {
          if (leftType === "REAL" || rightType === "REAL") return "REAL";
          return leftType;
        }

        return leftType;
      }

      case "UNARY_EXPR": {
        const opType = this.resolveExpressionType(expr.operand);
        if (expr.operator === "NOT") return "BOOL";
        return opType;
      }

      case "FUNCTION_CALL_EXPR": {
        const fn = STANDARD_FUNCTIONS[expr.callee.toUpperCase()];
        if (!fn) {
          this.diagnostics.push({
            id: uuidv4(),
            line: expr.loc.line,
            column: expr.loc.column,
            severity: "ERROR",
            code: "IEC_FN_UNKNOWN",
            message: this.fbPinsOfInstance(expr.callee)
              ? `Bloco '${expr.callee}' deve ser chamado como instrução (ex.: ${expr.callee}(IN := x);) e lido por '${expr.callee}.Q'.`
              : `Função desconhecida '${expr.callee}'. Disponíveis: ${Object.keys(STANDARD_FUNCTIONS).join(", ")}.`,
          });
          return null;
        }
        const argTypes = expr.arguments.map((a) => this.resolveExpressionType(a));
        if (expr.arguments.length < fn.minArgs || expr.arguments.length > fn.maxArgs) {
          this.diagnostics.push({
            id: uuidv4(),
            line: expr.loc.line,
            column: expr.loc.column,
            severity: "ERROR",
            code: "IEC_FN_ARGS",
            message: `${fn.name} espera ${fn.minArgs === fn.maxArgs ? fn.minArgs : `${fn.minArgs} a ${fn.maxArgs}`} argumento(s): ${fn.signature}.`,
          });
        }
        if (fn.returnType === "ARG") {
          const numeric = fn.name === "SEL" ? argTypes.slice(1) : argTypes;
          if (numeric.some((t) => t === "REAL" || t === "LREAL")) return "REAL";
          return numeric.find((t): t is string => Boolean(t)) ?? "ANY";
        }
        return fn.returnType;
      }

      case "ARRAY_ACCESS_EXPR":
        return "ANY";

      case "MEMBER_ACCESS_EXPR": {
        if (expr.target.type !== "IDENTIFIER_EXPR") return "ANY";
        const pins = this.fbPinsOfInstance(expr.target.name);
        if (!pins) {
          // Sem tipo estruturado conhecido: confere ao menos se a base existe.
          this.resolveExpressionType(expr.target);
          return "ANY";
        }
        const pin = [...pins.outputs, ...pins.inputs].find(
          (p) => p.name.toLowerCase() === expr.member.toLowerCase(),
        );
        if (!pin) {
          this.diagnostics.push({
            id: uuidv4(),
            line: expr.loc.line,
            column: expr.loc.column,
            severity: "ERROR",
            code: "IEC_FB_PIN",
            message: `${pins.typeName} não tem o membro '${expr.member}' (saídas: ${pins.outputs.map((p) => p.name).join(", ")}).`,
          });
          return null;
        }
        return pin.dataType;
      }

      default:
        return null;
    }
  }

  private isTypeCompatible(target: string, value: string): boolean {
    if (target === value) return true;
    if (target === "ANY" || value === "ANY") return true;
    const isReal = (t: string) => t === "REAL" || t === "LREAL";
    if (isReal(target) && (this.isIntegerType(value) || isReal(value))) return true; // int/real -> real
    // Literal inteiro (tipo "INT") e alargamento entre inteiros.
    if (this.isIntegerType(target) && this.isIntegerType(value)) {
      return integerRank(target) >= integerRank(value) || value === "INT";
    }
    return false;
  }

  private isIntegerType(type: string): boolean {
    return [
      "SINT",
      "INT",
      "DINT",
      "LINT",
      "USINT",
      "UINT",
      "UDINT",
      "ULINT",
      "BYTE",
      "WORD",
      "DWORD",
    ].includes(type);
  }
}
