FROM maven:3.9-eclipse-temurin-25 AS build
WORKDIR /workspace
COPY pom.xml ./
RUN mvn -q -Dmaven.test.skip=true dependency:go-offline
COPY src ./src
RUN mvn -q -Dmaven.test.skip=true package

FROM eclipse-temurin:25-jre AS java-runtime

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=java-runtime /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk
ENV PATH="${JAVA_HOME}/bin:${PATH}"
COPY --from=build /workspace/target/*.jar app.jar
COPY scripts ./scripts
COPY src/main/resources/static ./src/main/resources/static
RUN groupadd --system dispatchlab \
    && useradd --system --gid dispatchlab dispatchlab \
    && chown -R dispatchlab:dispatchlab /app/src/main/resources/static
USER dispatchlab
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
