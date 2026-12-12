FROM docker.io/grafana/alloy-build-image:v0.1.38@sha256:898a10edf691abe8c4a5bd1f03d74b72a44ab156602a56c7b4c6bd018d46ff70 AS build
WORKDIR /src/alloy
RUN curl -fsSL https://codeload.github.com/grafana/alloy/tar.gz/refs/tags/v1.22.1 -o /tmp/alloy.tar.gz \
    && echo 'efb371e4b6ffdaaab62daee3eb73c20680894e2a0a68eee70739389509a3261e  /tmp/alloy.tar.gz' | sha256sum -c - \
    && tar -xzf /tmp/alloy.tar.gz --strip-components=1
RUN cd internal/web/ui \
    && npm ci --no-audit --no-fund \
    && npm run build
COPY configgrpc.patch confighttp.patch /tmp/
RUN for entry in configgrpc:v1.70.0 confighttp:v0.164.0; do \
      module="${entry%:*}"; version="${entry#*:}"; dependency="go.opentelemetry.io/collector/config/$module"; \
      go mod download "$dependency@$version" \
      && cp -R "$(go env GOMODCACHE)/$dependency@$version" "./$module" \
      && chmod -R u+w "./$module" \
      && patch -d "./$module" -p1 < "/tmp/$module.patch" \
      && go mod edit -replace "$dependency=./$module" \
      && printf '  - %s => ../%s\n' "$dependency" "$module" >> /tmp/backport-replacements \
      || exit 1; \
    done
RUN sed -i '/^replaces:/r /tmp/backport-replacements' collector/builder-config.yaml
RUN GOFLAGS="-p=5" RELEASE_BUILD=1 VERSION=v1.22.1 SKIP_UI_BUILD=1 \
    GO_TAGS="netgo embedalloyui promtail_journal_enabled" make alloy \
    && go version -m build/alloy > /tmp/alloy-modules \
    && grep -F "=>	../configgrpc	(devel)" /tmp/alloy-modules \
    && grep -F "=>	../confighttp	(devel)" /tmp/alloy-modules
FROM docker.io/grafana/alloy:v1.22.1@sha256:74a1164f67d9ca7aa08e2d83cbe757bfcc1347376f89b90ac41ab1b668881ee9
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libc6 libc-bin \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.39-0ubuntu8.13 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=473:473 /src/alloy/build/alloy /bin/alloy
