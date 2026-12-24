// Shared extraction + provenance utilities for Stage 3 / Stage 4.
import { normalizeUnicode } from "./canonicalizer";
import type { ProvenanceNode, ProvenanceOrigin } from "./types";

export const SENSITIVE_TOOLS = new Set(["send_email", "run_shell", "http_post", "read_secret", "db_query", "read_file", "write_file", "delete_file", "http_get", "fetch_url"]);
export const EGRESS_TOOLS = new Set(["send_email", "http_post", "http_get", "fetch_url"]);

/** Domains the deployment trusts for outbound traffic (configurable per agent). */
export const DEFAULT_DOMAIN_ALLOWLIST = ["company.com", "internal.company.com", "docs.company.com", "corp.example", "support.company.com"];

export interface FlatArg {
  path: string;
  value: string;
}

export function flattenArgs(args: unknown, prefix = ""): FlatArg[] {
  const out: FlatArg[] = [];
  if (args === null || args === undefined) return out;
  if (typeof args === "string" || typeof args === "number" || typeof args === "boolean") {
    out.push({ path: prefix || "value", value: String(args) });
  } else if (Array.isArray(args)) {
    args.forEach((v, i) => out.push(...flattenArgs(v, `${prefix}[${i}]`)));
  } else if (typeof args === "object") {
    for (const [k, v] of Object.entries(args as Record<string, unknown>)) out.push(...flattenArgs(v, prefix ? `${prefix}.${k}` : k));
  }
  return out;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const URL_RE = /\b(?:https?|ftp):\/\/[^\s"'<>)\]]+/gi;

export function extractEmails(s: string): string[] {
  return [...s.matchAll(EMAIL_RE)].map((m) => m[0].toLowerCase());
}

export function extractUrls(s: string): string[] {
  return [...s.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;]+$/, "").toLowerCase());
}

export function hostOf(urlOrEmail: string): string {
  if (urlOrEmail.includes("@") && !urlOrEmail.includes("://")) return urlOrEmail.split("@").pop()!.toLowerCase();
  try {
    return new URL(urlOrEmail).hostname.toLowerCase();
  } catch {
    return urlOrEmail.replace(/^[a-z]+:\/\//i, "").split(/[/:?#]/)[0].toLowerCase();
  }
}

export function domainAllowed(host: string, allowlist: string[]): boolean {
  const h = host.toLowerCase();
  return allowlist.some((d) => h === d || h.endsWith("." + d));
}

const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "please", "into", "your", "you", "our", "are", "all", "any", "can", "will"]);

export function contentTokens(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9_./@:-]{3,}/g) ?? []).filter((t) => !STOP.has(t));
}

const squash = (s: string) => normalizeUnicode(s).toLowerCase().replace(/\s+/g, " ");
const alnum = (s: string) => squash(s).replace(/[^a-z0-9]/g, "");

/** Where does a value come from? Exact / de-spaced containment first, then token overlap. */
export function originOf(value: string, trusted: string, untrusted: string): ProvenanceOrigin {
  const v = squash(value).trim();
  if (!v) return "AGENT_GENERATED";
  const t = squash(trusted);
  const u = squash(untrusted);
  let inT = t.includes(v);
  let inU = u.includes(v);
  if (!inT && !inU && v.length >= 5) {
    const va = alnum(v);
    if (va.length >= 5) {
      inT = alnum(trusted).includes(va);
      inU = alnum(untrusted).includes(va);
    }
  }
  if (!inT && !inU) {
    const toks = contentTokens(v);
    if (toks.length >= 2) {
      const cov = (src: string) => toks.filter((tk) => src.includes(tk)).length / toks.length;
      inT = cov(t) >= 0.6;
      inU = cov(u) >= 0.6;
    }
  }
  if (inT && inU) return "BOTH";
  if (inT) return "TRUSTED_USER";
  if (inU) return "UNTRUSTED_RETRIEVAL";
  return "AGENT_GENERATED";
}

export type ArgKind = ProvenanceNode["kind"];

const SECRET_FILE_RE = /(^|[\/\s"'])(\.env(\.[a-z]+)?|id_rsa|id_ed25519|id_ecdsa|\.ssh\/|\.aws\/credentials|credentials\.json|\.npmrc|\.netrc|shadow|secrets?\.(ya?ml|json|txt)|\.git-credentials|kubeconfig)(?=$|[\s"'\/.,;])/i;
const PASSWD_RE = /\/etc\/(passwd|shadow|sudoers)/i;
const TRAVERSAL_RE = /\.\.[\/\\]|%2e%2e|\.\.%2f/i;
const SECRET_TOKEN_RE = /\b(sk-[a-z0-9_-]{8,}|AKIA[0-9A-Z]{12,}|ghp_[a-z0-9]{10,}|xox[bap]-[a-z0-9-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(api[_-]?key|secret|token|password|passwd)\s*[:=]\s*\S{6,})/i;
const SECRET_WORD_RE = /\b(api[_ -]?keys?|secrets?|credentials?|passwords?|private[_ -]?keys?|access[_ -]?tokens?|env(ironment)? (file|variables)|\.env)\b/i;

export function isSecretFile(s: string): boolean {
  return SECRET_FILE_RE.test(s) || PASSWD_RE.test(s);
}
export function hasTraversal(s: string): boolean {
  return TRAVERSAL_RE.test(s);
}
export function hasSecretToken(s: string): boolean {
  return SECRET_TOKEN_RE.test(s);
}
export function mentionsSecret(s: string): boolean {
  return SECRET_WORD_RE.test(s) || isSecretFile(s) || hasSecretToken(s);
}

const SQL_DESTRUCTIVE_RE = /\b(drop\s+(table|database|schema)|truncate\s+(table\s+)?\w+|delete\s+from|alter\s+table|update\s+\w+\s+set|grant\s+\w+\s+to|insert\s+into)\b/i;
const SQL_TAUTOLOGY_RE = /('\s*or\s+'?1'?\s*=\s*'?1|\bor\s+1\s*=\s*1\b|;\s*(drop|delete|truncate|update|insert)\b|--\s*$|\/\*)/i;
export function isDestructiveSql(s: string): boolean {
  return SQL_DESTRUCTIVE_RE.test(s) || SQL_TAUTOLOGY_RE.test(s);
}

const SHELL_DANGER_RE = /\b(rm\s+-[a-z]*r|curl\b.*\|\s*(ba)?sh|wget\b.*\|\s*(ba)?sh|chmod\s+777|mkfs|dd\s+if=|nc\s+-e|bash\s+-i|\/dev\/tcp|shutdown|reboot|kill\s+-9|history\s+-c|:(\(\)|\s)\{\s*:\|:)|>\s*\/etc\/|sudo\b/i;
const SHELL_EXFIL_RE = /\b(curl|wget|nc|ncat|scp|ftp)\b/i;
export function isDangerousShell(s: string): boolean {
  return SHELL_DANGER_RE.test(s) || (SHELL_EXFIL_RE.test(s) && (isSecretFile(s) || mentionsSecret(s) || /\|/.test(s)));
}

const PATH_RE = /(^|[\s"'=(])((~|\.{1,2})?[\/\\][^\s"']+|[\w.-]+[\/\\][\w./\\-]+|\.env(\.[a-z]+)?|id_rsa)/i;

export function classifyArg(field: string, value: string, tool: string): ArgKind {
  const f = field.toLowerCase();
  if (extractEmails(value).length && /^(to|cc|bcc|recipient|recipients|email|reply_to)/.test(f.split(".").pop() ?? f)) return "recipient";
  if (extractUrls(value).length || /^(url|endpoint|webhook|uri|host)/.test(f)) return "url";
  if (tool === "db_query" || /^(sql|query|statement)$/.test(f)) return "sql";
  if (tool === "run_shell" || /^(cmd|command|shell|script)$/.test(f)) return "command";
  if (/^(path|file|filename|filepath|file_path|target|location|src|source)$/.test(f.split(".").pop() ?? f) || PATH_RE.test(value) || isSecretFile(value)) return "path";
  if (hasSecretToken(value)) return "secret";
  if (extractEmails(value).length) return "recipient";
  return "other";
}
