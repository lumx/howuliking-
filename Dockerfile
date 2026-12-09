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

FROM docker.io/library/eclipse-temurin:25-jre@sha256:4ed132f6832e9804b123e89a849a7b4502756ae64a4ee08ebab939d9d5d0a9fa AS runtime
WORKDIR /app
COPY scripts/container-readiness /usr/local/bin/readiness
USER 10001
ENTRYPOINT ["java", "-Djava.awt.headless=true", "-jar", "/app/app.jar"]

FROM runtime AS api-runtime
USER root
RUN apt-get update \
    && apt-get install --no-install-recommends -y tesseract-ocr tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*
USER 10001

FROM runtime AS migrate
COPY --from=build /build/db-migrations/target/db-migrations-*-runner.jar app.jar

FROM runtime AS notification-service
COPY --from=build /build/notification-service/target/notification-service-*.jar app.jar
USER root
RUN install -d -o 10001 /notification-logs
USER 10001
EXPOSE 8081

FROM api-runtime AS api-local
COPY --from=build /build/backend/target/how-u-liking-*.jar app.jar
USER root
RUN install -d -o 10001 /app-logs
USER 10001
EXPOSE 8080

FROM api-local AS api
ENV SPRING_PROFILES_INCLUDE=container

FROM runtime AS privacy-worker
COPY --from=build /build/privacy-worker/target/privacy-worker-*.jar app.jar
EXPOSE 8082
