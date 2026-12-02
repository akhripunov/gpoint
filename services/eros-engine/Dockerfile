# SPDX-License-Identifier: AGPL-3.0-only
# syntax=docker/dockerfile:1.6
# GPoint wrapper for the pinned upstream Eros Dockerfile. The source is supplied
# as an immutable BuildKit Git context; only the documented patch is applied.

FROM rust:1.98-bookworm AS builder
WORKDIR /build

COPY --from=eros-upstream /Cargo.toml /Cargo.lock /rust-toolchain.toml ./
COPY --from=eros-upstream /crates/eros-engine-core/Cargo.toml crates/eros-engine-core/
COPY --from=eros-upstream /crates/eros-engine-llm/Cargo.toml crates/eros-engine-llm/
COPY --from=eros-upstream /crates/eros-engine-store/Cargo.toml crates/eros-engine-store/
COPY --from=eros-upstream /crates/eros-engine-server/Cargo.toml crates/eros-engine-server/
RUN mkdir -p \
        crates/eros-engine-core/src \
        crates/eros-engine-llm/src \
        crates/eros-engine-store/src \
        crates/eros-engine-server/src && \
    echo 'pub fn _stub() {}' > crates/eros-engine-core/src/lib.rs && \
    echo 'pub fn _stub() {}' > crates/eros-engine-llm/src/lib.rs && \
    echo 'pub fn _stub() {}' > crates/eros-engine-store/src/lib.rs && \
    echo 'fn main() {}' > crates/eros-engine-server/src/main.rs && \
    cargo fetch --locked && \
    rm -rf crates/*/src

COPY --from=eros-upstream /crates ./crates
COPY --from=eros-upstream /examples ./examples
COPY services/eros-engine/patches/0005-english-noise-cancellation.patch /tmp/0005-english-noise-cancellation.patch
RUN git apply --unidiff-zero --check /tmp/0005-english-noise-cancellation.patch && \
    git apply --unidiff-zero /tmp/0005-english-noise-cancellation.patch && \
    rm /tmp/0005-english-noise-cancellation.patch

RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/build/target \
    cargo test --locked -p eros-engine-server repetition::tests:: && \
    cargo build --release --locked -p eros-engine-server && \
    cp target/release/eros-engine /eros-engine

FROM debian:bookworm-slim
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates libssl3 curl && \
    rm -rf /var/lib/apt/lists/*

COPY --from=builder /eros-engine /usr/local/bin/eros-engine
COPY --from=eros-upstream /examples/model_config.toml /etc/eros-engine/model_config.toml
COPY --from=eros-upstream /examples/personas /etc/eros-engine/personas
COPY --from=eros-upstream /crates/eros-engine-store/migrations /etc/eros-engine/migrations

ENV BIND_ADDR=0.0.0.0:8080 \
    MODEL_CONFIG_PATH=/etc/eros-engine/model_config.toml \
    RUST_LOG=info

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/eros-engine"]
CMD ["serve"]
