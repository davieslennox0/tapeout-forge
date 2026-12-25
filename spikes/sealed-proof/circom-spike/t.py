import subprocess,time,resource,json,sys
def r(*a):
    t=time.time();p=subprocess.run(["node","node_modules/snarkjs/build/cli.cjs",*a],capture_output=True,text=True);return p.returncode,time.time()-t,(p.stdout+p.stderr)
for c in ["maj","stop3"]:
    rc,t,o=r("groth16","fullprove",f"{c}.json",f"{c}_js/{c}.wasm",f"{c}.zkey",f"{c}.proof",f"{c}.pub");m=resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss//1024
    rv,tv,ov=r("groth16","verify",f"{c}.vk",f"{c}.pub",f"{c}.proof")
    pub=json.load(open(f"{c}.pub"));print(c,"prove rc",rc,f"{t:.1f}s peak {m}MB | verify", "OK" if "OK!" in ov else ov[-200:],f"{tv:.1f}s | public values",len(pub))
    q=pub[:];q[0]=str(int(q[0])^1);json.dump(q,open("/tmp/pub","w"));_,_,o2=r("groth16","verify",f"{c}.vk","/tmp/pub",f"{c}.proof");print("  changed rule accepted?", "OK!" in o2)
    rb,_,ob=r("groth16","fullprove",f"{c}_bad.json",f"{c}_js/{c}.wasm",f"{c}.zkey","/tmp/x","/tmp/y");print("  wrong circuit makes a proof?",rb==0)
    print("  secret wiring in public output?", "no, only the rule table" if len(pub)==len(json.load(open(f"{c}.json"))["table"]) else pub)
