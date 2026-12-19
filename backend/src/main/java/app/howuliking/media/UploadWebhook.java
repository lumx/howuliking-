package app.howuliking.media;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/** A separate socket, never registered with the public Spring MVC router. */
@Component
@ConditionalOnProperty(name = "rating.photo-webhook.enabled", havingValue = "true")
public class UploadWebhook {
    private static final String PATH = "/internal/storage/upload";
    private static final int MAX_BYTES = 64 * 1024;
    private final MediaUploadJob worker;
    private final ObjectMapper json;
    private final MeterRegistry meters;
    private final Pattern key;
    private final byte[] authorization;
    private final InetSocketAddress address;
    private final ThreadPoolExecutor pool = new ThreadPoolExecutor(4, 4, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32), Thread.ofPlatform().name("upload-hook-", 0).factory());
    private HttpServer server;

    UploadWebhook(MediaUploadJob worker, ObjectMapper json, MeterRegistry meters,
                  @Value("${rating.storage-bucket}") String bucket,
                  @Value("${rating.photo-webhook.token}") String token,
                  @Value("${rating.photo-webhook.bind:127.0.0.1}") String bind,
                  @Value("${rating.photo-webhook.port:8082}") int port) {
        if (!token.matches("[A-Za-z0-9_-]{32,128}")) throw new IllegalArgumentException("Invalid upload webhook credential");
        this.worker = worker;
        this.json = json;
        this.meters = meters;
        this.address = new InetSocketAddress(bind, port);
        authorization = ("Bearer " + token).getBytes(StandardCharsets.US_ASCII);
        key = MediaStorageConfiguration.ObjectStore.photoKey("/buckets/" + bucket + "/staging/");
        for (String outcome : List.of("ready", "ignored", "denied", "invalid", "error"))
            meters.counter("rating.photo.webhook", "outcome", outcome);
    }

    @PostConstruct
    void start() throws IOException {
        server = HttpServer.create(address, 32);
        server.setExecutor(pool);
        server.createContext("/", this::handle);
        server.start();
    }

    @PreDestroy
    void stop() {
        if (server != null) server.stop(0);
        pool.shutdownNow();
    }

    public int port() { return server.getAddress().getPort(); }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            String result;
            try {
                result = receive(exchange);
            } catch (JacksonException invalid) {
                result = "invalid";
            } catch (RuntimeException failure) {
                result = "error";
            }
            meters.counter("rating.photo.webhook", "outcome", result).increment();
            exchange.sendResponseHeaders(switch (result) {
                case "denied" -> 403;
                case "invalid" -> 400;
                case "error" -> 503;
                default -> 204;
            }, -1);
        }
    }

    private String receive(HttpExchange exchange) throws IOException {
        var auth = exchange.getRequestHeaders().get("Authorization");
        if (!"POST".equals(exchange.getRequestMethod()) || !PATH.equals(exchange.getRequestURI().toString())
                || auth == null || auth.size() != 1
                || !MessageDigest.isEqual(authorization, auth.getFirst().getBytes(StandardCharsets.UTF_8))) return "denied";
        byte[] body = exchange.getRequestBody().readNBytes(MAX_BYTES + 1);
        if (body.length > MAX_BYTES) return "invalid";
        var event = json.readTree(body);
        var type = event.path("event_type").asString("");
        var match = key.matcher(event.path("key").asString(""));
        if (!("create".equals(type) || "update".equals(type)) || !match.matches()) return "invalid";
        return worker.transferReady(UUID.fromString(match.group(1))) ? "ready" : "ignored";
    }
}
