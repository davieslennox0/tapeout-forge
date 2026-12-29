// What the page does when the wallet tells it something changed. Pure, so the page and the tests share it.
import { XLAYER_TESTNET_CHAIN_ID } from './pins.js';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** accountsChanged: the new account, or none (the wallet disconnected). */
export function onAccountsChanged(accounts: readonly string[]): { account: string | null; message: string } {
  if (accounts.length === 0) {
    return { account: null, message: 'Your wallet disconnected. Press Connect wallet to continue.' };
  }
  return { account: accounts[0], message: `The wallet switched to account ${short(accounts[0])}.` };
}

/**
 * chainChanged: the page keeps no account across a network change, so it asks the person to connect
 * again. Off testnet, the message says how to get back.
 */
export function onChainChanged(chainIdHex: string): { account: null; ok: boolean; message: string } {
  const id = Number(BigInt(chainIdHex));
  if (id === XLAYER_TESTNET_CHAIN_ID) {
    return { account: null, ok: true, message: 'The wallet changed network. Press Connect wallet to continue.' };
  }
  return {
    account: null,
    ok: false,
    message: `The wallet moved to chain ${id}. Switch back to X Layer testnet, then press Connect wallet.`,
  };
}
