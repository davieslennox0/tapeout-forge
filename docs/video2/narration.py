"""v4 rebuild: ONE continuous voice track, no fixed scene windows. Every line here is spoken
back-to-back with a small fixed gap (see tts.py: GAP seconds, never more) - the video is cut to
these measured timestamps afterward, not the other way around. `show` is the burned-in subtitle
text, `say` is the phonetic spelling fed to the TTS, `ev` names the shot/cue this line belongs to
(see shotlist.md) so render/assembly scripts can find it."""

LINES = [
    {"ev": "hook1", "show": "Physical AI is moving into robots, cars, and everyday devices.",
     "say": "Physical A.I. is moving into robots, cars, and everyday devices."},
    {"ev": "hook2", "show": "It all runs on chips - and every chip starts as a circuit of logic gates.",
     "say": "It all runs on chips, and every chip starts as a circuit of logic gates."},

    {"ev": "site_intro", "show": "This is Forgeout, live at forgeout.xyz.",
     "say": "This is Forge Out, live at forge out dot x y z."},
    {"ev": "site_what", "show": "It takes a circuit, makes it smaller, proves it computes exactly the same thing, and records it on X Layer.",
     "say": "It takes a circuit, makes it smaller, proves it computes exactly the same thing, and records it on X Layer."},
    {"ev": "how3", "show": "Three steps: optimize it, prove it, and record it on X Layer.",
     "say": "Three steps: optimize it, prove it, and record it on X Layer."},

    {"ev": "opt_pick", "show": "Try it with the simplest circuit there is: majority of three.",
     "say": "Try it with the simplest circuit there is: majority of three."},
    {"ev": "opt_run", "show": "Pick what you're optimizing for, press Optimize, and an optimized circuit comes back in under a second.",
     "say": "Pick what you're optimizing for, press Optimize, and an optimized circuit comes back in under a second."},
    {"ev": "opt_verify", "show": "Checked exhaustively, against every input, before it's called equivalent.",
     "say": "Checked exhaustively, against every input, before it's called equivalent."},

    {"ev": "sil_lede", "show": "This exact circuit has gone further than most - a real export, toward real silicon.",
     "say": "This exact circuit has gone further than most, a real export, toward real silicon."},
    {"ev": "sil_precheck", "show": "Real standard cells, a real GDS layout: 15 of 15 Tiny Tapeout precheck checks, passed.",
     "say": "Real standard cells, a real G D S layout: fifteen of fifteen Tiny Tapeout precheck checks, passed."},
    {"ev": "sil_cilink", "show": "That's a linked, public CI run - not just a claim.",
     "say": "That's a linked, public C I run, not just a claim."},
    {"ev": "sil_honest", "show": "We haven't fabricated a chip. But the path to silicon now exists.",
     "say": "We haven't fabricated a chip. But the path to silicon, now exists."},

    {"ev": "bench_scale", "show": "Zoom out, and the numbers hold up at scale.",
     "say": "Zoom out, and the numbers hold up, at scale."},
    {"ev": "bench_headline", "show": "Real circuits, pulled straight off X Layer: 14 for 14, proven. 6 got smaller.",
     "say": "Real circuits, pulled straight off X Layer: fourteen for fourteen, proven. Six got smaller."},
    {"ev": "bench_nine", "show": "The biggest win: circuit #9, 5,996 gates, down to 5,584.",
     "say": "The biggest win: circuit number nine, five thousand nine hundred ninety six gates, down to five thousand five hundred eighty four."},
    {"ev": "bench_cert", "show": "Two circuits were too big for SAT solvers to check in hours. Forgeout proved both in seconds, with a structural certificate.",
     "say": "Two circuits were too big for SAT solvers to check, in hours. Forge Out proved both in seconds, with a structural certificate."},

    {"ev": "term_fetch", "show": "Here's one of those circuits, live: circuit #3968, fetched straight from its real contract on X Layer.",
     "say": "Here's one of those circuits, live: circuit thirty-nine sixty-eight, fetched straight from its real contract, on X Layer."},
    {"ev": "term_result", "show": "20 gates in, 14 gates out - 30 percent smaller, proven equivalent.",
     "say": "Twenty gates in, fourteen gates out, thirty percent smaller, proven equivalent."},
    {"ev": "term_calldata", "show": "Forgeout hands back ready-made calldata too, so a circuit like this can be recorded onchain, straight from your own wallet.",
     "say": "Forge Out hands back ready-made calldata too, so a circuit like this can be recorded onchain, straight from your own wallet."},

    {"ev": "deweb", "show": "Forgeout's own frontend is served fully onchain too, through TapeOut DeWEB.",
     "say": "Forge Out's own frontend is served fully onchain too, through Tape Out DeWeb."},
    {"ev": "github", "show": "There was no scriptable way to publish there, so we built one - and open-sourced the whole project, Apache 2.0.",
     "say": "There was no scriptable way to publish there, so we built one, and open sourced the whole project, Apache two point oh."},

    {"ev": "close1", "show": "Try it at forgeout.xyz.",
     "say": "Try it at forge out dot x y z."},
    {"ev": "close2", "show": "Every chip starts as a circuit. Ours just start onchain.",
     "say": "Every chip starts as a circuit. Ours just start onchain."},
]

LEAD = 0.3   # hard silence before the very first line only (avoids clipping the first word)
GAP = 0.4    # fixed silence between every pair of consecutive lines - never more than this
TAIL = 0.6   # silence after the very last line only
