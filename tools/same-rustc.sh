#!/bin/sh
# Cargo calls this in place of rustc, for build-server.sh. Cargo tells packages apart by a value made from the computer's system,
# which changes the order of the code in the built file. The package's name and version do the same everywhere.
rustc=$1
shift
for arg; do
  case $arg in metadata=*) arg="metadata=$CARGO_PKG_NAME-$CARGO_PKG_VERSION" ;; esac
  set -- "$@" "$arg"
  shift
done
exec "$rustc" "$@"
