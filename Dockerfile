FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY backend/pom.xml .
COPY backend/src src
RUN mvn -B verify

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/target/fraudguard-1.0.0.jar /app/fraudguard.jar
ENV PORT=8080 BIND_ADDRESS=0.0.0.0 COOKIE_SECURE=true
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-jar","/app/fraudguard.jar"]

