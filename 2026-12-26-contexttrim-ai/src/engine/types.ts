// Shared types for the ContextTrim AI engine (UI + benchmark).

export type Role = "system" | "user" | "assistant" | "tool";

export type TurnKind =
  | "system"
  | "constraint" // user requirement / safety rule / invariant
  | "contract" // API / schema / interface contract
  | "user"
  | "assistant"
  | "state" // authoritative state update (config write, deploy, migration)
  | "tool" // tool output (file read, query result, JSON/CSV dump)
  | "log" // log read
  | "stack" // stack trace / error dump
  | "chatter"; // intermediate reasoning / acknowledgements

export interface Turn {
  index: number; // 1-based turn number
  role: Role;
  kind: TurnKind;
  text: string;
  source?: string; // tool source, e.g. "read_file:logs/app.log"
}

export interface ConstraintGT {
  id: string;
  marker: string; // exact substring whose presence in the packed context = recalled
  turn: number;
}

export interface StateGT {
  key: string;
  value: string; // ground-truth latest value at the end of the session
  staleValues: string[]; // superseded values
}

export interface Trace {
  id: string;
  name: string;
  description: string;
  seed: number;
  budget: number;
  turns: Turn[];
  constraints: ConstraintGT[];
  states: StateGT[];
  control: boolean; // control scenario: must not be destructively compressed
}

export type BlockCategory = "pinned" | "state" | "delta" | "verbatim" | "stale" | "evicted";

export interface MemoryBlock {
  id: string;
  turn: number; // originating turn (0 for synthesized blocks)
  category: BlockCategory;
  label: string;
  text: string;
  tokens: number;
  note?: string;
}

export interface StageTimings {
  stage1: number;
  stage2: number;
  stage3: number;
  stage4: number;
  total: number;
}

export interface CompactionResult {
  method: "naive" | "contexttrim";
  blocks: MemoryBlock[]; // retained blocks in packed order
  dropped: MemoryBlock[]; // evicted / superseded / deduplicated blocks (for the visualizer)
  text: string;
  tokens: number;
  rawTokens: number; // uncompacted history tokens so far
  budget: number;
  overflow: boolean;
  compacted: boolean; // whether compaction was applied (false = passthrough)
  timings: StageTimings;
  stageStats?: {
    pinnedTurns: number;
    duplicatesCollapsed: number;
    supersededInvalidated: number;
    staleRereadsNeutralized: number;
    deltasCompressed: number;
  };
}

export interface TurnEvaluation {
  turn: number;
  rawTokens: number;
  naiveTokens: number;
  trimTokens: number;
  naiveRecall: number; // %
  trimRecall: number; // %
  naivePoisoned: number;
  trimPoisoned: number;
  naiveStateAcc: number;
  trimStateAcc: number;
}

export const DEFAULT_BUDGET = 4096;
export const MIN_BUDGET = 1024;
export const MAX_BUDGET = 16384;
