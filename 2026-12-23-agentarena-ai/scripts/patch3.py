
p='src/engine/arenaEngine.ts'
s=open(p).read()
reps = [
 ('" Weighted design utility " + fmt(Math.max(uA, uB)) + " vs " + fmt(Math.min(uA, uB)) + " for " + other.name + "; " + other.name + " " + other.weaknesses[0] + "."',
  '" Weighted design utility " + fmt(pick.key === "A" ? uA : uB) + " vs " + fmt(pick.key === "A" ? uB : uA) + " for " + other.name + "; " + other.name + ": " + other.weaknesses[0] + "."'),
 ('" wins for the team because it " + pick.strengths[Math.min(2, pick.strengths.length - 1)] + ". "',
  '" wins for the team because it offers " + pick.strengths[Math.min(2, pick.strengths.length - 1)] + ". "'),
 ('" is the safer posture because it " + pick.strengths[Math.min(1, pick.strengths.length - 1)] + ", while " + other.name + " " + other.weaknesses[Math.min(1, other.weaknesses.length - 1)] +',
  '" is the safer posture because it offers " + pick.strengths[Math.min(1, pick.strengths.length - 1)] + ", while " + other.name + ": " + other.weaknesses[Math.min(1, other.weaknesses.length - 1)] +'),
 ('"Under " + constraint + ", it " + pick.strengths[0] + "."', '"Under " + constraint + ", it offers " + pick.strengths[0] + "."'),
 ('" + pick.name + " " + pick.weaknesses[0] + "."', '" + pick.name + ": " + pick.weaknesses[0] + "."'),
]
for a,b in reps:
    print(s.count(a), a[:50])
    s = s.replace(a,b)
open(p,'w').write(s)

p='src/styles.css'
s=open(p).read()
s=s.replace(".lane { display: grid; grid-template-columns: 210px 1fr 210px;", ".lane { display: grid; grid-template-columns: 176px 1fr 190px;")
s=s.replace(".lane-stats { display: grid; grid-template-columns: 64px 50px 1fr;", ".lane-stats { display: grid; grid-template-columns: 58px 44px 1fr;")
s += """
.m-s { white-space: normal; line-height: 1.25; }
.telemetry .metric { padding: 8px; }
.m-l { white-space: nowrap; }
"""
open(p,'w').write(s)
print("ok")
