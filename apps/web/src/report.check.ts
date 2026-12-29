// Compile-time check (tsc, not run by vitest): page code cannot pass a plain string as a transaction hash.
import { recordWalletTxHash } from './report.js';

const plainFromPage = '0x' + 'ab'.repeat(32);
// @ts-expect-error a plain string is not a WalletTxHash
recordWalletTxHash(plainFromPage);
// @ts-expect-error a salt or netlist string is not a WalletTxHash either
recordWalletTxHash('0x' + '5e'.repeat(32));
export {};
