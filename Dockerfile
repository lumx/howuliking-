FROM docker.io/library/eclipse-temurin:25-jdk@sha256:ce2ef9d2d67a68de5e196d4de9d743327c44a10b57fe02ec39f572c652cacfd3 AS build
WORKDIR /build
COPY pom.xml ./
COPY backend/.mvn/ backend/.mvn/
COPY backend/mvnw backend/pom.xml backend/
COPY backend/openapi/ backend/openapi/
COPY backend/src/main/ backend/src/main/
COPY notification-events/pom.xml notification-events/
COPY notification-events/src/main/ notification-events/src/main/
COPY notification-service/pom.xml notification-service/
COPY notification-service/src/main/ notification-service/src/main/
COPY privacy-jobs/pom.xml privacy-jobs/
COPY privacy-jobs/src/main/ privacy-jobs/src/main/
COPY privacy-worker/pom.xml privacy-worker/
COPY privacy-worker/src/main/ privacy-worker/src/main/
COPY db-migrations/pom.xml db-migrations/
COPY db-migrations/src/main/ db-migrations/src/main/
RUN --mount=type=cache,target=/root/.m2 backend/mvnw -B -ntp -Dmaven.test.skip=true package

FROM docker.io/library/eclipse-temurin:25-jre@sha256:dfc3c9a1ed9f76349636383b3d207457dbf79738a392d6318a02a4f893931658 AS runtime
# The pinned Temurin base predates Ubuntu's glibc security update.
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libc6 libc-bin libc-gconv-modules-extra locales \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.43-2ubuntu2.8 \
    && rm -rf /var/lib/apt/lists/*
# The Java services run directly as UID 10001 and need no supervisor or account tools.
RUN apt-get purge -y adduser login passwd login.defs \
    && rm -f /usr/bin/pebble \
    && apt-get check
WORKDIR /app
COPY scripts/container-readiness /usr/local/bin/readiness
USER 10001
ENTRYPOINT ["java", "-Djava.awt.headless=true", "-jar", "/app/app.jar"]

FROM runtime AS migrate
COPY --from=build /build/db-migrations/target/db-migrations-*-runner.jar app.jar

FROM runtime AS notification-service
COPY --from=build /build/notification-service/target/notification-service-*.jar app.jar
USER root
RUN install -d -o 10001 /notification-logs
USER 10001
EXPOSE 8081

FROM runtime AS api-base
COPY --from=build /build/backend/target/how-u-liking-*.jar app.jar
USER root
RUN install -d -o 10001 /app-logs
USER 10001
EXPOSE 8080

FROM api-base AS api
ENV SPRING_PROFILES_INCLUDE=container

# Local Compose and synthetic text-moderation trials can fall back to local OCR.
FROM api-base AS api-local
USER root
RUN apt-get update \
    && apt-get install --no-install-recommends -y tesseract-ocr tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*
USER 10001

FROM api-local AS api-ocr
ENV SPRING_PROFILES_INCLUDE=container

FROM runtime AS privacy-worker
COPY --from=build /build/privacy-worker/target/privacy-worker-*.jar app.jar
EXPOSE 8082
