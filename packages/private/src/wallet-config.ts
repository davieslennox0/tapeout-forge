// The testnet wallet config, in the package, so the page and the tests read the same values.
// Mirrors apps/web/src/config.ts (XLAYER_TESTNET); a test keeps them equal.
export const XLAYER_TESTNET = {
  name: 'X Layer Testnet',
  chainId: 1952,
  chainIdHex: '0x7a0',
  rpc: 'https://testrpc.xlayer.tech/terigon',
  rpcFallback: 'https://xlayertestrpc.okx.com/terigon',
  explorer: 'https://www.okx.com/web3/explorer/xlayer-test',
  faucet: 'https://web3.okx.com/xlayer/faucet',
  nativeToken: 'OKB',
} as const;
