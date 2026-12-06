"""Build the final video: retime each real segment to its nominal span (from cues.json cut
points), chain with light xfade crossfades (duration D at every internal boundary - only
non-last clips get +D of real tail footage appended so no clip loses net content), mux the
single continuous narration track, burn subtitles. Renders ONCE.
"""
import json, pathlib, subprocess, sys

HERE = pathlib.Path(__file__).resolve().parent
FOOT = HERE / "footage"
D = 0.35  # crossfade duration

cues = json.loads((HERE / "cues.json").read_text())["lines"]
by_ev = {c["ev"]: c for c in cues}


def mid(ev_a, ev_b):
    return round((by_ev[ev_a]["b"] + by_ev[ev_b]["a"]) / 2, 3)


TOTAL = json.loads((HERE / "cues.json").read_text())["total"]
bounds = [
    0.0,
    mid("hook2", "site_intro"),
    mid("sil_honest", "bench_scale"),
    mid("bench_cert", "term_fetch"),
    mid("term_calldata", "deweb"),
    mid("deweb", "github"),
    mid("github", "close1"),
    TOTAL,
]
names = ["hook", "homepage", "benchmarks", "term", "deweb", "github", "close"]
spans = [round(bounds[i + 1] - bounds[i], 3) for i in range(len(names))]

# (file, raw trim start, raw trim end or None=full) - raw durations measured via ffprobe
SOURCES = {
    "hook": (HERE / "title_hook.mp4", 0, None),
    "homepage": (FOOT / "homepage.webm", 0, None),
    "benchmarks": (FOOT / "benchmarks.webm", 0, None),
    "term": (HERE / "term.mp4", 0, None),
    "deweb": (FOOT / "deweb.webm", 3.5, 10.0),
    "github": (FOOT / "github.webm", 6.0, 15.0),
    "close": (HERE / "title_close.mp4", 0, None),
}


def probe_dur(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                          capture_output=True, text=True, check=True).stdout.strip()
    return float(out)


clips = []
for i, name in enumerate(names):
    path, t0, t1 = SOURCES[name]
    raw_avail = (t1 - t0) if t1 is not None else probe_dur(path)
    is_last = (i == len(names) - 1)
    target = spans[i] + (0.0 if is_last else D)
    clips.append({"name": name, "path": path, "t0": t0, "t1": t1, "raw_avail": raw_avail, "target": round(target, 3)})
    print(f"{name:12s} span={spans[i]:7.3f} target={target:7.3f} raw_avail={raw_avail:7.3f} ratio={target/raw_avail:.3f}")

print("sum(spans) =", round(sum(spans), 3), " TOTAL =", TOTAL)

# --- build ffmpeg filter_complex ---
inputs = []
filt = []
for i, c in enumerate(clips):
    if c["t1"] is not None:
        inputs += ["-ss", str(c["t0"]), "-to", str(c["t1"]), "-i", str(c["path"])]
    else:
        inputs += ["-i", str(c["path"])]
    speed = c["raw_avail"] / c["target"]  # setpts factor: PTS *= 1/speed... see below
    # setpts multiplies timestamps: output_dur = input_dur * M  =>  M = target/raw_avail
    M = c["target"] / c["raw_avail"]
    filt.append(
        f"[{i}:v]scale=1920:1080:force_original_aspect_ratio=decrease,"
        f"pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,setpts={M:.6f}*PTS[v{i}]"
    )

# chain xfade
cur = "v0"
cur_len = clips[0]["target"]
for i in range(1, len(clips)):
    nxt = f"v{i}"
    out = f"x{i}"
    offset = round(cur_len - D, 3)
    filt.append(f"[{cur}][{nxt}]xfade=transition=fade:duration={D}:offset={offset}[{out}]")
    cur_len = cur_len + clips[i]["target"] - D
    cur = out

print("final merged length (should equal TOTAL):", round(cur_len, 3))

# burn subtitles + final format
filt.append(f"[{cur}]subtitles={HERE/'captions.ass'}[vout]")

filter_complex = ";".join(filt)

cmd = ["ffmpeg", "-y"] + inputs + [
    "-i", str(HERE / "narration.wav"),
    "-filter_complex", filter_complex,
    "-map", "[vout]", "-map", f"{len(clips)}:a",
    "-c:v", "libx264", "-crf", "17", "-preset", "slow", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart",
    str(HERE / "forgeout-demo-v4.mp4"),
]
print(" ".join(cmd[:20]), "... (truncated)")
(HERE / "ffmpeg_cmd.json").write_text(json.dumps(cmd, indent=1))
if "--run" in sys.argv:
    subprocess.run(cmd, check=True)
