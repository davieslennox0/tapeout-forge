# Private (testnet): deployment record

X Layer TESTNET (chain 1952) only. Nothing here is mainnet.

Deployed 2026-12-29 from the testnet deployer `0xDE33afF722623708d301901e557CE0c044B47fA7`
with `contracts/private-tap/deploy.sh --broadcast` (run through `/root/deploy-testnet.sh`).
Contract creation order: RelationsLib, ZKTranscriptLib, HonkVerifier (linked), PrivateTap.

Contracts built from the `feat/web-private` tree at `726bcb2` (the contract sources are unchanged in `a3e4cd6`).
`a3e4cd6` makes the deployed address the default in the site config, adds the menu entries and the known limits.

## Contracts

| Contract | Address | Creation tx | Gas used |
|---|---|---|---|
| RelationsLib | [0x0c097e1dD7b2AA0c3f72e2F083772AeDac22B9b9](https://www.okx.com/web3/explorer/xlayer-test/address/0x0c097e1dD7b2AA0c3f72e2F083772AeDac22B9b9) | [0x1cc61aed50168f621cb2176812a524dbca72df22e4b42e960893f29664ccbaa4](https://www.okx.com/web3/explorer/xlayer-test/tx/0x1cc61aed50168f621cb2176812a524dbca72df22e4b42e960893f29664ccbaa4) | 1,777,166 |
| ZKTranscriptLib | [0xd741f407CE6e1336B9F98B4D426958e4b731D180](https://www.okx.com/web3/explorer/xlayer-test/address/0xd741f407CE6e1336B9F98B4D426958e4b731D180) | [0x9d5fcab2416269fce10e298eddbbaeecc0c787593fad77211c32d26a2efa96cf](https://www.okx.com/web3/explorer/xlayer-test/tx/0x9d5fcab2416269fce10e298eddbbaeecc0c787593fad77211c32d26a2efa96cf) | 1,383,456 |
| HonkVerifier | [0x387c004d08eB9Ddfb3Be96EA1FB747bcab7C9377](https://www.okx.com/web3/explorer/xlayer-test/address/0x387c004d08eB9Ddfb3Be96EA1FB747bcab7C9377) | [0x5264dc5b904fdca6291fc9f533327b62f68e010be81edf8f2666e5db37845de5](https://www.okx.com/web3/explorer/xlayer-test/tx/0x5264dc5b904fdca6291fc9f533327b62f68e010be81edf8f2666e5db37845de5) | 4,009,827 |
| **PrivateTap** | [0xD9D6F9d92b9AEf6E63C5D501D54Eb5A37Fe470A1](https://www.okx.com/web3/explorer/xlayer-test/address/0xD9D6F9d92b9AEf6E63C5D501D54Eb5A37Fe470A1) | [0xab3bf4c34ff9053e52c7bcdb9c7fd14b62f9714cfe0dcfe9de4da49c1bb0b2fd](https://www.okx.com/web3/explorer/xlayer-test/tx/0xab3bf4c34ff9053e52c7bcdb9c7fd14b62f9714cfe0dcfe9de4da49c1bb0b2fd) | 1,154,597 |

All four creation transactions have status 1 (success).

## Checks on chain

- All four addresses have code (sizes: 7,972, 6,151, 18,304 and 5,086 bytes).
- `PrivateTap.verifier()` returns `0x387c004d08eB9Ddfb3Be96EA1FB747bcab7C9377`, the new HonkVerifier.
- Runtime code against our build (`forge build`, same tree):
  - PrivateTap: identical, byte for byte, except the verifier immutable, which is masked.
  - HonkVerifier: identical except the library link slots (masked) and the 32-byte CBOR metadata hash at the end. The compiled code matches; only the metadata hash differs, which can come from a different build path.
  - RelationsLib and ZKTranscriptLib: identical except their own 20-byte address, which solc embeds in library code and the artifact does not record.
- Chain ID 1952 on the RPC.

## Full flow on testnet

Random example circuit (4 inputs, 1 output), real browser proof (8,000-byte proof), through the real Private page at the default address.

| Step | Tx | Status | Gas used |
|---|---|---|---|
| Register commitment | [0x70a1605241a1c973e5cbbae2f4c1c4df4f55f76ad017137cd28fda7817abac81](https://www.okx.com/web3/explorer/xlayer-test/tx/0x70a1605241a1c973e5cbbae2f4c1c4df4f55f76ad017137cd28fda7817abac81) | success | 48,547 |
| Ask (input x = 3) | [0xc5594ffcb919e435d1d6fc4f461cc322667a73404961092b4d737f6dcfa8c1c5](https://www.okx.com/web3/explorer/xlayer-test/tx/0xc5594ffcb919e435d1d6fc4f461cc322667a73404961092b4d737f6dcfa8c1c5) | success | 119,052 |
| Answer (proof submitted) | [0xa5de4233b15a18e58f974fd9c1367ea859b1805c23adbeb8032676697e5cb83e](https://www.okx.com/web3/explorer/xlayer-test/tx/0xa5de4233b15a18e58f974fd9c1367ea859b1805c23adbeb8032676697e5cb83e) | success | 2,498,275 |

- Question id: `19205714617106853515879964069188651474929430046896788862827689930492902426`.
- Look-up (no wallet, public RPC): status **answered**, input 3, answer 0, owner and commitment shown with copy buttons.
- Tampered proof (one byte flipped inside the proof bytes), simulation only: **rejected** (`execution reverted`). Nothing was sent.
- The secret and salt were not printed or stored; only the commitment is on chain.

## Phone tests (real wallet, X Layer testnet)

Both runs used Zerion's in-app browser on Android, with a VPN on. Every transaction below is from the tester's address
`0xefe8706b04b5b3a7cf87cc474da3134015cb7296` to PrivateTap, and all six have status success. Read from the public RPC.
Times are block timestamps (UTC), not how long the person spent on the phone.

| Run | Step | Block | Time (UTC) | Tx | Gas used |
|---|---|---|---|---|---|
| 1 | Register | 50093454 | 13:51:31 | [0x8acc9a65be398cdad3d0a057d70f9fcf58c7f8565d9311e4e955a1c13eac4d02](https://www.okx.com/web3/explorer/xlayer-test/tx/0x8acc9a65be398cdad3d0a057d70f9fcf58c7f8565d9311e4e955a1c13eac4d02) | 48,547 |
| 1 | Ask | 50093537 | 13:52:54 | [0x74e799010526762a9bddeb80dd1d89341ef65d7fbba637a609f749b2adc72255](https://www.okx.com/web3/explorer/xlayer-test/tx/0x74e799010526762a9bddeb80dd1d89341ef65d7fbba637a609f749b2adc72255) | 119,052 |
| 1 | Answer | 50094444 | 14:08:01 | [0xe8f3de295f2f87fef630bbd4e46a971e81f2863e1db40f6a939799b92a09bfa9](https://www.okx.com/web3/explorer/xlayer-test/tx/0xe8f3de295f2f87fef630bbd4e46a971e81f2863e1db40f6a939799b92a09bfa9) | 2,498,419 |
| 2 | Register | 50094731 | 14:12:48 | [0x856e7876d3f13d7bc72e46304375e6b9d55afe7f9c74bce268d1d7c407f3c344](https://www.okx.com/web3/explorer/xlayer-test/tx/0x856e7876d3f13d7bc72e46304375e6b9d55afe7f9c74bce268d1d7c407f3c344) | 48,547 |
| 2 | Ask | 50094748 | 14:13:05 | [0xf72ddeb95321fd09e2cad0e95be24c8fb156bf0172383f3d4fb4c7937320465e](https://www.okx.com/web3/explorer/xlayer-test/tx/0xf72ddeb95321fd09e2cad0e95be24c8fb156bf0172383f3d4fb4c7937320465e) | 101,952 |
| 2 | Answer | 50094773 | 14:13:30 | [0xe04996d59e95d358da62b28614dc2e70504d40652aec09ce3ac77d373c69908d](https://www.okx.com/web3/explorer/xlayer-test/tx/0xe04996d59e95d358da62b28614dc2e70504d40652aec09ce3ac77d373c69908d) | 2,498,239 |

- Run 1 question id: `0x009edbd2cf7543ae3db1a7b592bd5a1fdc4e3e28c8a43551db7289d82e2a36e2`
- Run 2 question id: `0x0054630a04b92c8f98978492cec69345f41edbb602396c18bc5b0d5923da6301`
- Run 1 circuit: 3 inputs, 2 outputs. Run 2 circuit: 3 inputs, 2 outputs.
- The tester's address has sent exactly these six transactions (nonce 6 on the read at the time of the lookup).

### Network details for a wallet

| Field | Value |
|---|---|
| Network name | X Layer Testnet |
| RPC URL (use this in Zerion) | `https://forgeout.xyz/rpc` |
| Chain ID | 1952 |
| Currency symbol | OKB |
| Block explorer | https://www.okx.com/web3/explorer/xlayer-test |

`https://forgeout.xyz/rpc` forwards to the X Layer testnet RPC, `https://testrpc.xlayer.tech/terigon`. It is testnet only,
needs no key, and forwards every JSON-RPC method. `scripts/check-rpc-proxy.sh` checks it (read-only).

### Setup help for testers

- **Zerion (recommended, tested):** both runs above. Use the in-app browser with a VPN on. Add the testnet with the RPC in
  the table below.
- **MetaMask:** not tested.
- **OKX Wallet (mobile): not working in our test.** That test was run without a VPN. Confirm was tapped on the approval
  screen in OKX Wallet's built-in browser, but no transaction from that address reached the chain. Use Zerion until OKX
  Wallet is retested.

## Known limits

See `docs/LIMITS.md` (web app section): the truth-table optimizer gap, and the Private page limits (answers are public once sent; a lost secret means no more answers).
