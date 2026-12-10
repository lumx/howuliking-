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

RUN set -eu; \
    for jar in jackson-core jackson-databind; do \
      wget -qO "BOOT-INF/lib/$jar-3.1.7.jar" "https://repo.maven.apache.org/maven2/tools/jackson/core/$jar/3.1.7/$jar-3.1.7.jar"; \
      rm "BOOT-INF/lib/$jar-3.1.5.jar"; \
    done; \
    echo '1c37cd61544eb6fd422ae5990edc28141c58e067354d45d914bfb2264012388642dc0a37527278a684c8be77947b6610aec9a198e993aa9f1aa41abe0d4564f3  BOOT-INF/lib/jackson-core-3.1.7.jar' | sha512sum -c -; \
    echo 'fe0b99b58de750a449286d12aa00c99bb0213f09ed082d1c5723bba1018f41738e8759e1e16f82cae70dfe91f42108fb5edbe6f121f0348b3df22be7f0d519e9  BOOT-INF/lib/jackson-databind-3.1.7.jar' | sha512sum -c -; \
    sed -i '/jackson-\(core\|databind\)-3\.1\.5/s/3\.1\.5/3.1.7/' BOOT-INF/classpath.idx

FROM docker.io/library/eclipse-temurin:25-jre@sha256:dfc3c9a1ed9f76349636383b3d207457dbf79738a392d6318a02a4f893931658
# The pinned Temurin base predates Ubuntu's glibc security update.
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libc6 libc-bin libc-gconv-modules-extra locales \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.43-2ubuntu2.8 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN mkdir /s3mockroot && chown 1000:1000 /s3mockroot
COPY --from=patch /app/ ./
USER 1000:1000
EXPOSE 9090 9191
ENTRYPOINT ["java","org.springframework.boot.loader.launch.JarLauncher"]
