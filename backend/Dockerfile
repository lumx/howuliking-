FROM docker.io/library/eclipse-temurin:25-jdk@sha256:ce2ef9d2d67a68de5e196d4de9d743327c44a10b57fe02ec39f572c652cacfd3 AS build
WORKDIR /build
COPY pom.xml ./
COPY backend/.mvn/ backend/.mvn/
COPY backend/mvnw backend/pom.xml backend/
COPY backend/openapi/ backend/openapi/
COPY backend/src/main/ backend/src/main/
COPY notification-events/ notification-events/
COPY notification-service/pom.xml notification-service/pom.xml
RUN backend/mvnw -f pom.xml -B -ntp -pl backend -am -Dmaven.test.skip=true package

FROM docker.io/library/eclipse-temurin:25-jre@sha256:4ed132f6832e9804b123e89a849a7b4502756ae64a4ee08ebab939d9d5d0a9fa
WORKDIR /app
COPY --from=build /build/backend/target/how-u-liking-*.jar app.jar
ENV SPRING_PROFILES_INCLUDE=container
USER 10001
EXPOSE 8080
ENTRYPOINT ["java", "-Djava.awt.headless=true", "-jar", "app.jar"]
