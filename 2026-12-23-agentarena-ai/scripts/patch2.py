
p='src/engine/arenaEngine.ts'
s=open(p).read()
n = s.count("/ 2.5")
print("div occurrences", n)
s = s.replace("(uB - uA) / 2.5", "(uB - uA) / 6")
rep = {
 '"edge-onnx-vs-cloud-gpu"': '{ architect: 1.0, security: -0.6, pragmatist: -0.4 }',
 '"swarm-vs-single-agent"': '{ architect: -1.0, security: -0.2, pragmatist: 0.3 }',
 '"sqlite-vs-postgres"': '{ architect: 1.0, security: -0.2, pragmatist: -0.3 }',
 '"monolith-vs-microservices"': '{ architect: 1.0, security: -0.3, pragmatist: -0.4 }',
}
import re
for k,v in rep.items():
    i = s.index('id: '+k)
    j = s.index('personaBias: ', i)
    e = s.index('}', j)
    s = s[:j] + 'personaBias: ' + v + s[e+1:]
open(p,'w').write(s)
