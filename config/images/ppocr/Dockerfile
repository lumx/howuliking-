FROM docker.io/library/python:3.12.16-slim-trixie@sha256:b18b261e1b4974b4f321451ad5251ded85abb22c2b8b262da527dda1d031ab30 AS util-linux-fixes
COPY config/images/workstation-python/rebuild-util-linux /tmp/rebuild-util-linux
RUN sh /tmp/rebuild-util-linux

FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7
ARG OCR_DEVICE=cpu
ENV PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
WORKDIR /app
COPY config/images/ppocr/requirements-${OCR_DEVICE}.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --only-binary=:all: --require-hashes -r /tmp/requirements.txt
RUN if [ "$OCR_DEVICE" = cuda ]; then \
      find /usr/local/lib/python3.13/site-packages/nvidia -type d -name lib > /etc/ld.so.conf.d/ppocr-cuda.conf && ldconfig; \
    fi
COPY --chmod=0644 config/images/ppocr/server.py .
# Prime and hash-check the model files at build time. Pods have no egress.
RUN OCR_DEVICE=cpu python server.py --prime && cd "$(python -c 'import rapidocr; print(rapidocr.__path__[0])')/models" && \
    echo '4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae  ch_PP-OCRv5_det_mobile.onnx' | sha256sum -c - && \
    echo 'c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8  en_PP-OCRv5_rec_mobile.onnx' | sha256sum -c -

# The image only installs packages at build time.
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade \
      libc-bin libc6 libssl3t64 libzstd1 openssl openssl-provider-legacy \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.41-12+deb13u6 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libssl3t64)" ge 3.5.10-1~deb13u1 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge '1.5.7+dfsg-1+deb13u1' \
    && rm -rf /var/lib/apt/lists/* \
    && python -m pip check \
    && python -m pip uninstall -y pip \
    && rm -rf /usr/local/lib/python3.13/ensurepip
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

ENV OCR_DEVICE=$OCR_DEVICE
USER 10001:10001
EXPOSE 8090
CMD ["python", "server.py"]
