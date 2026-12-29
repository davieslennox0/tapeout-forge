// bb.js's multithreaded wasm bundle is replaced by this stub, so it is never built into the site or
// downloaded. The page only uses the single-threaded backend; if the threaded path were ever reached,
// it fails loudly instead of loading 4 MB unexpectedly.
export default (): never => {
  throw new Error('multithreaded prover is not part of this site');
};
