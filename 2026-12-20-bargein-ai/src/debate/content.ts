import type { TopicId } from '../types'

export interface TopicPack {
  id: TopicId
  label: string
  hotTakes: string[]
  rebuttals: string[]
  comebacks: string[]
}

export const TOPICS: TopicPack[] = [
  {
    id: 'rag-vs-long-context',
    label: 'RAG vs Long-Context',
    hotTakes: [
      'Look, RAG is a retrieval tax you pay because your context window is a fiction. If you can actually hold the corpus in long-context, the retriever is just another failure mode with a vector database, a chunker, and a silent recall bug attached to every query.',
      'Long-context is not a personality. It is a memory bill. RAG still wins the moment your documents drift, your citations matter, and your p99 latency budget cannot survive stuffing forty thousand tokens into every single turn of a live voice session.',
      'People keep saying RAG is dead because context windows got bigger. Cute. Retrieval is how you keep the prompt honest, keep the bill finite, and keep the model from hallucinating a policy that was never in the source pack.',
    ],
    rebuttals: [
      'Fine, you interrupted. Here is the rebuttal: long-context without retrieval is a very expensive way to reread stale tokens. Cite the chunk, or admit you are guessing.',
      'You cut the hot take, not the math. If recall at k equals five is below ninety percent, your fancy window is just amplifying a retrieval miss at full context price.',
      'Barge-in granted. Now defend this: voice agents cannot wait for a two-hundred-thousand-token prefill. RAG is the only architecture that still respects turn-taking latency.',
    ],
    comebacks: [
      'Whoa—you cut me off mid-benchmark! Let\'s see your p99 latency then.',
      'Bold barge-in. If your retriever is that confident, show me the recall curve.',
      'You jumped the turn. Classic long-context energy: lots of tokens, not much listening.',
    ],
  },
  {
    id: 'agents-vs-workflows',
    label: 'AI Agents vs Workflows',
    hotTakes: [
      'Most so-called agents are just while-loops with a credit card. A deterministic workflow with typed tools, retries, and an audit log will beat an improvising agent on every production metric that actually pages a human at 3 a.m.',
      'Workflows are how adults ship. Agents are how demos go viral. If the path is known, branch it. If the path is unknown, then and only then let a planner spend tokens exploring, and cage it with budgets.',
      'The agent pitch is autonomy. The production pitch is recoverability. Give me a workflow that can resume from step four over an agent that invents step eleven and calls it reasoning.',
    ],
    rebuttals: [
      'You barged in, so here is the sharper cut: unconstrained agents fail closed only in blog posts. In production they fail open, retry forever, and invoice you for the privilege.',
      'Interruption accepted. Now answer this: if your agent cannot emit a trace a workflow engine could have executed, you do not have autonomy. You have nondeterminism.',
      'Comeback complete. Workflows win when the SLA is real. Agents earn their keep only on the messy edge where the graph cannot be drawn in advance.',
    ],
    comebacks: [
      'Whoa—you cut me off mid-benchmark! Let\'s see your p99 latency then.',
      'Nice barge-in. Did your agent plan that, or did a timeout fire?',
      'You seized the floor. Hope your tool loop has a kill switch as fast as mine.',
    ],
  },
  {
    id: 'local-vs-frontier',
    label: 'Small Local Models vs Frontier APIs',
    hotTakes: [
      'Frontier APIs are a latency and privacy tax dressed up as intelligence. A well-quantized local model on the device that already holds the microphone will win any voice loop where barge-in has to land in under one hundred milliseconds.',
      'Local models are not a religion. They are a deployment constraint. If the user is offline, regulated, or simply unwilling to stream raw audio to a third party, the frontier API is not even in the candidate set.',
      'Stop pretending a seventy-billion-parameter remote model is free just because the invoice is monthly. Tokens, egress, and tail latency are the real architecture. Small local models force you to design the system instead of prompting harder.',
    ],
    rebuttals: [
      'You cut in. Rebuttal: frontier APIs still own the hard reasoning tail. Use them as a specialist, not as the always-on voice brain that has to cancel speech in a millisecond.',
      'Floor taken. Local wins the duplex loop. Frontier wins the essay. Hybrid is not a compromise, it is the only honest topology.',
      'Barge-in logged. If your local model cannot hold the debate, route the hard turn up. Do not route the microphone up by default.',
    ],
    comebacks: [
      'Whoa—you cut me off mid-benchmark! Let\'s see your p99 latency then.',
      'Local barge-in detected. Funny how the frontier round-trip missed that window.',
      'You interrupted on-device. That is the whole argument, and you just demonstrated it.',
    ],
  },
  {
    id: 'python-vs-rust',
    label: 'Python vs Rust for AI',
    hotTakes: [
      'Python owns the research loop because iteration speed beats theoretical throughput. Rust owns the audio thread, the VAD kernel, and anything that must not jitter while a user is trying to barge in on a live model.',
      'If your inference server is Python all the way down, your p99 is a garbage-collector anecdote. Keep Python at the experiment edge. Put Rust on the realtime path where a ten-millisecond pause becomes a missed interruption.',
      'The language war is fake. The runtime war is not. Train in Python, serve the hot path in Rust, and stop asking a notebook kernel to be a full-duplex voice engine.',
    ],
    rebuttals: [
      'You jumped in. Fine: Python still ships more models this quarter than Rust will this year. Productivity is a feature, and most AI bottlenecks are not the interpreter.',
      'Cut received. Rust is the right call when the deadline is acoustic. Python is the right call when the deadline is a paper. Know which clock you are on.',
      'Barge-in counted. Write the prototype in Python if you must. Just do not leave the barge-in detector in a GIL-bound thread and call it realtime.',
    ],
    comebacks: [
      'Whoa—you cut me off mid-benchmark! Let\'s see your p99 latency then.',
      'That barge-in was faster than CPython releasing the GIL. Interesting.',
      'You interrupted like a realtime thread. Maybe Rust has a point after all.',
    ],
  },
]

export function getTopic(id: TopicId): TopicPack {
  const topic = TOPICS.find((item) => item.id === id)
  if (!topic) return TOPICS[0]!
  return topic
}

export function pickLine(lines: string[], index: number): string {
  return lines[index % lines.length] ?? lines[0] ?? ''
}
