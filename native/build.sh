#!/bin/sh
# Build the Go analytics API and the Rust historian engine.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
mkdir -p "$ROOT/bin"
(cd "$ROOT/historian" && cargo build --release)
(cd "$ROOT/analyticsd" && go build -o "$ROOT/bin/analyticsd" .)
cp "$ROOT/historian/target/release/historian" "$ROOT/bin/historian"
echo "Built $ROOT/bin/historian and $ROOT/bin/analyticsd"
