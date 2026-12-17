# Card service. The Oracle SDK is NOT copied into the runtime image: it arrives as the named build
# context "jcdk-sim" only to compile against, and is mounted read-only at /opt/jcdk-sim at runtime.
FROM eclipse-temurin:17-jdk AS build
WORKDIR /build
COPY --from=jcdk-sim client/AMService/amservice.jar client/COMService/socketprovider.jar /sdk/
COPY src ./src
RUN javac --release 17 -encoding UTF-8 -cp "/sdk/amservice.jar:/sdk/socketprovider.jar" \
      -d classes $(find src -name '*.java')

FROM eclipse-temurin:17-jre
RUN useradd --system --uid 10001 cardservice
COPY --from=build /build/classes /app/classes
USER cardservice
ENV CARD_SERVICE_PORT=8085 \
    LABCARD_CAP_PATH=/cap/SmartCardDemo.cap \
    LABCARD_CLIENT_PROPERTIES=/opt/jcdk-sim/samples/client.config.properties
EXPOSE 8085
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8085 && printf 'GET /health HTTP/1.0\\r\\n\\r\\n' >&3 && grep -q '\"up\"' <&3"]
CMD ["java", "-cp", "/app/classes:/opt/jcdk-sim/client/AMService/amservice.jar:/opt/jcdk-sim/client/COMService/socketprovider.jar", \
     "vn.lab.smartcard.service.CardServiceMain"]
