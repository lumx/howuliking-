# Linux/amd64 manifest of the chart's PgDog v0.1.65.
FROM ghcr.io/pgdogdev/pgdog@sha256:dc03f1e6c1b3b8da4df6fdf281e1fe8430dbbfb954a6b893a6e111d75569d296
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libc6 libc-bin libc-gconv-modules-extra libdbus-1-3 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.43-2ubuntu2.8 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libdbus-1-3)" ge 1.16.2-2ubuntu4.1 \
    && rm -rf /var/lib/apt/lists/*
