import { describe, it, expect } from 'vitest';
import { XLAYER_TESTNET, NPM_PACKAGE_URL } from './config.js';

describe('config: X Layer testnet', () => {
  it('is chain 1952 with the OKX endpoints', () => {
    expect(XLAYER_TESTNET.chainId).toBe(1952);
    expect(XLAYER_TESTNET.chainIdHex).toBe('0x7a0');
    expect(XLAYER_TESTNET.rpc).toBe('https://testrpc.xlayer.tech/terigon');
    expect(XLAYER_TESTNET.rpcFallback).toBe('https://xlayertestrpc.okx.com/terigon');
    expect(XLAYER_TESTNET.faucet).toBe('https://web3.okx.com/xlayer/faucet');
  });

  it('points at the npm package', () => {
    expect(NPM_PACKAGE_URL).toBe('https://www.npmjs.com/package/forgeout');
  });
});
