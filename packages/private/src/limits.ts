import type { Netlist } from '@forgeout/core';

// Limits for anything that touches a private circuit. Refused before any proving or sending.
export const PRIVATE_MAX_INPUTS = 16;
export const PRIVATE_MAX_OUTPUTS = 8;
export const PRIVATE_MAX_GATES = 128;

export class PrivateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrivateLimitError';
  }
}

/** Throws a plain-language PrivateLimitError if the netlist is outside what the private circuit covers. */
export function checkPrivateLimits(nl: Netlist): void {
  if (nl.gates.some((g) => g.kind === 'LATCH')) {
    throw new PrivateLimitError('Latches are not supported on the private page. Use a purely combinational netlist.');
  }
  if (nl.gates.some((g) => g.kind === 'REF')) {
    throw new PrivateLimitError('Sub-circuit references (REF) are not supported on the private page. Flatten the netlist first.');
  }
  if (nl.nIn > PRIVATE_MAX_INPUTS) {
    throw new PrivateLimitError(`The private page takes up to ${PRIVATE_MAX_INPUTS} inputs; this netlist has ${nl.nIn}.`);
  }
  if (nl.nOut > PRIVATE_MAX_OUTPUTS) {
    throw new PrivateLimitError(`The private page takes up to ${PRIVATE_MAX_OUTPUTS} outputs; this netlist has ${nl.nOut}.`);
  }
  if (nl.gates.length > PRIVATE_MAX_GATES) {
    throw new PrivateLimitError(`The private page takes up to ${PRIVATE_MAX_GATES} gates; this netlist has ${nl.gates.length}.`);
  }
}
