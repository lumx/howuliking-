FROM docker.io/library/eclipse-temurin:25-jdk@sha256:ce2ef9d2d67a68de5e196d4de9d743327c44a10b57fe02ec39f572c652cacfd3
WORKDIR /app
COPY app.jar app.jar
USER 10001
ENTRYPOINT ["java","-Djava.awt.headless=true","-jar","app.jar"]
