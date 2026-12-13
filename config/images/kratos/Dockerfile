FROM docker.io/library/golang:1.27.4-alpine3.24@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build
RUN apk add --no-cache build-base git patch
WORKDIR /src
# Rebuild the upstream release with SQLite support and the corrected PostgreSQL driver.
ARG REVISION=9d7085948039ffb8960160d4979f71527b5cf4d5
RUN wget -qO /tmp/kratos.tgz "https://codeload.github.com/ory/kratos/tar.gz/${REVISION}" \
    && echo '7d597eaa5aa2a2111efb60c2b7805cdc2801d3e66b32e480ab3de04000c8bb31  /tmp/kratos.tgz' | sha256sum -c - \
    && tar -xzf /tmp/kratos.tgz --strip-components=1 && rm /tmp/kratos.tgz
ENV CGO_ENABLED=1 CGO_CPPFLAGS=-DSQLITE_DEFAULT_FILE_PERMISSIONS=0600
COPY pgx-v5.patch /tmp/pgx-v5.patch
COPY gdpr-download-code.patch /tmp/gdpr-download-code.patch
COPY store-review.patch /tmp/store-review.patch
RUN patch -p1 < /tmp/gdpr-download-code.patch && patch -p1 < /tmp/store-review.patch
RUN go mod download github.com/ory/pop/v6 \
    && cp -R "$(go list -m -f '{{.Dir}}' github.com/ory/pop/v6)" ./pop \
    && chmod -R u+w ./pop \
    && patch -p1 < /tmp/pgx-v5.patch \
    && go mod edit -replace github.com/ory/pop/v6=./pop
COPY go-jose-v3-key-limits.patch /tmp/go-jose-v3-key-limits.patch
RUN go mod download github.com/go-jose/go-jose/v3@v3.0.5 \
    && cp -R "$(go env GOMODCACHE)/github.com/go-jose/go-jose/v3@v3.0.5" ./go-jose-v3 \
    && chmod -R u+w ./go-jose-v3 \
    && patch -d ./go-jose-v3 -p1 < /tmp/go-jose-v3-key-limits.patch \
    && go mod edit -replace github.com/go-jose/go-jose/v3=./go-jose-v3
RUN go get github.com/jackc/pgx/v5@v5.13.0 \
        github.com/go-jose/go-jose/v3@v3.0.5 github.com/go-jose/go-jose/v4@v4.1.9 \
        github.com/nyaruka/phonenumbers@v1.8.1 \
        google.golang.org/grpc@v1.83.2 \
        golang.org/x/net@v0.62.0 \
    && go build -p 2 -trimpath -tags sqlite \
       -ldflags="-X github.com/ory/kratos/driver/config.Version=v26.2.0 -X github.com/ory/kratos/driver/config.Commit=${REVISION}" \
       -o /out/kratos . \
    && go version -m /out/kratos > /tmp/modules \
    && grep -Eq '=>[[:space:]]+\./go-jose-v3[[:space:]]+\(devel\)' /tmp/modules \
    && ! grep -F github.com/jackc/pgproto3/v2 /tmp/modules

FROM docker.io/library/alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf
# Reserve the chart's Kratos group before the BusyBox upgrade creates its daemon groups.
RUN addgroup -S -g 101 ory && adduser -S -u 10000 -G ory -h /home/ory ory \
    && apk add --no-cache --upgrade ca-certificates tzdata 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2' \
      'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
    && install -d -m 0700 -o ory -g ory /var/lib/kratos /var/lib/sqlite
COPY --from=build /out/kratos /usr/bin/kratos
WORKDIR /home/ory
USER 10000:101
EXPOSE 4433 4434
ENTRYPOINT ["/usr/bin/kratos"]
CMD ["serve"]
