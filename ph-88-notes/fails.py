# The differences of failed tests in a log, briefly: fails.py unit-1
import re,sys,os
t=re.sub(r'\x1b\[[0-9;]*[a-zA-Z]','',open(os.path.expanduser(f'~/.cache/project-hub-words/logs/{sys.argv[1]}.log'),errors='ignore').read())
i=t.find('Failed Tests'); t=t[i:] if i>=0 else t
for b in re.split(r'\n FAIL  ',t)[1:]:
    L=b.split('\n'); print('##',L[0][:150])
    for l in L[1:]:
        if re.match(r'\s*(AssertionError|Error|TypeError|- |\+ |Expected|Received|❯ tests/)',l) and not re.match(r'\s*[-+] (Expected|Received)\s*$',l): print('  ',l.strip()[:420])
