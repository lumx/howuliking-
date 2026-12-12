FROM docker.io/library/python:3.12.16-slim-trixie@sha256:b18b261e1b4974b4f321451ad5251ded85abb22c2b8b262da527dda1d031ab30 AS util-linux-fixes
COPY config/images/workstation-python/rebuild-util-linux /tmp/rebuild-util-linux
RUN sh /tmp/rebuild-util-linux

FROM docker.io/glitchtip/glitchtip:7.0.0@sha256:c245745b4179667da3aebd73fb8d4f1fd918f7d68ba07d1fd73ea688933b6e01
USER root
# Apply Debian security updates to the runtime packages already in the base.
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade \
      krb5-locales libc-bin libc6 libgssapi-krb5-2 libk5crypto3 libkrb5-3 libkrb5support0 \
      libpq5 libssl3t64 libzstd1 openssl openssl-provider-legacy zlib1g \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.41-12+deb13u6 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libgssapi-krb5-2)" ge 1.21.3-5+deb13u2 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpq5)" ge 17.12-0+deb13u1 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libssl3t64)" ge 3.5.10-1~deb13u1 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge 1.5.7+dfsg-1+deb13u1 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' zlib1g)" ge 1:1.3.dfsg+really1.3.1-1+deb13u1 \
    && rm -rf /var/lib/apt/lists/*
# Install signed fixes compatible with Trixie and remove unused infocmp.
RUN --mount=type=bind,from=util-linux-fixes,source=/out,target=/tmp/util-linux-fixes \
    printf '%s\n' 'deb [signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] https://deb.debian.org/debian forky main' \
      > /etc/apt/sources.list.d/security-fixes.list \
    && apt-get update \
    && mkdir /tmp/security-fixes && cd /tmp/security-fixes \
    && apt-get download libacl1=2.4.0-1 libsqlite3-0=3.54.1-2 libsystemd0=262.2-1 libudev1=262.2-1 \
    && rm /etc/apt/sources.list.d/security-fixes.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends /tmp/security-fixes/*.deb /tmp/util-linux-fixes/*.deb \
    && apt-get clean \
    && rm /usr/bin/infocmp \
    && rm -rf /tmp/security-fixes /var/lib/apt/lists/*

# Django 6.1.4 fixes CVE-2026-132092 in the upstream image's Django 6.1.1.
RUN printf '%s\n' \
      'certifi==2026.10.18 --hash=sha256:73191c47aaa79da394e8fee2dbc2ec827432cab56311122c9e47abf79e390f62' \
      'Django==6.1.4 --hash=sha256:941282c664a01ab88c5d895c53ddcd30bb171df880a8f21cae526823ee6ce57b' \
      'aiohttp==3.14.4 --hash=sha256:fb22c8e4b60385a9b414c70c6e8b2d0f4b23ff7fc4bb572ceb58297b228169f1 --hash=sha256:f8f61a9b5fa56c58e3441f9dc64137f786232d40fb89127190d0e0f84e1e5865' \
      'dnspython==2.9.2 --hash=sha256:af15f7d385a6ae2fb35a796fde2138004c8c42c7389090e2addc83e3b3340fd8' \
      'msgpack==1.2.3 --hash=sha256:d8ef3a66e4b52d2d7fdd90df2984670124b2ff7546d76bb25dcf68ef47f7df58 --hash=sha256:9324c54995641c3d1f92a9d55093c8cde0ffa2fbc87a467a688ef60428393220' \
      'oauthlib==4.0.1 --hash=sha256:498a298876e996301950a5b053d12c31628bb7b895db03666430c69ce182eb61' \
      'pyasn1==0.6.5 --hash=sha256:4017b0fce125096b8573b39c989fdb1a4b19cf761e683398184550fea0e66587' \
      'urllib3==2.8.0 --hash=sha256:0cf3cae568d36aa9576b28dfb35f11328f1cb974ca7647d9475ebb86c75ac6e3' \
    | python -m pip install --no-cache-dir --no-deps --require-hashes --only-binary=:all: -r /dev/stdin
# Runtime startup uses the installed application and packages.
RUN python -m pip check \
    && python -m pip uninstall -y pip \
    && rm -rf /usr/local/lib/python3.14/ensurepip
USER app:app
