FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7
ARG OCR_DEVICE=cpu
ENV PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
WORKDIR /app
RUN case "$OCR_DEVICE" in \
      cuda) set -- onnxruntime-gpu==1.24.4 nvidia-cudnn-cu12==9.28.1.4 nvidia-cublas-cu12==12.9.3.13 nvidia-cuda-runtime-cu12==12.9.79 nvidia-cufft-cu12==11.4.1.4 ;; \
      cpu) set -- onnxruntime==1.24.4 ;; \
      *) exit 1 ;; \
    esac && pip install --no-cache-dir rapidocr==3.10.0 "$@"
RUN if [ "$OCR_DEVICE" = cuda ]; then \
      pip install --no-cache-dir nvidia-curand-cu12==10.3.10.19 && \
      find /usr/local/lib/python3.13/site-packages/nvidia -type d -name lib > /etc/ld.so.conf.d/ppocr-cuda.conf && ldconfig; \
    fi
COPY --chmod=0644 server.py .
# Prime and hash-check the model files at build time. Pods have no egress.
RUN OCR_DEVICE=cpu python server.py --prime && cd "$(python -c 'import rapidocr; print(rapidocr.__path__[0])')/models" && \
    echo '4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae  ch_PP-OCRv5_det_mobile.onnx' | sha256sum -c - && \
    echo 'c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8  en_PP-OCRv5_rec_mobile.onnx' | sha256sum -c -

# The image only installs packages at build time.
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libzstd1 \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge '1.5.7+dfsg-1+deb13u1' \
    && rm -rf /var/lib/apt/lists/* \
    && python -m pip check \
    && python -m pip uninstall -y pip \
    && rm -rf /usr/local/lib/python3.13/ensurepip
ENV OCR_DEVICE=$OCR_DEVICE
USER 10001:10001
EXPOSE 8090
CMD ["python", "server.py"]
