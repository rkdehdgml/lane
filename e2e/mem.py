import psutil, sys
q = psutil.Process(int(sys.argv[1])); r = []
for x in [q, *q.children(recursive=True)]:
    c = " ".join(x.cmdline()); k = next((a.split("=")[1] for a in x.cmdline() if a.startswith("--utility-sub-type=")), None) or (x.name() if "java" in x.name() else None) or next((a.split("=")[1] for a in x.cmdline() if a.startswith("--type=")), "rust" if x.pid == q.pid else "browser")
    r.append((k.split(".")[0], x.memory_info().private >> 20))
print("memory", sum(m for _, m in r), "MB:", " ".join(f"{k}={m}" for k, m in r))
