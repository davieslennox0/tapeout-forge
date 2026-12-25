# Pinned tools for the private-run spike. Checksums are the publishers' GitHub release digests.
NARGO_URL=https://github.com/noir-lang/noir/releases/download/v1.0.0/noir-x86_64-unknown-linux-gnu.tar.gz
NARGO_SHA256=a62f5b44a6db8ca8f0c20f841aa788ea56776e5aaf2ebd672c02dcf397901264
BB_URL=https://github.com/AztecProtocol/barretenberg/releases/download/v5.3.0/barretenberg-amd64-linux.tar.gz
BB_SHA256=673412eed80fa30aeaa1c688b1d1957dab8b04f3e94784e5c5fbc35cd07af9c0
FOUNDRY_URL=https://github.com/foundry-rs/foundry/releases/download/v1.11.0/foundry_v1.11.0_linux_amd64.tar.gz
FOUNDRY_SHA256=efd0d8fedb6d8d07c33a66ce3743fe146b63d5f7f673f3e5b77538a0e9088b99
# forge-std has no release archive with a checksum; the commit hash fixes its content (tag v1.18.0)
FORGE_STD_URL=https://github.com/foundry-rs/forge-std
FORGE_STD_COMMIT=429be6ed31a005436cf769b5919680a53d3cefac
# reference data for the audit checks
TAP_VECTORS_URL=https://raw.githubusercontent.com/TapeOutProtocol/TAPs/527477ecb7cf68ee9e86d8292669d57fe1680572/assets/tap-02/vectors.json
TAP_VECTORS_SHA256=1a02f5cf991c130a22dc6cc6ee93d0f8fe0720afed081665fa8b8018aefd203b
NOIR_P2_URL=https://raw.githubusercontent.com/noir-lang/noir/275d3ab1a5c916c6ea73e8d6b943f685f574500c/acvm-repo/bn254_blackbox_solver/src/poseidon2_constants.rs
NOIR_P2_SHA256=97e0985b1ecb4400ee3526c5273ee1f44a80397ef7b822e8b9924b6c123175f7
BB_P2_URL=https://raw.githubusercontent.com/AztecProtocol/aztec-packages/ddb0adbd157e193275733a8ed862903d1fe3707b/barretenberg/cpp/src/barretenberg/crypto/poseidon2/poseidon2_params.hpp
BB_P2_SHA256=b7fe515e7792e6a101737f2aa10f98ae5cbb50addd5c822962ae7dc8adc7988d
