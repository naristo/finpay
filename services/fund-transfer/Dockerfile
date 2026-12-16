FROM maven:3.9.9-eclipse-temurin-17 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN mvn -B -DskipTests package

FROM eclipse-temurin:17-jre-jammy
RUN useradd --system --create-home --uid 10001 appuser \
    && apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSL --retry 3 -o /opt/splunk-otel-javaagent.jar \
        https://github.com/signalfx/splunk-otel-java/releases/download/v2.34.0/splunk-otel-javaagent.jar \
    && echo "1f75a2cd4487e846658d73f5054431acbc01d10c9eff7c639f5101fa45a6cf70  /opt/splunk-otel-javaagent.jar" | sha256sum -c - \
    && chmod 644 /opt/splunk-otel-javaagent.jar \
    && apt-get purge -y curl \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/target/fund-transfer.jar /app/fund-transfer.jar
USER appuser
EXPOSE 8081
ENTRYPOINT ["java", "-javaagent:/opt/splunk-otel-javaagent.jar", "-Xms128m", "-Xmx512m", "-jar", "/app/fund-transfer.jar"]
