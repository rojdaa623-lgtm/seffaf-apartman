# Şeffaf Apartman development environment
# Rust + Solana CLI (Agave) + Anchor (avm) + Node.js 22 + Yarn
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    TZ=Europe/Istanbul

# System packages (including what Anchor/Solana builds need)
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential pkg-config libudev-dev llvm libclang-dev protobuf-compiler \
      libssl-dev curl ca-certificates git bzip2 jq nano \
    && rm -rf /var/lib/apt/lists/*

# Node.js 22 + Yarn
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && npm install -g yarn \
    && rm -rf /var/lib/apt/lists/*

# Rust
ENV RUSTUP_HOME=/root/.rustup CARGO_HOME=/root/.cargo
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable \
    && /root/.cargo/bin/rustup component add rustfmt clippy
ENV PATH=/root/.cargo/bin:$PATH

# Solana CLI (Agave, stable channel)
RUN sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"
ENV PATH=/root/.local/share/solana/install/active_release/bin:$PATH

# Anchor (via avm)
RUN cargo install --git https://github.com/coral-xyz/anchor avm --force --locked \
    && avm install latest \
    && avm use latest
ENV PATH=/root/.avm/bin:$PATH

# Default cluster: devnet
RUN solana config set --url https://api.devnet.solana.com

WORKDIR /workspace
CMD ["sleep", "infinity"]
