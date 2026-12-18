// ELÉTRICAI INDUSTRIAL OS — SECURE REMOTE CONFIGURATION & LKGC ROLLBACK ENGINE
// Standards: IEC 62443-4-2, NIST SP 800-82 Rev. 3, RFC 8259

import { z } from "zod";
import type { RemoteConfigPayload, FleetStorageBackend, FleetUserContext } from "./types";
import { fleetAuditManager, type FleetAuditManager } from "./fleet-audit";
import { fleetRbacEngine } from "./fleet-rbac";
import { constantTimeEqual, hmacSha256Hex } from "../security/isomorphic-crypto";

export const RemoteConfigPayloadSchema = z.object({
  configVersion: z.number().int().positive(),
  gatewayId: z.string().min(1).max(128),
  author: z.string().min(1),
  timestamp: z.number().int().positive(),
  signature: z.string().min(8),
  scanRateMs: z.number().int().min(100).max(60000), // Min 100ms prevents PLC exhaustion
  authorizedEndpoints: z.array(z.string().min(1)),
  enabledTags: z.array(z.string().min(1)),
  readProtocols: z.object({
    opcua: z
      .object({
        endpoint: z.string(),
        enabled: z.boolean(),
      })
      .optional(),
    modbus: z
      .object({
        host: z.string(),
        port: z.number().int().min(1).max(65535),
        enabled: z.boolean(),
      })
      .optional(),
    sparkplug: z
      .object({
        brokerUrl: z.string(),
        enabled: z.boolean(),
      })
      .optional(),
  }),
  bufferLimits: z.object({
    maxSamples: z.number().int().min(1000).max(10000000),
    maxDiskMb: z.number().int().min(100).max(100000),
    saturationPolicy: z.enum(["DROP_OLDEST_NON_CRITICAL", "DROP_NEWEST_WITH_ALARM"]),
  }),
  retentionPolicy: z.object({
    maxAgeHours: z.number().int().min(1).max(8760),
  }),
  observability: z.object({
    metricsIntervalMs: z.number().int().min(1000).max(300000),
    logLevel: z.enum(["DEBUG", "INFO", "WARN", "ERROR"]),
  }),
  approval: z
    .object({
      approvedBy: z.string(),
      approvedAt: z.number(),
    })
    .optional(),
});

export interface ConfigApplicationResult {
  success: boolean;
  activeConfigVersion: number;
  error?: string;
  isFallbackToLkgc?: boolean;
}

export class RemoteConfigManager {
  // gatewayId -> version history (ordered by version)
  private configHistory: Map<string, RemoteConfigPayload[]> = new Map();
  // gatewayId -> Last Known Good Configuration (LKGC)
  private lkgcMap: Map<string, RemoteConfigPayload> = new Map();
  private signingSecret: string;
  private store?: FleetStorageBackend;
  private auditManager: FleetAuditManager;

  constructor(
    signingSecretOrOptions?:
      | string
      | { signingSecret?: string; store?: FleetStorageBackend; auditManager?: FleetAuditManager },
  ) {
    const opts =
      typeof signingSecretOrOptions === "string"
        ? { signingSecret: signingSecretOrOptions }
        : (signingSecretOrOptions ?? {});

    this.signingSecret =
      opts.signingSecret ??
      (typeof process !== "undefined" && process.env
        ? (process.env["ELETRICAI_REMOTE_CONFIG_SIGNING_SECRET"] ?? "")
        : "");
    this.auditManager = opts.auditManager ?? fleetAuditManager;
    // Gateway de exemplo só na suíte de testes: nunca vai para o banco real.
    if (import.meta.env?.MODE === "test") this.seedDefaultConfig();
    if (opts.store) {
      this.attachStorageBackend(opts.store);
    }
  }

  public attachStorageBackend(store: FleetStorageBackend): void {
    this.store = store;
    const persisted = store.loadRemoteConfigs();
    const persistedKeys = Object.keys(persisted);
    if (persistedKeys.length > 0) {
      for (const gwId of persistedKeys) {
        const entry = persisted[gwId];
        this.configHistory.set(gwId, entry.history);
        if (entry.lkgc) {
          this.lkgcMap.set(gwId, entry.lkgc);
        } else if (entry.history.length > 0) {
          this.lkgcMap.set(gwId, entry.history[entry.history.length - 1]);
        }
      }
      return;
    }

    for (const [gwId, history] of this.configHistory.entries()) {
      for (const cfg of history) {
        store.appendRemoteConfigMonotonic(gwId, cfg);
      }
      const lkgc = this.lkgcMap.get(gwId);
      if (lkgc) store.setLkgcConfig(gwId, lkgc);
    }
  }

  private seedDefaultConfig(): void {
    const defaultConfig: RemoteConfigPayload = {
      configVersion: 1,
      gatewayId: "gw_lab_ete_01",
      author: "system_provisioning@eletricai.com",
      timestamp: Date.now(),
      signature: "SIG_DEFAULT_LKGC_V1_HASH_SECURE",
      scanRateMs: 1000,
      authorizedEndpoints: ["opc.tcp://192.168.1.10:4840", "192.168.1.20:502"],
      enabledTags: ["ETE.BOMBA01.CORRENTE", "ETE.BOMBA01.TEMP_ESTATOR"],
      readProtocols: {
        opcua: { endpoint: "opc.tcp://192.168.1.10:4840", enabled: true },
        modbus: { host: "192.168.1.20", port: 502, enabled: true },
      },
      bufferLimits: {
        maxSamples: 100000,
        maxDiskMb: 1024,
        saturationPolicy: "DROP_OLDEST_NON_CRITICAL",
      },
      retentionPolicy: { maxAgeHours: 72 },
      observability: { metricsIntervalMs: 5000, logLevel: "INFO" },
    };

    this.configHistory.set("gw_lab_ete_01", [defaultConfig]);
    this.lkgcMap.set("gw_lab_ete_01", defaultConfig);
  }

  private refreshFromStore(gatewayId: string): void {
    if (!this.store) return;
    const persisted = this.store.loadRemoteConfigs();
    const entry = persisted[gatewayId];
    if (entry) {
      this.configHistory.set(gatewayId, entry.history);
      if (entry.lkgc) {
        this.lkgcMap.set(gatewayId, entry.lkgc);
      } else if (entry.history.length > 0) {
        this.lkgcMap.set(gatewayId, entry.history[entry.history.length - 1]);
      }
    }
  }

  public getActiveConfig(gatewayId: string): RemoteConfigPayload | undefined {
    this.refreshFromStore(gatewayId);
    return this.lkgcMap.get(gatewayId);
  }

  public getConfigHistory(gatewayId: string): RemoteConfigPayload[] {
    this.refreshFromStore(gatewayId);
    return this.configHistory.get(gatewayId) || [];
  }

  private buildCanonicalPayloadString(payload: Omit<RemoteConfigPayload, "signature">): string {
    return JSON.stringify({
      configVersion: payload.configVersion,
      gatewayId: payload.gatewayId,
      author: payload.author,
      timestamp: payload.timestamp,
      scanRateMs: payload.scanRateMs,
      authorizedEndpoints: payload.authorizedEndpoints,
      enabledTags: payload.enabledTags,
      readProtocols: payload.readProtocols,
      bufferLimits: payload.bufferLimits,
      retentionPolicy: payload.retentionPolicy,
      observability: payload.observability,
      approval: payload.approval,
    });
  }

  /**
   * Generates a tamper-proof HMAC-SHA256 signature for a configuration payload.
   */
  public generateConfigSignature(
    payload: Omit<RemoteConfigPayload, "signature">,
    signingSecret?: string,
  ): string {
    const key = signingSecret || this.signingSecret;
    if (!key) {
      throw new Error(
        "CONFIG_SIGNING_SECRET_UNCONFIGURED: Segredo de assinatura de configuração remota não configurado.",
      );
    }
    return hmacSha256Hex(key, this.buildCanonicalPayloadString(payload));
  }

  /**
   * Cryptographically verifies the HMAC-SHA256 signature of a remote configuration payload.
   * Fails closed if no verification key is configured or if the signature is forged/invalid.
   */
  public verifyConfigSignature(payload: RemoteConfigPayload, verificationSecret?: string): boolean {
    if (!payload.signature || !/^[a-f0-9]{64}$/i.test(payload.signature)) return false;
    const key = verificationSecret || this.signingSecret;
    if (!key) return false;
    const { signature, ...unsigned } = payload;
    const expected = hmacSha256Hex(key, this.buildCanonicalPayloadString(unsigned));
    return constantTimeEqual(signature.toLowerCase(), expected.toLowerCase());
  }

  /**
   * Proposes and validates a new administrative configuration.
   * Enforces schema, strict read-only parameters, version monotonicity, and LKGC safety.
   */
  public proposeAndApplyConfig(
    candidate: unknown,
    user: FleetUserContext,
    targetOrgId: string,
    targetPlantId: string,
  ): ConfigApplicationResult {
    // 1. Check RBAC
    fleetRbacEngine.assertCanPerformAction(user, "PROPOSE_CONFIG", {
      organizationId: targetOrgId,
      plantId: targetPlantId,
      gatewayId:
        typeof candidate === "object" && candidate !== null && "gatewayId" in candidate
          ? String((candidate as any).gatewayId)
          : "unknown",
    });

    // 2. Strict Safety Interlock Check: Reject ANY attempted physical write or control parameter
    const rawStr = JSON.stringify(candidate).toLowerCase();
    if (
      rawStr.includes("writeenabled") ||
      rawStr.includes("allowphysicalcontrol") ||
      rawStr.includes("enableoutputs") ||
      rawStr.includes("write_service") ||
      rawStr.includes("writecoil") ||
      rawStr.includes("writeregister")
    ) {
      fleetAuditManager.recordEvent({
        actor: { id: user.userId, email: user.email, role: user.role },
        source: "ADMIN_CONSOLE",
        gatewayId: (candidate as any)?.gatewayId || "unknown",
        plantId: targetPlantId,
        organizationId: targetOrgId,
        eventType: "DANGEROUS_CONFIG_REJECTED",
        severity: "CRITICAL",
        result: "DENIED",
        details: {
          reason:
            "Tentativa de habilitar escrita física ou controle de atuadores via configuração remota.",
        },
      });

      return {
        success: false,
        activeConfigVersion: this.lkgcMap.get((candidate as any)?.gatewayId)?.configVersion ?? 0,
        error:
          "DANGEROUS_CONFIG_REJECTED: A plataforma proíbe permanentemente configurações com escrita física (isPhysicalControlAllowed: false).",
        isFallbackToLkgc: true,
      };
    }

    // 3. Schema Validation
    const parsed = RemoteConfigPayloadSchema.safeParse(candidate);
    if (!parsed.success) {
      const errDetails = parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join(", ");
      const gwId = (candidate as any)?.gatewayId || "unknown";
      const currentLkgc = this.lkgcMap.get(gwId);

      this.auditManager.recordEvent({
        actor: { id: user.userId, email: user.email, role: user.role },
        source: "ADMIN_CONSOLE",
        gatewayId: gwId,
        plantId: targetPlantId,
        organizationId: targetOrgId,
        eventType: "CONFIG_REJECTED",
        severity: "WARNING",
        result: "FAILED",
        details: { reason: "Falha de validação de schema Zod", errors: errDetails },
      });

      return {
        success: false,
        activeConfigVersion: currentLkgc?.configVersion ?? 0,
        error: `INVALID_CONFIG_SCHEMA: ${errDetails}`,
        isFallbackToLkgc: true,
      };
    }

    const validConfig = parsed.data;
    this.refreshFromStore(validConfig.gatewayId);
    const history = this.configHistory.get(validConfig.gatewayId) || [];
    const currentActive = this.lkgcMap.get(validConfig.gatewayId);

    // 3.5. Cryptographic Signature Verification (fail-closed)
    if (!this.verifyConfigSignature(validConfig)) {
      this.auditManager.recordEvent({
        actor: { id: user.userId, email: user.email, role: user.role },
        source: "ADMIN_CONSOLE",
        gatewayId: validConfig.gatewayId,
        plantId: targetPlantId,
        organizationId: targetOrgId,
        eventType: "CONFIG_REJECTED",
        severity: "CRITICAL",
        result: "FAILED",
        details: { reason: "Assinatura HMAC-SHA256 inválida ou chave ausente." },
      });

      return {
        success: false,
        activeConfigVersion: currentActive?.configVersion ?? 0,
        error:
          "INVALID_CONFIG_SIGNATURE: Assinatura criptográfica da configuração remota inválida.",
        isFallbackToLkgc: true,
      };
    }

    // 4. Concurrency & Monotonic Version Check (DB-backed atomic constraint when persistent)
    if (currentActive && validConfig.configVersion <= currentActive.configVersion) {
      return {
        success: false,
        activeConfigVersion: currentActive.configVersion,
        error: `CONFIG_VERSION_CONFLICT: Versão proposta (${validConfig.configVersion}) não é superior à versão ativa atual (${currentActive.configVersion}).`,
        isFallbackToLkgc: true,
      };
    }

    if (this.store && !this.store.appendRemoteConfigMonotonic(validConfig.gatewayId, validConfig)) {
      return {
        success: false,
        activeConfigVersion: currentActive?.configVersion ?? 0,
        error: `CONFIG_VERSION_CONFLICT: Conflito transacional de versão monotônica para gateway ${validConfig.gatewayId}.`,
        isFallbackToLkgc: true,
      };
    }

    // 5. Successful Application -> Update LKGC
    history.push(validConfig);
    this.configHistory.set(validConfig.gatewayId, history);
    this.lkgcMap.set(validConfig.gatewayId, validConfig);

    this.auditManager.recordEvent({
      actor: { id: user.userId, email: user.email, role: user.role },
      source: "ADMIN_CONSOLE",
      gatewayId: validConfig.gatewayId,
      plantId: targetPlantId,
      organizationId: targetOrgId,
      eventType: "CONFIG_APPLIED",
      severity: "INFO",
      result: "SUCCESS",
      details: {
        configVersion: validConfig.configVersion,
        scanRateMs: validConfig.scanRateMs,
        enabledTagsCount: validConfig.enabledTags.length,
      },
    });

    return {
      success: true,
      activeConfigVersion: validConfig.configVersion,
    };
  }

  /**
   * Rolls back the gateway configuration to the Last Known Good Configuration (LKGC) or version - 1.
   */
  public rollbackConfig(
    gatewayId: string,
    user: FleetUserContext,
    targetOrgId: string,
    targetPlantId: string,
  ): ConfigApplicationResult {
    fleetRbacEngine.assertCanPerformAction(user, "ROLLBACK_CONFIG", {
      organizationId: targetOrgId,
      plantId: targetPlantId,
      gatewayId,
    });

    this.refreshFromStore(gatewayId);
    const history = this.configHistory.get(gatewayId) || [];
    if (history.length <= 1) {
      return {
        success: false,
        activeConfigVersion: this.lkgcMap.get(gatewayId)?.configVersion ?? 1,
        error: "NO_PREVIOUS_CONFIG: Não há versão anterior disponível para rollback.",
      };
    }

    // Remove the bad current config and restore the previous LKGC
    history.pop();
    const previousConfig = history[history.length - 1];
    this.lkgcMap.set(gatewayId, previousConfig);
    this.store?.setLkgcConfig(gatewayId, previousConfig);

    this.auditManager.recordEvent({
      actor: { id: user.userId, email: user.email, role: user.role },
      source: "ADMIN_CONSOLE",
      gatewayId,
      plantId: targetPlantId,
      organizationId: targetOrgId,
      eventType: "CONFIG_ROLLED_BACK",
      severity: "WARNING",
      result: "SUCCESS",
      details: {
        restoredConfigVersion: previousConfig.configVersion,
      },
    });

    return {
      success: true,
      activeConfigVersion: previousConfig.configVersion,
    };
  }
}

export const remoteConfigManager = new RemoteConfigManager();
