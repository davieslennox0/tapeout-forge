// Compile-time checks: `tsc --noEmit` fails if any of these lines stops being an error.
import type { WalletTxHash } from './wallet.js';

const plain: string = '0x' + 'ab'.repeat(32);
// @ts-expect-error a plain string is not a WalletTxHash
export const fromString: WalletTxHash = plain;
// @ts-expect-error a string cast is not enough without the brand
export const fromCast: WalletTxHash = 'anything' as unknown as string;
export {};
