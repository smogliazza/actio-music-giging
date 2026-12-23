# SPDX-License-Identifier: Apache-2.0
FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY apps/api apps/api
# Queries were checked against a database beforehand; see apps/api/.sqlx.
ENV SQLX_OFFLINE=true
RUN cargo build --release --locked --bin musical-sketch-api

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /src/target/release/musical-sketch-api /usr/local/bin/
COPY LICENSE NOTICE apps/api/third-party-notices.txt /usr/share/doc/musical-sketch/
ENTRYPOINT ["/usr/local/bin/musical-sketch-api"]
CMD ["serve"]
