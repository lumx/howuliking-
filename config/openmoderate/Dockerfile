FROM docker.io/library/python:3.12.16-slim-trixie@sha256:b18b261e1b4974b4f321451ad5251ded85abb22c2b8b262da527dda1d031ab30 AS util-linux-fixes
COPY config/images/workstation-python/rebuild-util-linux /tmp/rebuild-util-linux
RUN sh /tmp/rebuild-util-linux

FROM docker.io/library/python:3.12.16-slim-trixie@sha256:b18b261e1b4974b4f321451ad5251ded85abb22c2b8b262da527dda1d031ab30

ENV PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 OPENMODERATE_CACHE_DIR=/models HF_HOME=/models/hf HF_HUB_OFFLINE=1

ARG TORCH_WHEEL=cpu
COPY config/openmoderate/requirements-${TORCH_WHEEL}.txt /tmp/requirements.txt
RUN grep -E '^torch(vision)?==' /tmp/requirements.txt > /tmp/torch.txt \
    && grep -Ev '^torch(vision)?==' /tmp/requirements.txt > /tmp/model.txt \
    && pip install --no-deps --only-binary=:all: --require-hashes -r /tmp/torch.txt --index-url "https://download.pytorch.org/whl/${TORCH_WHEEL}" \
    && pip install --no-deps --only-binary=:all: --require-hashes -r /tmp/model.txt \
    && pip check \
    && useradd --create-home --uid 1000 moderator

# Copy the upstream model files without running its x86 image on ARM64.
COPY --from=ghcr.io/karammm/openmoderate:1.1.6@sha256:0cf9959b800d4ff8a99d1136a29e53d6040b30d85e41579e6c34f748d6abac57 --chown=1000:1000 /models /models
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/*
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

USER moderator

EXPOSE 8000
HEALTHCHECK CMD python -c "import json, sys, urllib.request; sys.exit(json.load(urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)).get('model_loaded') is not True)"
CMD : "${OPENMODERATE_API_KEY:?Set OPENMODERATE_API_KEY to start the moderation server}" \
    && exec openmoderate serve --host 0.0.0.0 --port 8000
