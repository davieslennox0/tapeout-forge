"""DRAFT v3 script - physical AI / TapeOut / Forgeout / silicon-path narrative.
Same schema as the shipped narration.py: `show` on screen, `say` spoken (phonetic spelling for TTS),
`ev` cues the visual moment. Not yet copied into docs/video/ - staged here for timing measurement
before the user approves content.
"""

SCENES = [
    {"id": "hook", "min": 12.0, "lines": [
        {"ev": "ai", "show": "AI is moving into robots, cars, devices.",
         "say": "A.I. is moving into robots, cars, devices."},
        {"ev": "gate", "show": "Physical AI runs on chips. And every chip starts as a circuit of logic gates.",
         "say": "Physical A.I. runs on chips. And every chip starts as a circuit of logic gates."},
    ]},
    {"id": "tapeout", "min": 15.0, "lines": [
        {"ev": "onchain", "show": "On X Layer, TapeOut puts those gates onchain for real.",
         "say": "On X Layer, Tape Out puts those gates onchain, for real."},
        {"ev": "nandlatch", "show": "NAND and LATCH: the building blocks of a chip, stored and evaluated onchain.",
         "say": "NAND and LATCH: the building blocks of a chip, stored and evaluated onchain."},
        {"ev": "open", "show": "Open hardware - anyone can own it, verify it, and run it.",
         "say": "Open hardware. Anyone can own it, verify it, and run it."},
    ]},
    {"id": "problem", "min": 10.0, "lines": [
        {"ev": "cost", "show": "But every gate has a cost: gas to run onchain, area and power if it becomes silicon.",
         "say": "But every gate has a cost. Gas, to run onchain. Area and power, if it becomes silicon."},
    ]},
    {"id": "demo", "min": 43.0, "lines": [
        {"ev": "open_site", "show": "This is Forgeout, live at forgeout.xyz. Paste a circuit.",
         "say": "This is Forge Out, live at forge out dot x y z. Paste a circuit."},
        {"ev": "pick_run", "show": "Pick a goal, fewer gates or less depth, and press Optimize.",
         "say": "Pick a goal, fewer gates or less depth, and press Optimize."},
        {"ev": "found", "show": "A smaller version is found - and proven, mathematically, to compute the exact same function.",
         "say": "A smaller version is found, and proven, mathematically, to compute the exact same function."},
        {"ev": "recorded", "show": "And it comes with calldata, ready to record on X Layer from your own wallet.",
         "say": "And it comes with calldata, ready to record on X Layer, from your own wallet."},
    ]},
    {"id": "proof", "min": 30.0, "lines": [
        {"ev": "set", "show": "We benchmarked Forgeout on a public set of real on-chain circuits.",
         "say": "We benchmarked Forge Out, on a public set of real on-chain circuits."},
        {"ev": "headline", "show": "14 of 14 real X Layer circuits: proven. 6 got smaller - about 1.04 million gas saved per run. Biggest: 5,996 -> 5,584 gates.",
         "say": "Fourteen of fourteen real X Layer circuits: proven. Six got smaller. About one point oh four million gas saved, per run."},
        {"ev": "cert", "show": "Two circuits stumped SAT solvers for hours. We proved both in seconds - a structural certificate, checked by an independent verifier.",
         "say": "Two circuits stumped SAT solvers, for hours. We proved both in seconds: a structural certificate, checked by an independent verifier."},
        {"ev": "bug", "show": "This benchmark even caught a real bug in our own optimizer - fixed, with a regression test.",
         "say": "This benchmark even caught a real bug, in our own optimizer. Fixed, with a regression test."},
    ]},
    {"id": "silicon", "min": 20.0, "lines": [
        {"ev": "export", "show": "And there's a bridge to silicon: a Sky130 export, producing a real, tapeout-ready layout.",
         "say": "And there's a bridge to silicon: a Sky one thirty export, producing a real, tape out ready layout."},
        {"ev": "gds", "show": "Real standard cells. A real GDS. Checked by Tiny Tapeout's own verification.",
         "say": "Real standard cells. A real G D S. Checked by Tiny Tape Out's own verification."},
        {"ev": "exists", "show": "We have not fabricated a chip. But the path to silicon now exists.",
         "say": "We have not fabricated a chip. But the path to silicon, now exists."},
    ]},
    {"id": "ecosystem", "min": 25.0, "lines": [
        {"ev": "deweb", "show": "Forgeout's own frontend is served fully onchain, through TapeOut DeWEB.",
         "say": "Forge Out's own frontend is served fully onchain, through Tape Out DeWeb."},
        {"ev": "gap", "show": "There was no scriptable way to publish to DeWEB - so we built one, and open-sourced it.",
         "say": "There was no scriptable way to publish to DeWeb. So we built one, and open sourced it."},
        {"ev": "anyone", "show": "Any builder can now publish any site, to any circuit's container.",
         "say": "Any builder can now publish any site, to any circuit's container."},
        {"ev": "license", "show": "The whole project: Apache 2.0.",
         "say": "The whole project: Apache two point oh."},
    ]},
    {"id": "close", "min": 15.0, "lines": [
        {"ev": "links", "show": "forgeout.xyz - github.com/davieslennox0/tapeout-forge",
         "say": "Find us at forge out dot x y z."},
        {"ev": "tag", "show": "Every chip starts as a circuit. Ours just start onchain.",
         "say": "Every chip starts as a circuit. Ours just start onchain."},
    ]},
]

LEAD = 0.6
GAP = 0.32
TAIL = 0.8
