FROM docker.io/library/python:3.12.16-slim-trixie@sha256:b18b261e1b4974b4f321451ad5251ded85abb22c2b8b262da527dda1d031ab30

ENV PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 OPENMODERATE_CACHE_DIR=/models HF_HOME=/models/hf HF_HUB_OFFLINE=1

ARG TORCH_WHEEL=cpu
RUN pip install "torch==2.15.0+${TORCH_WHEEL}" "torchvision==0.29.2+${TORCH_WHEEL}" --index-url "https://download.pytorch.org/whl/${TORCH_WHEEL}" \
    && pip install 'openmoderate[server]==1.1.6' 'open_clip_torch==4.2.2' \
    && useradd --create-home --uid 1000 moderator

# Copy the upstream model files without running its x86 image on ARM64.
COPY --from=ghcr.io/karammm/openmoderate:1.1.6@sha256:0cf9959b800d4ff8a99d1136a29e53d6040b30d85e41579e6c34f748d6abac57 --chown=1000:1000 /models /models
RUN apt-get update && apt-get -y upgrade && rm -rf /var/lib/apt/lists/* \
    && pip install 'setuptools==82.0.1' 'wheel==0.46.3' 'jaraco.context==6.1.0' && pip check
USER moderator

EXPOSE 8000
HEALTHCHECK CMD python -c "import json, sys, urllib.request; sys.exit(json.load(urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)).get('model_loaded') is not True)"
CMD : "${OPENMODERATE_API_KEY:?Set OPENMODERATE_API_KEY to start the moderation server}" \
    && exec openmoderate serve --host 0.0.0.0 --port 8000
