FROM docker.io/library/golang:1.26.10-alpine3.24@sha256:87c65a688975c0b1d4585d204874c45ca78354670e3a5f11368c5a492303d696 AS build
WORKDIR /src
RUN wget -qO /tmp/tempo.tgz https://codeload.github.com/grafana/tempo/tar.gz/refs/tags/v2.10.10 \
    && echo '9a4ecf9f2d9c245704965b2844a35d6769e0ed97fdfc3d44663f90d307c5d466  /tmp/tempo.tgz' | sha256sum -c - \
    && tar -xzf /tmp/tempo.tgz --strip-components=1 && rm /tmp/tempo.tgz

# Keep the release's vendor tree and replace just the Go-verified JOSE module.
RUN go mod download github.com/go-jose/go-jose/v4@v4.1.6 \
    && rm -rf vendor/github.com/go-jose/go-jose/v4 \
    && cp -R "$(go env GOMODCACHE)/github.com/go-jose/go-jose/v4@v4.1.6" vendor/github.com/go-jose/go-jose/v4 \
    && go mod edit -require=github.com/go-jose/go-jose/v4@v4.1.6 \
    && sed -i 's|^# github.com/go-jose/go-jose/v4 v4\.1\.4$|# github.com/go-jose/go-jose/v4 v4.1.6|' vendor/modules.txt \
    && if [ "$(go env GOARCH)" = amd64 ]; then export GOAMD64=v2; fi \
    && CGO_ENABLED=0 go build -mod=vendor -p 4 -trimpath -buildvcs=false \
         -ldflags='-w -X main.Branch=release-2.10 -X main.Revision=f317720 -X main.Version=2.10.10' \
         -o /out/tempo ./cmd/tempo \
    && go version -m /out/tempo > /tmp/tempo-modules \
    && grep -Eq 'dep[[:space:]]+github.com/go-jose/go-jose/v4[[:space:]]+v4\.1\.6[[:space:]]' /tmp/tempo-modules

FROM docker.io/grafana/tempo:2.10.10@sha256:12b0820f13ffa10ce956b6e9acc3b03f3cffded99109be6cc09d106fe56e5d38
COPY --from=build --chmod=0555 /out/tempo /tempo
