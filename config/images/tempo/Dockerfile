FROM docker.io/library/golang:1.26.10-alpine3.24@sha256:87c65a688975c0b1d4585d204874c45ca78354670e3a5f11368c5a492303d696 AS build
WORKDIR /src
RUN wget -qO /tmp/tempo.tgz https://codeload.github.com/grafana/tempo/tar.gz/refs/tags/v2.10.10 \
    && echo '9a4ecf9f2d9c245704965b2844a35d6769e0ed97fdfc3d44663f90d307c5d466  /tmp/tempo.tgz' | sha256sum -c - \
    && tar -xzf /tmp/tempo.tgz --strip-components=1 && rm /tmp/tempo.tgz

RUN apk add --no-cache patch
COPY configgrpc.patch confighttp.patch /tmp/
RUN for module in configgrpc confighttp; do \
      dependency="go.opentelemetry.io/collector/config/$module"; \
      go mod download "$dependency@v0.150.0" \
      && cp -R "$(go env GOMODCACHE)/$dependency@v0.150.0" "./$module" \
      && chmod -R u+w "./$module" \
      && patch -d "./$module" -p1 < "/tmp/$module.patch" \
      && go mod edit -replace "$dependency=./$module" \
      || exit 1; \
    done

# Retain the release and update the audited Go dependency versions.
RUN go get github.com/go-jose/go-jose/v4@v4.1.9 \
        github.com/go-openapi/swag/yamlutils@v0.27.1 github.com/klauspost/compress@v1.20.5 \
        golang.org/x/net@v0.62.0 \
    && if [ "$(go env GOARCH)" = amd64 ]; then export GOAMD64=v2; fi \
    && CGO_ENABLED=0 go build -mod=mod -p 4 -trimpath -buildvcs=false \
         -ldflags='-w -X main.Branch=release-2.10 -X main.Revision=f317720 -X main.Version=2.10.10' \
         -o /out/tempo ./cmd/tempo
RUN go version -m /out/tempo > /tmp/tempo-modules \
    && grep -Eq '[[:space:]]=>[[:space:]]+\./configgrpc[[:space:]]+\(devel\)' /tmp/tempo-modules \
    && grep -Eq '[[:space:]]=>[[:space:]]+\./confighttp[[:space:]]+\(devel\)' /tmp/tempo-modules \
    && grep -Eq 'dep[[:space:]]+github.com/go-jose/go-jose/v4[[:space:]]+v4\.1\.9' /tmp/tempo-modules \
    && grep -Eq 'dep[[:space:]]+github.com/klauspost/compress[[:space:]]+v1\.20\.5' /tmp/tempo-modules \
    && grep -Eq 'dep[[:space:]]+golang.org/x/net[[:space:]]+v0\.62\.0' /tmp/tempo-modules

FROM docker.io/grafana/tempo:2.10.10@sha256:12b0820f13ffa10ce956b6e9acc3b03f3cffded99109be6cc09d106fe56e5d38
COPY --from=build --chmod=0555 /out/tempo /tempo
