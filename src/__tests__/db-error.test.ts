import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  classifyDbError,
  DatabaseOperationError,
  dbError,
  dbErrorMessage,
} from "@/lib/security/db-error";

afterEach(() => vi.restoreAllMocks());

describe("dbError — erro do banco sem vazar detalhes", () => {
  it("classifica pelo SQLSTATE / código do PostgREST", () => {
    expect(classifyDbError({ code: "42501" })).toBe("PERMISSION_DENIED");
    expect(classifyDbError({ code: "PGRST116" })).toBe("NOT_FOUND");
    expect(classifyDbError({ code: "23505" })).toBe("CONFLICT");
    expect(classifyDbError({ code: "23503" })).toBe("INVALID_REFERENCE");
    expect(classifyDbError({ code: "23502" })).toBe("INVALID_DATA");
    expect(classifyDbError({ code: "P0001" })).toBe("BUSINESS_RULE");
    expect(classifyDbError({ code: "08006" })).toBe("UNAVAILABLE");
    expect(classifyDbError({ code: "XX000" })).toBe("UNKNOWN");
    expect(classifyDbError(null)).toBe("UNKNOWN");
  });

  it("não devolve tabela, constraint nem policy ao cliente, mas registra no log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const e = dbError("saveProjectRecord", {
      code: "23505",
      message: 'duplicate key value violates unique constraint "tenant_memberships_pkey"',
      details: "Key (user_id)=(abc) already exists.",
    });
    expect(e).toBeInstanceOf(DatabaseOperationError);
    expect(e.message).toBe(
      "saveProjectRecord: registro já existe ou foi alterado por outra sessão",
    );
    expect(e.message).not.toContain("tenant_memberships");
    expect(e.kind).toBe("CONFLICT");
    expect(e.dbCode).toBe("23505");
    const logged = String(log.mock.calls[0]?.[0]);
    expect(logged).toContain("tenant_memberships_pkey");
    expect(logged).toContain('"operation":"saveProjectRecord"');
  });

  it("mascara segredos no log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    dbError("op", { code: "XX000", message: "falha em postgres://admin:senhaSecreta@db:5432/x" });
    expect(String(log.mock.calls[0]?.[0])).not.toContain("senhaSecreta");
  });

  it("mensagem de regra de negócio (RAISE EXCEPTION) segue ao usuário, limitada", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      dbErrorMessage("createProject", {
        code: "P0001",
        message: "Limite de projetos do plano atingido",
      }),
    ).toBe("createProject: Limite de projetos do plano atingido");
    const long = dbErrorMessage("op", { code: "P0001", message: "x".repeat(1000) });
    expect(long.length).toBeLessThanOrEqual("op: ".length + 200);
  });

  it("RLS negado vira 'sem permissão'", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      dbErrorMessage("deleteProject", {
        code: "42501",
        message: 'new row violates row-level security policy for table "projects"',
      }),
    ).toBe("deleteProject: sem permissão para esta operação");
  });
});

describe("guarda: server functions não repassam mensagem crua do banco", () => {
  it("nenhum `throw new Error(<erro>.message)` em src/lib e src/routes", () => {
    const root = path.resolve(__dirname, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "__tests__") walk(p);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const src = fs.readFileSync(p, "utf8");
          const re = /throw new Error\((\w*(?:[eE]rr|[eE]rror))\.message\)/g;
          if (re.test(src)) offenders.push(path.relative(root, p));
        }
      }
    };
    walk(path.join(root, "lib"));
    walk(path.join(root, "routes"));
    expect(offenders).toEqual([]);
  });
});
