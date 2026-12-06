"""Build burned-in subtitles (.ass) from cues.json (flat line list, no scenes)."""
import json, sys, pathlib

HERE = pathlib.Path(__file__).resolve().parent


def ts(t):
    h = int(t // 3600); m = int((t % 3600) // 60); s = t % 60
    return f"{h:d}:{m:02d}:{s:05.2f}"


def esc(s):
    return s.replace("\\", "\\\\").replace("{", "(").replace("}", ")").replace("\n", "\\N")


HEADER = """[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,IBM Plex Sans,{size},&H00F2F4F5,&H000000FF,&H00000000,&H9A0D0F11,1,0,0,0,100,100,0,0,3,0,0,2,80,80,{marginv},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""


def build(cues_path, size, marginv, out_path):
    tl = json.loads(pathlib.Path(cues_path).read_text())
    lines = [HEADER.format(size=size, marginv=marginv)]
    for ln in tl["lines"]:
        start = ln["a"] + 0.08
        end = ln["b"] + 0.12
        lines.append(f"Dialogue: 0,{ts(start)},{ts(end)},Default,,0,0,0,,{esc(ln['show'])}\n")
    out_path.write_text("".join(lines))
    print("wrote", out_path, "fontsize", size)


if __name__ == "__main__":
    cues_path = sys.argv[1] if len(sys.argv) > 1 else HERE / "cues.json"
    size = int(sys.argv[2]) if len(sys.argv) > 2 else 50
    marginv = int(sys.argv[3]) if len(sys.argv) > 3 else 130
    out = pathlib.Path(sys.argv[4]) if len(sys.argv) > 4 else HERE / "captions.ass"
    build(cues_path, size, marginv, out)
