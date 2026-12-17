package app.howuliking;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.testcontainers.DockerClientFactory;
import org.testcontainers.images.builder.ImageFromDockerfile;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.ResourceReaper;

/** Exercise the same patched services as the development stack, including on a fresh checkout. */
public final class BetaTestImages {
    static final ImageFromDockerfile REDIS = image("redis");
    static final ImageFromDockerfile S3MOCK = image("s3mock");

    private BetaTestImages() {}

    // Resolve only for PostgreSQL tests, once per test JVM. Each context gets its own database.
    private static class Postgres {
        static final boolean FAST = "1".equals(System.getenv("HOWULIKING_FAST_POSTGRES")) && localDocker();
        static final String IMAGE = FAST ? buildPostgres() : image("postgres").get();
    }

    public static PostgreSQLContainer postgres() {
        var name = DockerImageName.parse(Postgres.IMAGE).asCompatibleSubstituteFor("postgres");
        var container = new PostgreSQLContainer(name);
        if (Postgres.FAST) {
            container.withTmpFs(Map.of("/var/lib/postgresql/data", "rw"))
                    .withEnv("POSTGRES_INITDB_ARGS", "--no-sync");
        }
        return container;
    }

    private static boolean localDocker() {
        var host = DockerClientFactory.instance().getTransportConfig().getDockerHost();
        return "unix".equals(host.getScheme()) && "/var/run/docker.sock".equals(host.getPath());
    }

    // BuildKit caches the Dockerfile layers. Label the temporary image for the same
    // Testcontainers cleanup session as its containers, even on an interrupted test.
    private static String buildPostgres() {
        var tag = "localhost/testcontainers/" + UUID.randomUUID();
        var command = new ArrayList<>(List.of("docker", "--context", "default", "buildx", "build",
                "--builder", "default", "--load", "--provenance=false", "--quiet", "--tag", tag));
        DockerClientFactory.DEFAULT_LABELS.forEach((key, value) -> command.add("--label=" + key + "=" + value));
        ResourceReaper.instance().getLabels().forEach((key, value) -> command.add("--label=" + key + "=" + value));
        command.add("-");
        Process build;
        try {
            build = new ProcessBuilder(command).redirectInput(dockerfile("postgres").toFile())
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.INHERIT).start();
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
        try {
            if (build.waitFor() != 0) throw new IllegalStateException("PostgreSQL test image build failed");
            return tag;
        } catch (InterruptedException failure) {
            build.destroyForcibly();
            Thread.currentThread().interrupt();
            throw new IllegalStateException(failure);
        }
    }

    private static Path dockerfile(String service) {
        return Path.of("..", "config", "images", service, "Dockerfile").toAbsolutePath();
    }

    private static ImageFromDockerfile image(String service) {
        return new ImageFromDockerfile().withDockerfile(dockerfile(service));
    }
}
