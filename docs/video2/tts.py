"""Speak every line of narration.py with Kokoro, measure each one for real, and build ONE
continuous track: narration.wav + cues.json (every line's real start/end time, flat - no scenes,
no per-line padding beyond the fixed GAP). The video is cut to these timestamps, not the reverse.
Run with: KOKORO_DIR=<dir with model files> python tts.py"""
import json, os, pathlib, wave
import numpy as np
from kokoro_onnx import Kokoro

from narration import GAP, LEAD, LINES, TAIL

LEAD_PAD = 0.3  # extra hard silence baked into the front of every clip, on top of LEAD - see speak()

HERE = pathlib.Path(__file__).resolve().parent
MODELS = pathlib.Path(os.environ["KOKORO_DIR"])
VOICE = os.environ.get("KOKORO_VOICE", "af_heart")
SPEED = float(os.environ.get("KOKORO_SPEED", "1.08"))
OUT = HERE / "audio"; OUT.mkdir(exist_ok=True)
model = next(p for p in (MODELS / "kokoro-v1.0.onnx", MODELS / "kokoro-v1.0.int8.onnx", MODELS / "kokoro.onnx") if p.exists())
voices = next(p for p in (MODELS / "voices-v1.0.bin", MODELS / "voices.bin") if p.exists())
kokoro = Kokoro(str(model), str(voices))


def speak(text, path):
    audio, sr = kokoro.create(text, voice=VOICE, speed=SPEED, lang="en-us")
    audio = np.clip(audio, -1, 1).astype(np.float32)
    # Trim only the TRAILING dead air; never touch the head (that's what clipped first words in a
    # prior pass). No fade-in, ever - only a trailing fade-out so clips don't end on a click.
    loud = np.nonzero(np.abs(audio) > 0.004)[0]
    if len(loud):
        audio = audio[:min(len(audio), loud[-1] + int(.12 * sr))]
    pad = np.zeros(int(LEAD_PAD * sr), dtype=np.float32)
    audio = np.concatenate([pad, audio])
    g = int(.06 * sr)
    audio[-g:] *= np.linspace(1, 0, g)
    pcm = (audio * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())
    return pcm, sr, len(pcm) / sr


CFILE = OUT / "cache.json"
CACHE = json.loads(CFILE.read_text()) if CFILE.exists() else {}
cur = LEAD
cues, clips, SR = [], [], None
for i, ln in enumerate(LINES):
    f = OUT / f"L{i:02d}_{ln['ev']}.wav"; key = f"{VOICE}|{SPEED}|{ln['say']}"
    if f.exists() and CACHE.get(f.name) == key:
        with wave.open(str(f)) as w:
            SR = w.getframerate(); wav = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16); dur = len(wav) / SR
    else:
        wav, SR, dur = speak(ln["say"], f); CACHE[f.name] = key; CFILE.write_text(json.dumps(CACHE, indent=0))
    cues.append({"ev": ln["ev"], "a": round(cur, 3), "b": round(cur + dur, 3), "dur": round(dur, 3), "show": ln["show"]})
    clips.append((cur, wav))
    print(i, ln["ev"], round(dur, 2), flush=True)
    cur += dur + GAP

total = round(cur - GAP + TAIL, 3)
track = np.zeros(int(total * SR) + SR // 2, dtype=np.int16)
for start, wav in clips:
    j = int(start * SR)
    track[j:j + len(wav)] = np.clip(track[j:j + len(wav)].astype(np.int32) + wav, -32768, 32767).astype(np.int16)
with wave.open(str(HERE / "narration.wav"), "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(track.tobytes())

(HERE / "cues.json").write_text(json.dumps({"total": total, "lines": cues}, indent=1))
print(f"voice {VOICE} speed {SPEED}  total {total}s ({total/60:.2f} min)")
