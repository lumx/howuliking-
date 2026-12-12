# Rebuild the upstream release with the original UI and a single JOSE implementation.
FROM docker.io/library/golang:1.27.4-alpine3.24@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS source
WORKDIR /src
RUN wget -qO /tmp/source.tgz https://codeload.github.com/openbao/openbao/tar.gz/refs/tags/v2.7.3 \
    && echo '8e8007ecaf08c4a17d64257f415a4459de32f1760537ade0000f4220d66f417d  /tmp/source.tgz' | sha256sum -c - \
    && tar -xzf /tmp/source.tgz --strip-components=1 && rm /tmp/source.tgz

FROM docker.io/library/node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS ui
WORKDIR /src/ui
COPY --from=source /src/ui ./
RUN apk add --no-cache git python3 build-base \
    && npm install -g pnpm@10.34.4 \
    && pnpm install --frozen-lockfile \
    && pnpm build

FROM source AS build
RUN apk add --no-cache git patch
COPY okta-jose-v4.patch /tmp/okta-jose-v4.patch
RUN go mod download github.com/okta/okta-sdk-golang/v2 \
    && cp -R "$(go list -m -f '{{.Dir}}' github.com/okta/okta-sdk-golang/v2)" ./okta \
    && chmod -R u+w ./okta \
    && patch -p1 < /tmp/okta-jose-v4.patch \
    && go mod edit -replace github.com/okta/okta-sdk-golang/v2=./okta \
    && go get github.com/hashicorp/cap@v0.16.0 github.com/go-jose/go-jose/v4@v4.1.6
COPY --from=ui /src/internal/http/web_ui /src/internal/http/web_ui
RUN CGO_ENABLED=0 go build -p 6 -trimpath -tags=ui \
        -ldflags="-X github.com/openbao/openbao/v2/internal/version.fullVersion=2.7.3 -X github.com/openbao/openbao/v2/internal/version.VersionMetadata=hul.1" -o /out/bao . \
    && go version -m /out/bao > /tmp/modules \
    && grep -Eq 'dep[[:space:]]+github.com/go-jose/go-jose/v4[[:space:]]+v4\.1\.6[[:space:]]' /tmp/modules \
    && ! grep -F github.com/go-jose/go-jose/v3 /tmp/modules

FROM quay.io/openbao/openbao:2.7.3@sha256:ba4b133eb9586630024e71a617e66f37f29cc3534cdd46a6233e098ceded8dc9
USER root
RUN apk add --no-cache --upgrade 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2' \
    'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32'
USER openbao
COPY --from=build --chmod=0555 /out/bao /usr/bin/bao
