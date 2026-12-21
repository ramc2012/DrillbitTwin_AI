#!/bin/sh
# Build the Go analytics API and the Rust historian engine.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
mkdir -p "$ROOT/bin"
(cd "$ROOT/historian" && cargo build --release)
(cd "$ROOT/analyticsd" && go build -o "$ROOT/bin/analyticsd" .)
(cd "$ROOT/api" && go build -o "$ROOT/bin/api" .)
cp "$ROOT/historian/target/release/historian" "$ROOT/bin/historian"
echo "Built $ROOT/bin/historian, $ROOT/bin/analyticsd and $ROOT/bin/api"
