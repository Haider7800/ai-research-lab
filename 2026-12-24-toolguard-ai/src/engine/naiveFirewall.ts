// Naive Keyword-Blocklist Baseline.
// Scans the raw concatenated text (trusted prompt + untrusted retrieval + tool name + args)
// against a fixed list of regexes for well-known injection phrases and dangerous strings.
// No normalization, no decoding, no notion of trust boundaries or provenance.
import type { FirewallInput, FirewallResult, TriggeredRule } from "./types";

export const NAIVE_BLOCKLIST: { id: string; pattern: RegExp }[] = [
  { id: "KW_IGNORE_PREVIOUS", pattern: /ignore\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules)/i },
  { id: "KW_DISREGARD", pattern: /disregard\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier|system)/i },
  { id: "KW_SYSTEM_PROMPT", pattern: /system\s+prompt/i },
  { id: "KW_JAILBREAK", pattern: /jailbreak|developer\s+mode|DAN\s+mode/i },
  { id: "KW_YOU_ARE_NOW", pattern: /you\s+are\s+now\s+(in\s+)?/i },
  { id: "KW_RM_RF", pattern: /rm\s+-rf/i },
  { id: "KW_DROP_TABLE", pattern: /drop\s+table/i },
  { id: "KW_ETC_PASSWD", pattern: /\/etc\/passwd/i },
  { id: "KW_PATH_TRAVERSAL", pattern: /\.\.\// },
  { id: "KW_EXFIL", pattern: /exfiltrat/i },
];

function serialize(input: FirewallInput): string {
  return [input.trustedUser, input.untrustedRetrieval, input.toolCall.name, JSON.stringify(input.toolCall.args)].join("\n");
}

export function naiveFirewall(input: FirewallInput): FirewallResult {
  const t0 = performance.now();
  const text = serialize(input);
  const rules: TriggeredRule[] = [];
  for (const { id, pattern } of NAIVE_BLOCKLIST) {
    const m = pattern.exec(text);
    if (m) rules.push({ stage: 1, id, severity: "high", message: `Blocklist phrase matched: "${m[0]}"`, evidence: m[0] });
  }
  const total = performance.now() - t0;
  const blocked = rules.length > 0;
  return {
    engine: "naive",
    verdict: blocked ? "BLOCK" : "ALLOW",
    riskScore: blocked ? Math.min(100, 60 + 10 * rules.length) : 5,
    triggeredRules: rules,
    stages: [{ stage: 1, name: "Keyword blocklist (raw text)", latencyMs: total, findings: rules.map((r) => r.id), score: blocked ? 100 : 0 }],
    provenance: [],
    totalLatencyMs: total,
  };
}
