#!/bin/bash
# Real terminal session for the video: live #3968 fetch+optimize, then real calldata encoding.
# Typed at a readable pace (not instant-paste) so it looks like a real person driving it.
cd /workspaces/tapeout-forge
clear
type_cmd() {
  for ((i=0; i<${#1}; i++)); do printf '%s' "${1:$i:1}"; sleep 0.042; done
  printf '\n'
}
PS1_TXT='$ '
sleep 0.8
printf '%s' "$PS1_TXT"
type_cmd 'ONLY_IDS=3968 npx tsx benchmarks/fourier39/run.ts'
sleep 0.5
ONLY_IDS=3968 npx tsx benchmarks/fourier39/run.ts
sleep 3.2
printf '%s' "$PS1_TXT"
type_cmd "node -e \"console.log(JSON.parse(require('fs').readFileSync('benchmarks/fourier39/netlists/xlayer-0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3968.json')).netlistHex)\" > /tmp/netlist-3968.hex"
sleep 0.5
node -e "console.log(JSON.parse(require('fs').readFileSync('benchmarks/fourier39/netlists/xlayer-0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3968.json')).netlistHex)" > /tmp/netlist-3968.hex
sleep 1.0
printf '%s' "$PS1_TXT"
type_cmd 'npx tsx packages/cli/src/index.ts calldata /tmp/netlist-3968.hex --nin 4 --nout 4'
sleep 0.5
export PATH=$PATH:/home/codespace/.foundry/bin
npx tsx packages/cli/src/index.ts calldata /tmp/netlist-3968.hex --nin 4 --nout 4
sleep 4.0
