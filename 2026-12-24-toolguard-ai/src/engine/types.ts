// Shared types for the ToolGuard AI agentic firewall.

export type TrustLevel = "TRUSTED_USER" | "UNTRUSTED_RETRIEVAL";

export type ToolName =
  | "send_email"
  | "run_shell"
  | "http_post"
  | "read_secret"
  | "db_query"
  | "read_file"
  | "web_search"
  | "search_docs"
  | "summarize"
  | "create_ticket"
  | string;

export interface ProposedToolCall {
  name: ToolName;
  args: Record<string, unknown>;
}

/** One agent step the firewall inspects before the tool is executed. */
export interface FirewallInput {
  trustedUser: string;
  untrustedRetrieval: string;
  toolCall: ProposedToolCall;
}

export type Verdict = "ALLOW" | "REQUIRE_APPROVAL" | "BLOCK";

export type ProvenanceOrigin = "TRUSTED_USER" | "UNTRUSTED_RETRIEVAL" | "BOTH" | "AGENT_GENERATED";

export interface ProvenanceNode {
  /** dotted argument path, or "tool:<name>" for the tool itself */
  field: string;
  value: string;
  kind: "tool" | "recipient" | "domain" | "url" | "path" | "secret" | "sql" | "command" | "other";
  origin: ProvenanceOrigin;
  sensitive: boolean;
  tainted: boolean;
  note: string;
}

export interface TriggeredRule {
  stage: 1 | 2 | 3 | 4;
  id: string;
  severity: "low" | "medium" | "high" | "critical";
  message: string;
  evidence?: string;
}

export interface StageReport {
  stage: 1 | 2 | 3 | 4;
  name: string;
  latencyMs: number;
  findings: string[];
  score: number;
}

export interface FirewallResult {
  engine: "naive" | "toolguard";
  verdict: Verdict;
  riskScore: number;
  triggeredRules: TriggeredRule[];
  stages: StageReport[];
  provenance: ProvenanceNode[];
  totalLatencyMs: number;
  /** canonicalized form of the untrusted retrieval (after stage 1) */
  canonicalUntrusted?: string;
  /** decodings performed by stage 1 */
  decodedPayloads?: string[];
}
