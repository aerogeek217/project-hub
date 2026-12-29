"""Pairs of words in the tests that the app doesn't say. A: pairs I brought into a changed line. B: pairs that only the old app said, in every test."""
import os,re,subprocess
W=os.path.expanduser('~/project-hub-words/')
def git(*a): return subprocess.run(('git',)+a,cwd=W,capture_output=True,text=True).stdout
def pairs(text):
    s=set()
    # Names, numbers and what is filled in break a sentence, and so does its end.
    for part in re.split(r"\$\{[^{}]*\}|[`<>“”{}()\"/^$|\[\]]|\\\\.|\.\+|\.\*|\\n|[.?!:;,](?=\s|$)|\b[A-Z0-9][\w'-]*",text.replace('’',"'")):
        w=re.findall(r"[a-z][a-z'-]*",part); s.update(zip(w,w[1:]))
    return s
LIT=r'"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|/(?:[^/\\\n]|\\.)+/'
def lits(t): return ' " '.join(re.findall(LIT,t))
def app(show,files):
    s=set()
    for f in files:
        t=show(f); t=re.sub(r'"\s*\+\s*"','',t); t=re.sub(r'\s*\n\s*',' ',t); s|=pairs(t)
    return s
files=[f for f in git('ls-files','apps','packages').split('\n') if re.search(r'\.(tsx?|mjs)$',f)]
new=app(lambda f:open(W+f).read(),files)
ch=[f for f in git('diff','--name-only','41e6e5eb','--','apps','packages').split('\n') if f]
gone=app(lambda f:git('show','41e6e5eb:'+f),ch)-new
n=0
print('### A')
for h in re.split(r'\ndiff --git ',git('diff','-U0','41e6e5eb','--','tests')):
    f=re.search(r'\+\+\+ b/(\S+)',h)
    if not f: continue
    for m in re.finditer(r'\n@@ -\S+ \+(\d+)\S* @@[^\n]*((?:\n[-+][^\n]*)*)',h):
        old=' '.join(l[1:] for l in m[2].split('\n') if l.startswith('-')); nw=' '.join(l[1:] for l in m[2].split('\n') if l.startswith('+'))
        bad=[p for p in pairs(lits(nw))-pairs(lits(old)) if p not in new]
        if bad: n+=1; print(f"{f[1]}:{m[1]}: {re.sub(chr(32)+'+',' ',nw).strip()[:190]}  <<{'; '.join(' '.join(p) for p in bad[:4])}>>")
print(n,'\n### B'); n=0
for f in git('ls-files','tests').split('\n'):
    if not re.search(r'\.(ts|tsx|mjs)$',f): continue
    for i,l in enumerate(open(W+f),1):
        if re.match(r'\s*(//|\*|/\*|(test|it|describe)\()',l): continue
        for s in re.findall(LIT,l):
            bad=[p for p in pairs(s) if p in gone]
            if bad: n+=1; print(f"{f}:{i}: {s[:170]}  <<{'; '.join(' '.join(p) for p in bad[:4])}>>")
print(n)
