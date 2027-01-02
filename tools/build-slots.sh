#!/bin/sh
# Rebuilds apps/server/slots/slots.wasm from crates/slots/ (the Rust slot engine). Needs rustup; it fetches the pinned toolchain itself.
# Only needed after changing crates/slots/. The built file is committed, so running the app needs no Rust.
set -eu
cd "$(dirname "$0")/../crates/slots"
# Same bytes on every machine: no local paths in the output. With rust-src installed, std's paths point into the
# local toolchain, so they are mapped back to /rustc/<commit>, as a toolchain without rust-src already writes them.
STD="$(rustc --print sysroot)/lib/rustlib/src/rust"
COMMIT="$(rustc -vV | sed -n 's/^commit-hash: //p')"
RUSTFLAGS="--remap-path-prefix=$PWD=slots --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo --remap-path-prefix=$STD=/rustc/$COMMIT" \
  cargo build --release --locked --target wasm32-unknown-unknown
cp ../target/wasm32-unknown-unknown/release/slots.wasm ../../apps/server/slots/slots.wasm
wc -c ../../apps/server/slots/slots.wasm
