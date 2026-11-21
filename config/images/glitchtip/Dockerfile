FROM docker.io/glitchtip/glitchtip:7.0.0@sha256:c245745b4179667da3aebd73fb8d4f1fd918f7d68ba07d1fd73ea688933b6e01
USER root
RUN echo 'certifi==2026.10.18 --hash=sha256:73191c47aaa79da394e8fee2dbc2ec827432cab56311122c9e47abf79e390f62' \
    | python -m pip install --no-cache-dir --no-deps --require-hashes --only-binary=:all: -r /dev/stdin
USER app:app
