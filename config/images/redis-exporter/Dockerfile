FROM docker.io/library/golang:1.27.4-alpine3.24@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS build
WORKDIR /src
RUN wget -qO /tmp/exporter.tgz https://codeload.github.com/oliver006/redis_exporter/tar.gz/refs/tags/v1.96.0 \
    && echo 'a2a8ab9a89e39ababcdf1973a6cb4c1361c5881bb2efc0807c6d61b8493c3827  /tmp/exporter.tgz' | sha256sum -c - \
    && tar -xzf /tmp/exporter.tgz --strip-components=1 \
    && rm /tmp/exporter.tgz
RUN go get github.com/klauspost/compress@v1.20.2 \
    && CGO_ENABLED=0 go build -p 4 -o /out/redis_exporter -trimpath -buildvcs=false \
        -ldflags='-w -X main.BuildVersion=v1.96.0' .

FROM docker.io/oliver006/redis_exporter:v1.96.0@sha256:3d57b9eb142a62ffc600063606a41cd471cd53d81bed10be5b56b3a8918f2c26
COPY --from=build --chmod=0555 /out/redis_exporter /redis_exporter
