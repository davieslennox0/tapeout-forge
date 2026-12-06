# Demo video v4 (rebuilt, voice-first)

`forgeout-demo-v4.mp4` (2:07, 1920x1080) is attached to the GitHub release `demo-video-v4`:
https://github.com/davieslennox0/tapeout-forge/releases/download/demo-video-v4/forgeout-demo-v4.mp4

It supersedes `demo-video-v3`. The method is different from `docs/video/` (which draws frames as a
pure function of time): here the voice track is recorded first, real footage is retimed to fit the
measured gaps between lines, and the whole thing is rendered once with light crossfades at the
~6 segment boundaries. No fixed per-scene time windows, no frozen/silent padding.

## Pipeline

1. `narration.py` - a flat list of lines (`ev`/`show`/`say`), no per-scene floors.
2. `tts.py` - Kokoro (`af_heart`, speed 1.08) speaks every line once, writes one continuous
   `narration.wav` and `cues.json` (exact start/end per line; `cues.json` here is the measured
   output used for the shipped cut - 126.421s total).
3. Real footage, one continuous recording per segment, captured against the live site/CLI:
   - `record_homepage.py` - Playwright, forgeout.xyz: hero -> how it works -> optimizer (pick the
     area objective, run it, hover the equivalence badge) -> silicon section (real hover on the
     15/15 Tiny Tapeout precheck line, real click-through to the live GitHub Actions run, back).
   - `record_benchmarks.py` - Playwright, forgeout.xyz/benchmarks.html: the headline tiles, then
     the #9 and #3 rows.
   - `record_deweb_github.py` - the GitHub repo page (scrolled to the Apache-2.0 badge).
   - `record_deweb2.py` - the DeWEB gateway (`6-2-272.tapekit.org`). Supersedes the DeWEB half of
     `record_deweb_github.py`: that first pass caught the gateway's own "Preparing..." loading
     overlay instead of the real page (confirmed by probing the live URL separately - the real
     page renders fine, that recording just landed on an unlucky slow load). This version waits
     for real page text before proceeding.
   - `term_session.sh` - a real terminal session, typed out at readable speed and recorded with
     asciinema: `ONLY_IDS=3968 npx tsx benchmarks/fourier39/run.ts` (the real #3968 fetch +
     optimize), then `forge calldata` (via the CLI, `packages/cli/src/index.ts calldata`) on that
     circuit's netlist hex, using a real Foundry `cast` install for the ABI encoding.
   - `title.html` + `render_title.py` - the two title cards (hook: "Every chip starts as a
     circuit."; close: forgeout.xyz + the GitHub URL), rendered headless, not screen-recorded.
4. `make_subs.py` - burned-in `.ass` captions straight from `cues.json`.
5. `assemble.py` - computes segment boundaries as the midpoint between consecutive cues, retimes
   each clip to its segment's exact span (`setpts`, not a cut), chains all 7 segments with 0.35s
   crossfades, burns captions, muxes against `narration.wav`, and renders once. Prints its own
   sanity numbers (retime ratio per clip, final merged length vs. the measured voice length) so a
   bad retime or a drifted boundary is visible before render, not after.

## One disclosed deviation from the shot list

The shot list called for `forge calldata` on the *optimized* #3968 result. `perOutputOptimize()`
in `benchmarks/fourier39/run.ts` only returns aggregate stats (gate count, depth, verified) - it
never assembles the optimized per-output results back into one combined multi-output `Netlist`,
and no such combiner exists elsewhere in the codebase. Writing a new signal-renumbering merge under
time pressure, untested, was a correctness risk not worth taking for a video. The terminal segment
instead runs `forge calldata` on the *original* #3968 netlist hex, and the line is worded to match:
"a circuit like this can be recorded onchain," not "this smaller circuit's calldata." The real
20->14 gate improvement for #3968 is still shown, live, from `run.ts`'s own output earlier in the
same segment - it is the calldata step specifically that uses the original netlist.

## QC run before shipping

Duplicate-frame sweep (frame hashes at 3s intervals, full video): zero repeats. Duration: 127.0s
vs. a measured voice length of 126.421s (within +-2s). `silencedetect`: clean except the final
1.2s. Loudness: two-pass `loudnorm`, -14.74 LUFS / -1.0 dBTP (target -14 LUFS). All real-site/CLI
footage is a literal screen or terminal recording; nothing is drawn or faked.

## Rebuild it

```
cd docs/video2
KOKORO_DIR=<model dir> python3 tts.py       # voice + cues.json
python3 record_homepage.py                  # footage/homepage.webm
python3 record_benchmarks.py                # footage/benchmarks.webm
python3 record_deweb_github.py              # footage/github.webm (+ a deweb.webm this script's own pass superseded)
python3 record_deweb2.py                    # footage2/*.webm -> move the deweb clip into footage/deweb.webm
bash term_session.sh                        # drives the real terminal; record separately with asciinema/agg/ffmpeg
python3 render_title.py                     # title_hook.mp4, title_close.mp4
python3 make_subs.py cues.json 54 130 captions.ass
python3 assemble.py --run                   # forgeout-demo-v4.mp4
```

`models/` is a symlink to `../video/models/` (the Kokoro ONNX model + voices, not committed -
~116MB; fetch per `kokoro-onnx`'s own instructions).
