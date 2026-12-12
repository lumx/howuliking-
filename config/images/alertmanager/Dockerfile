FROM docker.io/library/golang:1.27.4-alpine3.24@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build
WORKDIR /src
RUN wget -qO /tmp/alertmanager.tgz https://codeload.github.com/prometheus/alertmanager/tar.gz/refs/tags/v0.35.0 \
    && echo '4c4355655ee6d303991fba6e10ca2357978ca9ca0fb47ce925482d685aa34ff7  /tmp/alertmanager.tgz' | sha256sum -c - \
    && tar -xzf /tmp/alertmanager.tgz --strip-components=1 \
    && wget -qO /tmp/alertmanager-ui.tgz https://github.com/prometheus/alertmanager/releases/download/v0.35.0/alertmanager-web-ui-0.35.0.tar.gz \
    && echo 'c6af197ce7dbd85be0ac62b50e031eb17945385f782d12039d37f71b752b63db  /tmp/alertmanager-ui.tgz' | sha256sum -c - \
    && tar -xzf /tmp/alertmanager-ui.tgz -C ui/app \
    && rm /tmp/alertmanager*.tgz
RUN go get golang.org/x/net@v0.62.0 \
    && CGO_ENABLED=0 go build -p 4 -o /out/ -trimpath -buildvcs=false -tags netgo \
        -ldflags='-w -X github.com/prometheus/common/version.Version=0.35.0' ./cmd/alertmanager ./cmd/amtool

FROM docker.io/prom/alertmanager:v0.35.0@sha256:e638797febd034838eca8b98cdbd46f951e9bf7f178777aa8669167406a9946c
COPY --from=build --chmod=0555 /out/alertmanager /out/amtool /bin/
