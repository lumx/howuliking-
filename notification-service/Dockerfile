FROM docker.io/library/eclipse-temurin:25-jre@sha256:4ed132f6832e9804b123e89a849a7b4502756ae64a4ee08ebab939d9d5d0a9fa
WORKDIR /app
COPY target/notification-service-*.jar app.jar
RUN mkdir /notification-logs && chown 10001 /notification-logs
USER 10001
ENTRYPOINT ["java", "-jar", "app.jar"]
