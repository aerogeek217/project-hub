import os,sys,json
W=os.path.expanduser('~/project-hub-words/')
def go(L):
    for f,a,b in L:
        s=open(W+f).read()
        if a not in s: print('MISSING',f,a[:90]); continue
        open(W+f,'w').write(s.replace(a,b))
