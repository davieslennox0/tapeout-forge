# Private page: results on a local fork of X Layer testnet

Local anvil fork of chain 1952 (`anvil --fork-url https://testrpc.xlayer.tech/terigon --chain-id 1952`).
Nothing in this file was sent to the public testnet. The owner account is anvil's dev account 0, used only
on the fork, and the deploy dry run used a throwaway keystore funded on the fork only.

## Full flow in the browser (headless Chromium, mock wallet forwarding to the fork)

Hide → register → ask → make proof (worker) → send answer → check. Each step confirmed on the fork.

| Transaction | Calldata bytes | Gas used | Status |
|---|---|---|---|
| register | 164 | 48,547 | success |
| ask | 100 | 101,952 | success |
| submit (the answer; proof made in the browser, 8000-byte proof) | 8,132 | 3,659,061 | success |

The earlier figures (6.06M for the fork test and the 2.66M explanation) are superseded by this measurement.

## Rejection cases on the fork (PrivateTap deployed on the fork)

Replayed from the page's own answer calldata, sent from the question owner's account (impersonated on the fork).

| Case | Result |
|---|---|
| tampered proof (one byte flipped) | rejected: ShpleminiFailed |
| wrong output (y flipped), real proof | rejected: SumcheckFailed |
| proof of a different circuit (different commitment, as with a changed salt or gate) | rejected: SumcheckFailed |
| positive control: the real proof | accepted (status 1) |
| late: real proof after the 600 s window (fork clock moved 1200 s) | rejected: late |

Wrong-salt and changed-gate are covered by the third case: both change the commitment, and the verifier rejects a
proof whose commitment does not match the question.

## Leak test

Full browser flow; every request URL and body, console line, localStorage, sessionStorage, cookie, IndexedDB name
and the DOM were searched for the circuit and salt in decimal, hex, 0x-hex and 64-digit padded forms
(101 forms; 25 requests). No matches. Unit test in CI: calldata for register, ask, submit and answer.

## Deploy script (`contracts/private-tap/deploy.sh`)

Dry run passed on the fork: chain check, keystore and password checks, balance, build, simulation of the library
deployments; nonce unchanged (nothing sent). Refused: a chain other than 1952, a loose password file. The
broadcast path deployed all four contracts on the fork; `verifier()` matches the deployed verifier.

## 380px

Private page and the Guess page after a win: screenshots in `docs/screenshots/web-private/`. No control extends
past its panel.

## DeWEB build

`VITE_BASE=./`: 168 KB (ordinary build: 17 MB). No crs/, guess/ or circuits/ folder; no guess.html or private.html;
a notice links to forgeout.xyz.
