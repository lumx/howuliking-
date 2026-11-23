FROM docker.io/library/postgres:17-alpine3.24@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32
# Keep the upstream entrypoint and data format. Alpine builds gosu with a patched Go toolchain.
RUN apk upgrade --no-cache && apk add --no-cache gosu=1.19-r6 && rm /usr/local/bin/gosu && gosu postgres id -u
