
p='src/engine/arenaEngine.ts'
s=open(p).read()
old = "  custom: boolean;\n  seed: number;\n}"
assert old in s
s=s.replace(old, """  custom: boolean;
  seed: number;
  /**
   * Persona priors on the A<->B spectrum (-1 = A, +1 = B). They encode each specialist's
   * professional lens (e.g. an architect values future extensibility, a security critic
   * values a small attack surface), which is what creates genuine disagreement to debate.
   */
  personaBias: Record<SpecialistId, number>;
}""",1)
biases = {
 '"rag-vs-finetune"': '{ architect: -0.1, security: -0.5, pragmatist: -0.2 }',
 '"edge-onnx-vs-cloud-gpu"': '{ architect: 0.45, security: -0.6, pragmatist: -0.4 }',
 '"swarm-vs-single-agent"': '{ architect: -0.6, security: -0.3, pragmatist: 0.3 }',
 '"sqlite-vs-postgres"': '{ architect: 0.7, security: -0.2, pragmatist: -0.3 }',
 '"monolith-vs-microservices"': '{ architect: 0.3, security: -0.3, pragmatist: -0.4 }',
}
for k,v in biases.items():
    i = s.index('id: '+k)
    j = s.index('custom: false,', i)
    s = s[:j] + 'personaBias: ' + v + ',\n    ' + s[j:]
old = "    custom: true,\n    seed: hashString(lower) % 100000,"
assert old in s
s=s.replace(old, old + "\n    personaBias: customPersonaBias(aName, bName),")
old = "  const position = clamp((uB - uA) / 2.5, -1, 1);"
assert old in s
s=s.replace(old, "  const position = clamp((uB - uA) / 2.5 + PERSONA_BIAS_GAIN * s.personaBias[agent], -1, 1);")
anchor = "/** Build a deterministic scenario from any free-text topic. */"
assert anchor in s
s=s.replace(anchor, """export const PERSONA_BIAS_GAIN = 0.8;

/** Custom topics: persona priors follow which option looks richer/more distributed vs simpler/local. */
function customPersonaBias(aName: string, bName: string): Record<SpecialistId, number> {
  const richness = (n: string) => {
    const toks = tokenize(n);
    const low = n.toLowerCase();
    let r = 0;
    for (const t of TRAIT_LEXICON) {
      const h = countHits(toks, low, t.words);
      if (t.trait === "distributed" || t.trait === "complex" || t.trait === "heavy") r += h;
      if (t.trait === "simple" || t.trait === "local") r -= h;
    }
    return r;
  };
  const dir = Math.sign(richness(bName) - richness(aName)) || 1; // +1 => B is the richer option
  return {
    architect: round(0.45 * dir, 3),
    security: round(-0.25 * dir, 3),
    pragmatist: round(-0.35 * dir, 3),
  };
}

""" + anchor)
open(p,'w').write(s)
print("patched")
