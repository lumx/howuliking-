FROM docker.io/adobe/s3mock:5.2.3@sha256:ab01a6946750f451ca215a47e91030695b260e4003b8a5a6201d25029b8fca92 AS upstream
FROM docker.io/library/alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS patch
WORKDIR /app
COPY --from=upstream /workspace/ ./
RUN set -eu; \
    for component in core el websocket; do \
      jar="tomcat-embed-${component}"; \
      wget -qO "BOOT-INF/lib/${jar}-11.0.29.jar" "https://repo.maven.apache.org/maven2/org/apache/tomcat/embed/${jar}/11.0.29/${jar}-11.0.29.jar"; \
      rm "BOOT-INF/lib/${jar}-11.0.24.jar"; \
    done; \
    printf '%s\n' \
      'ded21a113ae5f1613bf86dbf6a66af415eaa7d998405256d7db35af159fcc86cdb583433ab39f5f8c6b266cd5bdafbb1ec10751b2d5a150ff99502bdc2efeeab  BOOT-INF/lib/tomcat-embed-core-11.0.29.jar' \
      'b50308560ae3132f0a5f9259811be5513126bbaa134d52084f54725133389175bfaeb896693c2078f755cf82118793a9808e47a0118310ba29d0596dc34114ba  BOOT-INF/lib/tomcat-embed-el-11.0.29.jar' \
      '24b44f139aca0321dc81be723454de4605b9ef72d056922c31c94a155a950efe2f2f9d07442a39f17c53f20e5bec9beaa95e23411193d4578dcc8439133d2f8d  BOOT-INF/lib/tomcat-embed-websocket-11.0.29.jar' \
      | sha512sum -c -; \
    sed -i '/tomcat-embed-/s/11\.0\.24\.jar/11.0.29.jar/' BOOT-INF/classpath.idx

FROM docker.io/library/eclipse-temurin:25-jre@sha256:4ed132f6832e9804b123e89a849a7b4502756ae64a4ee08ebab939d9d5d0a9fa
WORKDIR /app
RUN mkdir /s3mockroot && chown 1000:1000 /s3mockroot
COPY --from=patch /app/ ./
USER 1000:1000
EXPOSE 9090 9191
ENTRYPOINT ["java","org.springframework.boot.loader.launch.JarLauncher"]
