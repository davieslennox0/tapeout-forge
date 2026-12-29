// One place for the site's external settings. Change a value here, nowhere else.

// X Layer testnet (chain 1952). Source: OKX network information page
// (https://web3.okx.com/xlayer/docs/developer/build-on-xlayer/network-information).
// Testnet only: this site never sends a mainnet transaction.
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

// "Report a problem" target. The button opens this URL with a prefilled report. To use a form
// instead, change this value and the builder in report.ts; nothing else changes.
export const REPORT_PROBLEM_URL = 'https://github.com/davieslennox0/tapeout-forge/issues/new';

// npm package shown on the home page.
export const NPM_PACKAGE = 'forgeout';
export const NPM_PACKAGE_URL = 'https://www.npmjs.com/package/forgeout';

// PrivateTap on X Layer testnet: the default for every build. Deployed 2026-12-29 (see docs/PRIVATE-TESTNET.md).
// VITE_PRIVATE_TAP_ADDRESS overrides it (set it to an empty string to show "not deployed yet" and send nothing).
export const PRIVATE_TAP_DEFAULT = '0xD9D6F9d92b9AEf6E63C5D501D54Eb5A37Fe470A1';
export const PRIVATE_TAP_ADDRESS: string = (import.meta.env?.VITE_PRIVATE_TAP_ADDRESS as string | undefined) ?? PRIVATE_TAP_DEFAULT;

// Chain for the private page. Testnet only.
export const PRIVATE_CHAIN = XLAYER_TESTNET;
