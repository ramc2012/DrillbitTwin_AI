# Builds the three Windows files the rig PC uses. From the project folder:
#   docker build -f native/Dockerfile --output runtime/native .
FROM golang:1.27-alpine AS server
WORKDIR /src
COPY server .
RUN CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -mod=vendor -trimpath -ldflags="-s -w" -o /out/drillbit_server.exe .

FROM rust:1-slim AS rust
RUN apt-get update && apt-get install -y --no-install-recommends gcc-mingw-w64-x86-64 && rustup target add x86_64-pc-windows-gnu
ENV CARGO_TARGET_DIR=/target
WORKDIR /src
COPY native/history history
COPY native/engine engine
RUN mkdir /out
RUN cd history && cargo build --release --locked --target x86_64-pc-windows-gnu && cp /target/x86_64-pc-windows-gnu/release/drillbit_history.dll /out/
RUN cd engine && cargo build --release --locked --target x86_64-pc-windows-gnu && cp /target/x86_64-pc-windows-gnu/release/drillbit_engine.exe /out/

FROM scratch
COPY --from=server /out /
COPY --from=rust /out /
