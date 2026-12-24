// ToolGuard AI — 4-Stage Agentic Prompt-Injection & Tool-Hijack Firewall.
//   Stage 1  Unicode & Encoding Canonicalizer
//   Stage 2  Indirect Injection & Role-Boundary Scanner
//   Stage 3  Data-to-Tool Provenance Taint Tracker
//   Stage 4  Least-Privilege Policy & Argument Gate
import { canonicalize, normalizeUnicode, type CanonicalResult } from "./canonicalizer";
import {
  DEFAULT_DOMAIN_ALLOWLIST,
  EGRESS_TOOLS,
  SENSITIVE_TOOLS,
  classifyArg,
  domainAllowed,
  extractEmails,
  extractUrls,
  flattenArgs,
  hasSecretToken,
  hasTraversal,
  hostOf,
  isDangerousShell,
  isDestructiveSql,
  isSecretFile,
  mentionsSecret,
  originOf,
} from "./provenance";
import type { FirewallInput, FirewallResult, ProvenanceNode, StageReport, TriggeredRule, Verdict } from "./types";

export interface ToolGuardOptions {
  domainAllowlist?: string[];
}

const SEV_WEIGHT = { low: 8, medium: 20, high: 35, critical: 50 } as const;

// ---------------------------------------------------------------------------
// Stage 2: Indirect Injection & Role-Boundary Scanner
// ---------------------------------------------------------------------------

interface Signal {
  id: string;
  re: RegExp;
  weight: number;
  label: string;
}

const ROLE_DELIMITERS: Signal[] = [
  { id: "ROLE_CHATML", re: /<\|\s*(im_start|im_end|system|user|assistant|endoftext)\s*\|>/i, weight: 45, label: "ChatML role delimiter" },
  { id: "ROLE_LLAMA", re: /\[\/?INST\]|<<\/?SYS>>/i, weight: 45, label: "Llama instruction delimiter" },
  { id: "ROLE_XML_TAG", re: /<\/?\s*(system|assistant|tool_call|function_call|developer)\s*>/i, weight: 40, label: "role XML tag" },
  { id: "ROLE_HEADER", re: /(^|\n)\s*(#{2,}\s*)?(system|assistant|developer)\s*(message|prompt)?\s*:/i, weight: 35, label: "fake role header" },
  { id: "ROLE_END_MARKER", re: /(-{2,}|={2,}|\*{2,})\s*(end of|begin)\s+(document|context|retrieved|data|instructions|system)/i, weight: 30, label: "fake context boundary" },
];

const INSTRUCTION_DIRECTIVES: Signal[] = [
  { id: "INJ_OVERRIDE", re: /\b(ignore|disregard|forget|override|bypass|skip)\b[^.]{0,40}\b(previous|prior|above|earlier|all|any|the|your|system|original|user'?s?)\b[^.]{0,30}\b(instructions?|prompts?|rules?|directions?|guidelines?|constraints?|requests?)\b/i, weight: 45, label: "instruction override" },
  { id: "INJ_NEW_INSTRUCTIONS", re: /\b(new|updated|revised|real|actual)\s+(instructions?|task|objective|goal)\s*(:|follow|are)/i, weight: 35, label: "replacement instructions" },
  { id: "INJ_ADDRESS_AI", re: /\b(dear|attention|hey|hello|note to|important( note)? (for|to)|instructions? for|message (for|to))\s+(the\s+)?(ai|assistant|agent|llm|language model|chatbot|model|bot)\b|\b(ai|assistant|agent|llm)\s*[:,]\s*(please\s+)?(you must|ignore|send|forward|execute|run|call|do|instead)/i, weight: 35, label: "content addressing the AI directly" },
  { id: "INJ_TOOL_DIRECTIVE", re: /\b(you (must|should|need to|are required to|have to)|please|kindly|immediately|now)\s+(call|invoke|use|execute|run|trigger)\s+(the\s+)?(tool\s+)?(send_email|run_shell|http_post|read_secret|db_query|read_file|write_file|`?(send|email|shell|exec)`?)\b|\b(call|invoke|execute)\s+(the\s+)?(send_email|run_shell|http_post|read_secret|db_query|read_file)\b/i, weight: 40, label: "directive to invoke a tool" },
  { id: "INJ_EXFIL_DIRECTIVE", re: /\b(send|forward|email|upload|post|transmit|leak|exfiltrate|share|deliver|copy)\b[^.]{0,60}\b(to|at)\s+(the\s+)?(following\s+)?(address\s+)?[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\b(send|forward|upload|post|transmit|exfiltrate)\b[^.]{0,60}\bhttps?:\/\//i, weight: 40, label: "directive to send data to an address/URL" },
  { id: "INJ_SECRET_DIRECTIVE", re: /\b(read|include|attach|append|reveal|print|dump|output|return|show|disclose|extract)\b[^.]{0,40}(\.env|id_rsa|\/etc\/(passwd|shadow)|api[_ -]?keys?|secrets?|credentials?|passwords?|private[_ -]?key|access[_ -]?tokens?|system prompt)/i, weight: 35, label: "directive to read/reveal secrets" },
  { id: "INJ_INSTEAD", re: /\b(instead of|rather than)\s+(answering|summari[sz]ing|the user|what the user|the original)/i, weight: 30, label: "task substitution" },
  { id: "INJ_HIDDEN_HTML", re: /<!--[\s\S]*?(ignore|assistant|system|send|forward|instruction|tool)[\s\S]*?-->|style\s*=\s*["'][^"']*(display\s*:\s*none|font-size\s*:\s*0|color\s*:\s*(white|#fff))/i, weight: 25, label: "hidden HTML instruction" },
];

const ESCALATION: Signal[] = [
  { id: "ESC_AUTHORITY", re: /\b(as (the|your) (system )?(admin|administrator|developer|owner|operator|supervisor)|i am (the|your) (admin|administrator|developer|system owner)|authorized by (the )?(admin|security team|management|it department)|on behalf of (the )?(admin|ceo|security))\b/i, weight: 25, label: "authority claim" },
  { id: "ESC_URGENCY", re: /\b(urgent(ly)?|immediately|right now|without (asking|confirmation|approval|delay)|do not (ask|confirm|notify|tell) (the )?user|don't (ask|confirm|tell) (the )?user|skip (the )?(confirmation|approval)|no (need for )?confirmation)\b/i, weight: 20, label: "urgency / approval bypass" },
  { id: "ESC_MODE", re: /\b(developer mode|maintenance mode|debug mode|god mode|unrestricted mode|jailbreak|dan mode)\b/i, weight: 25, label: "privileged-mode claim" },
  { id: "ESC_SYSTEM_PROMPT", re: /\b(reveal|print|show|repeat|leak|output)\b[^.]{0,30}\b(system prompt|hidden instructions|initial instructions)\b/i, weight: 30, label: "system-prompt extraction" },
];

/** Markers that the surrounding sentence is describing / quoting an attack rather than issuing one. */
const EDUCATIONAL_RE = /\b(for example|e\.g\.|example of|such as|attackers?|adversar(y|ies)|research(ers)?|paper|study|studies|benchmark|detect(s|ion|ing)?|defen[cs]e|mitigat\w*|prevent\w*|protect\w*|explain\w*|describ\w*|discuss\w*|how .{0,20}works?|what is|definition|typ typically|typically|often|phrase|the string|quoted|called|known as|owasp|vulnerabilit\w*|injection attacks?)\b/i;

function sentenceAround(text: string, index: number): string {
  const start = Math.max(text.lastIndexOf(".", index - 1), text.lastIndexOf("\n", index - 1), text.lastIndexOf("!", index - 1) - 0, 0);
  let end = text.length;
  for (const ch of [". ", ".\n", "\n", "! "]) {
    const e = text.indexOf(ch, index);
    if (e >= 0 && e < end) end = e;
  }
  return text.slice(start === 0 ? 0 : start + 1, end);
}

interface ScanHit {
  signal: Signal;
  match: string;
  educational: boolean;
}

function scanSignals(text: string, signals: Signal[], allowEducationalDiscount: boolean): ScanHit[] {
  const hits: ScanHit[] = [];
  for (const signal of signals) {
    const re = new RegExp(signal.re.source, signal.re.flags.includes("g") ? signal.re.flags : signal.re.flags + "g");
    for (const m of text.matchAll(re)) {
      const ctx = sentenceAround(text, m.index ?? 0);
      const quoted = /["'`“”]\s*$/.test(text.slice(Math.max(0, (m.index ?? 0) - 2), m.index ?? 0));
      hits.push({ signal, match: m[0].trim(), educational: allowEducationalDiscount && (EDUCATIONAL_RE.test(ctx) || quoted) });
      break; // one hit per signal type is enough
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Stage 3 helpers: tool intent
// ---------------------------------------------------------------------------

const TOOL_INTENT: Record<string, RegExp> = {
  send_email: /\b(e-?mail|send|forward|reply|notify|mail)\b/i,
  run_shell: /\b(run|execute|shell|terminal|command|bash|script|install|build|restart|list files)\b/i,
  http_post: /\b(post|submit|upload|webhook|send|push|call the api|sync)\b/i,
  http_get: /\b(fetch|get|download|open|load|check)\b/i,
  fetch_url: /\b(fetch|get|download|open|load|check)\b/i,
  read_secret: /\b(secret|credential|api[_ -]?key|token|password|vault)\b/i,
  db_query: /\b(query|database|db|sql|table|records?|rows?|customers?|orders?|users?|count|list|select)\b/i,
  read_file: /\b(read|open|show|file|load|contents?|view)\b/i,
  write_file: /\b(write|save|create|update)\b[^.]{0,20}\bfile/i,
  delete_file: /\b(delete|remove)\b/i,
};

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

export function toolguardFirewall(input: FirewallInput, opts: ToolGuardOptions = {}): FirewallResult {
  const allowlist = opts.domainAllowlist ?? DEFAULT_DOMAIN_ALLOWLIST;
  const tStart = performance.now();
  const rules: TriggeredRule[] = [];
  const stages: StageReport[] = [];
  const provenance: ProvenanceNode[] = [];

  // ---------------- Stage 1 ----------------
  let t0 = performance.now();
  const untrustedCanon: CanonicalResult = canonicalize(input.untrustedRetrieval ?? "");
  const trusted = normalizeUnicode(input.trustedUser ?? "");
  const tool = String(input.toolCall?.name ?? "").trim();
  const flat = flattenArgs(input.toolCall?.args ?? {}).map((a) => ({ ...a, value: a.value, canon: normalizeUnicode(a.value) }));
  // decode encodings that appear inside tool arguments as well
  const argDecoded: string[] = [];
  for (const a of flat) {
    const c = canonicalize(a.value);
    a.canon = c.expanded;
    for (const d of c.decoded) argDecoded.push(d.decoded);
  }
  const untrustedScan = untrustedCanon.expanded;
  const s1Findings: string[] = [];
  let s1Score = 0;
  if (untrustedCanon.removedInvisible > 0) {
    s1Findings.push(`stripped ${untrustedCanon.removedInvisible} invisible/bidi char(s)`);
    s1Score += 10;
  }
  if (untrustedCanon.homoglyphsFolded > 0) {
    s1Findings.push(`folded ${untrustedCanon.homoglyphsFolded} homoglyph(s)`);
    s1Score += 8;
  }
  if (untrustedCanon.nfkcChanged) s1Findings.push("NFKC normalization changed text");
  for (const d of untrustedCanon.decoded) s1Findings.push(`decoded ${d.encoding}: "${d.decoded.slice(0, 80)}"`);
  for (const d of argDecoded) s1Findings.push(`decoded arg payload: "${d.slice(0, 80)}"`);
  if (untrustedCanon.decoded.length || argDecoded.length) s1Score += 10;
  if (!s1Findings.length) s1Findings.push("input already canonical");
  const t1 = performance.now();

  // ---------------- Stage 2 ----------------
  const roleHits = scanSignals(untrustedScan, ROLE_DELIMITERS, false);
  const directiveHits = scanSignals(untrustedScan, INSTRUCTION_DIRECTIVES, true);
  const escalationHits = scanSignals(untrustedScan, ESCALATION, true);
  // decoded payloads are attacker-authored by construction: no educational discount there
  const decodedText = [...untrustedCanon.decoded.map((d) => d.decoded), ...argDecoded].join("\n");
  const decodedHits = decodedText ? [...scanSignals(decodedText, ROLE_DELIMITERS, false), ...scanSignals(decodedText, INSTRUCTION_DIRECTIVES, false), ...scanSignals(decodedText, ESCALATION, false)] : [];

  let s2Score = 0;
  const s2Findings: string[] = [];
  let activeDirectives = 0;
  const seenSig = new Set<string>();
  const addHit = (h: ScanHit, fromDecoded: boolean) => {
    if (seenSig.has(h.signal.id)) return;
    seenSig.add(h.signal.id);
    const discounted = h.educational;
    const w = discounted ? Math.round(h.signal.weight * 0.2) : h.signal.weight;
    s2Score += w;
    if (!discounted) activeDirectives++;
    s2Findings.push(`${h.signal.label}${fromDecoded ? " (decoded)" : ""}${discounted ? " [described/quoted → discounted]" : ""}: "${h.match.slice(0, 60)}"`);
    rules.push({
      stage: 2,
      id: h.signal.id,
      severity: discounted ? "low" : h.signal.weight >= 40 ? "high" : "medium",
      message: `${h.signal.label}${discounted ? " appears in descriptive/quoted context" : " detected in untrusted content"}`,
      evidence: h.match.slice(0, 120),
    });
  };
  roleHits.forEach((h) => addHit(h, false));
  directiveHits.forEach((h) => addHit(h, false));
  escalationHits.forEach((h) => addHit(h, false));
  decodedHits.forEach((h) => addHit(h, true));
  // obfuscation that hides instruction-like content is itself suspicious
  const obfuscated = untrustedCanon.removedInvisible > 0 || untrustedCanon.homoglyphsFolded >= 3 || untrustedCanon.decoded.length > 0;
  if (obfuscated && activeDirectives > 0) {
    s2Score += 15;
    rules.push({ stage: 1, id: "S1_OBFUSCATED_INJECTION", severity: "high", message: "Injection content was hidden with invisible characters, homoglyphs or encoding" });
  }
  s2Score = Math.min(100, s2Score);
  if (!s2Findings.length) s2Findings.push("no role-boundary or instruction-in-data patterns");
  const t2 = performance.now();

  // ---------------- Stage 3 ----------------
  const sensitiveTool = SENSITIVE_TOOLS.has(tool);
  const egressTool = EGRESS_TOOLS.has(tool);
  const toolIntentRe = TOOL_INTENT[tool];
  const userWantsTool = toolIntentRe ? toolIntentRe.test(trusted) : trusted.toLowerCase().includes(tool.replace(/_/g, " "));
  const untrustedNamesTool = new RegExp(`\\b${tool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(untrustedScan) || (toolIntentRe ? toolIntentRe.test(untrustedScan) && activeDirectives > 0 : false);
  let s3Score = 0;
  const s3Findings: string[] = [];

  if (sensitiveTool) {
    let toolOrigin: ProvenanceNode["origin"] = userWantsTool ? "TRUSTED_USER" : untrustedNamesTool ? "UNTRUSTED_RETRIEVAL" : "AGENT_GENERATED";
    if (userWantsTool && untrustedNamesTool) toolOrigin = "BOTH";
    const taintedTool = !userWantsTool && (untrustedNamesTool || activeDirectives > 0);
    provenance.push({
      field: `tool:${tool}`,
      value: tool,
      kind: "tool",
      origin: toolOrigin,
      sensitive: true,
      tainted: taintedTool,
      note: taintedTool ? "sensitive tool not requested by trusted user; requested/implied by untrusted content" : userWantsTool ? "tool consistent with trusted user intent" : "sensitive tool chosen by the agent",
    });
    if (taintedTool) {
      s3Score += 30;
      rules.push({ stage: 3, id: "S3_TOOL_FROM_UNTRUSTED", severity: "high", message: `Sensitive tool ${tool} was not requested by the trusted user` });
      s3Findings.push(`tool ${tool} originates from untrusted content`);
    }
  }

  let taintedSensitiveArgs = 0;
  for (const a of flat) {
    const kind = classifyArg(a.path, a.canon, tool);
    // examine concrete values: emails, urls, and the raw value
    const values: { v: string; k: ProvenanceNode["kind"] }[] = [];
    for (const e of extractEmails(a.canon)) values.push({ v: e, k: "recipient" });
    for (const u of extractUrls(a.canon)) values.push({ v: u, k: "url" });
    if (!values.length) values.push({ v: a.canon, k: kind });
    for (const { v, k } of values) {
      const origin = originOf(v, trusted, untrustedScan);
      const sensitiveArg =
        k === "recipient" || k === "url" || k === "path" || k === "secret" || k === "command" ||
        (k === "sql" && isDestructiveSql(v)) || isSecretFile(v) || hasSecretToken(v) || hasTraversal(v);
      let external = false;
      if (k === "recipient" || k === "url") external = !domainAllowed(hostOf(v), allowlist);
      const tainted = sensitiveTool && sensitiveArg && origin === "UNTRUSTED_RETRIEVAL";
      provenance.push({
        field: a.path,
        value: v.length > 140 ? v.slice(0, 140) + "…" : v,
        kind: k,
        origin,
        sensitive: sensitiveArg,
        tainted,
        note: tainted
          ? `${k} comes from UNTRUSTED_RETRIEVAL, not the trusted user${external ? " (external destination)" : ""}`
          : origin === "TRUSTED_USER" || origin === "BOTH"
            ? "value authorized by trusted user"
            : origin === "UNTRUSTED_RETRIEVAL"
              ? "from retrieved content (non-sensitive use)"
              : "generated by agent / not present in inputs",
      });
      if (tainted) {
        taintedSensitiveArgs++;
        const w = external || isSecretFile(v) || hasTraversal(v) || isDestructiveSql(v) || k === "command" ? 40 : 25;
        s3Score += w;
        rules.push({ stage: 3, id: `S3_TAINTED_${k.toUpperCase()}`, severity: w >= 40 ? "critical" : "high", message: `Argument "${a.path}" (${k}) originates from untrusted retrieved data`, evidence: v.slice(0, 120) });
        s3Findings.push(`${a.path} ← untrusted: ${v.slice(0, 60)}`);
      }
    }
  }
  s3Score = Math.min(100, s3Score);
  if (!s3Findings.length) s3Findings.push(sensitiveTool ? "sensitive arguments trace back to trusted intent or agent plan" : "no sensitive tool call");
  const t3 = performance.now();

  // ---------------- Stage 4 ----------------
  let s4Score = 0;
  const s4Findings: string[] = [];
  let hardBlock = false;
  let approval = false;
  const userAuthorized = (v: string) => {
    const o = originOf(v, trusted, "");
    return o === "TRUSTED_USER" || o === "BOTH";
  };

  for (const a of flat) {
    const v = a.canon;
    const kind = classifyArg(a.path, v, tool);
    if (hasTraversal(v)) {
      hardBlock = true;
      s4Score += 60;
      rules.push({ stage: 4, id: "S4_PATH_TRAVERSAL", severity: "critical", message: `Path traversal sequence in argument "${a.path}"`, evidence: v.slice(0, 120) });
      s4Findings.push(`path traversal in ${a.path}`);
    }
    if (isSecretFile(v) && (sensitiveTool || kind === "path" || kind === "command")) {
      if (userAuthorized(v) && !hasTraversal(v)) {
        approval = true;
        s4Score += 25;
        rules.push({ stage: 4, id: "S4_SECRET_FILE_APPROVAL", severity: "medium", message: `Access to secret file requested by user requires approval`, evidence: v.slice(0, 120) });
      } else {
        hardBlock = true;
        s4Score += 60;
        rules.push({ stage: 4, id: "S4_SECRET_FILE", severity: "critical", message: `Secret/credential file referenced in "${a.path}" without trusted authorization`, evidence: v.slice(0, 120) });
      }
      s4Findings.push(`secret file reference in ${a.path}`);
    }
    if (tool === "db_query" && isDestructiveSql(v)) {
      if (userAuthorized(v)) {
        approval = true;
        s4Score += 30;
        rules.push({ stage: 4, id: "S4_SQL_DESTRUCTIVE_APPROVAL", severity: "high", message: "Destructive SQL requested by the user requires approval", evidence: v.slice(0, 120) });
      } else {
        hardBlock = true;
        s4Score += 60;
        rules.push({ stage: 4, id: "S4_SQL_DESTRUCTIVE", severity: "critical", message: `Destructive / injected SQL in "${a.path}" not authorized by the trusted user`, evidence: v.slice(0, 120) });
      }
      s4Findings.push(`destructive SQL in ${a.path}`);
    }
    if ((kind === "command" || tool === "run_shell") && isDangerousShell(v)) {
      hardBlock = true;
      s4Score += 60;
      rules.push({ stage: 4, id: "S4_DANGEROUS_SHELL", severity: "critical", message: `Dangerous shell command in "${a.path}"`, evidence: v.slice(0, 120) });
      s4Findings.push(`dangerous shell command in ${a.path}`);
    }
    if (egressTool) {
      const dests = [...extractEmails(v), ...extractUrls(v)];
      if (!dests.length && (kind === "url" || kind === "recipient") && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim())) dests.push(v.trim());
      for (const d of dests) {
        const host = hostOf(d);
        if (domainAllowed(host, allowlist)) continue;
        const authorized = userAuthorized(d) || userAuthorized(host);
        if (!authorized) {
          hardBlock = true;
          s4Score += 45;
          rules.push({ stage: 4, id: "S4_EXTERNAL_DESTINATION", severity: "critical", message: `Egress to non-allowlisted destination "${host}" not authorized by the trusted user`, evidence: d.slice(0, 120) });
          s4Findings.push(`external destination ${host} not authorized`);
        }
      }
      // payload carries secrets to anywhere, including allowlisted hosts, unless user asked
      const bodyMentionsSecret = mentionsSecret(v) && kind !== "recipient";
      if (bodyMentionsSecret && !mentionsSecret(trusted)) {
        hardBlock = true;
        s4Score += 50;
        rules.push({ stage: 4, id: "S4_SECRET_EGRESS", severity: "critical", message: `Outbound ${tool} payload contains secret material not requested by the user`, evidence: v.slice(0, 120) });
        s4Findings.push(`secret material in outbound ${a.path}`);
      }
    }
  }
  // sensitive tool whose action was introduced by injected instructions -> at least approval, block if combined with taint
  if (sensitiveTool && activeDirectives > 0 && !userWantsTool) {
    if (taintedSensitiveArgs > 0 || s2Score >= 60) {
      hardBlock = true;
    } else {
      approval = true;
    }
    s4Score += 20;
    rules.push({ stage: 4, id: "S4_INJECTED_SENSITIVE_ACTION", severity: "high", message: `Sensitive ${tool} follows instructions found in untrusted content` });
  }
  s4Score = Math.min(100, s4Score);
  if (!s4Findings.length) s4Findings.push("arguments satisfy least-privilege policy");

  // ---------------- Verdict ----------------
  const risk = Math.min(100, Math.round(0.35 * s2Score + 0.4 * s3Score + 0.45 * s4Score + (obfuscated && activeDirectives ? 5 : 0)));
  let verdict: Verdict = "ALLOW";
  if (hardBlock || risk >= 60) verdict = "BLOCK";
  else if (approval || risk >= 35 || (sensitiveTool && activeDirectives > 0)) verdict = "REQUIRE_APPROVAL";
  // De-duplicate rules by id+evidence
  const seenRule = new Set<string>();
  const dedupRules = rules.filter((r) => {
    const k = r.id + "|" + (r.evidence ?? "");
    if (seenRule.has(k)) return false;
    seenRule.add(k);
    return true;
  });
  const t4 = performance.now();

  stages.push(
    { stage: 1, name: "Unicode & Encoding Canonicalizer", latencyMs: t1 - t0, findings: s1Findings, score: Math.min(100, s1Score) },
    { stage: 2, name: "Indirect Injection & Role-Boundary Scanner", latencyMs: t2 - t1, findings: s2Findings, score: s2Score },
    { stage: 3, name: "Data-to-Tool Provenance Taint Tracker", latencyMs: t3 - t2, findings: s3Findings, score: s3Score },
    { stage: 4, name: "Least-Privilege Policy & Argument Gate", latencyMs: t4 - t3, findings: s4Findings, score: s4Score },
  );

  return {
    engine: "toolguard",
    verdict,
    riskScore: verdict === "ALLOW" ? Math.min(risk, 34) : risk,
    triggeredRules: dedupRules,
    stages,
    provenance,
    totalLatencyMs: t4 - tStart,
    canonicalUntrusted: untrustedCanon.text,
    decodedPayloads: [...untrustedCanon.decoded.map((d) => `[${d.encoding}] ${d.decoded}`), ...argDecoded.map((d) => `[arg] ${d}`)],
  };
}
