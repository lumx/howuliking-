package app.howuliking;

import java.nio.file.Path;
import org.testcontainers.images.builder.ImageFromDockerfile;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/** Exercise the same patched services as the development stack, including on a fresh checkout. */
public final class BetaTestImages {
    private static final ImageFromDockerfile POSTGRES = image("postgres");
    static final ImageFromDockerfile REDIS = image("redis");
    static final ImageFromDockerfile S3MOCK = image("s3mock");

    private BetaTestImages() {}

    public static PostgreSQLContainer postgres() {
        DockerImageName name = DockerImageName.parse(POSTGRES.get()).asCompatibleSubstituteFor("postgres");
        return new PostgreSQLContainer(name);
    }

    private static ImageFromDockerfile image(String service) {
        Path dockerfile = Path.of("..", "config", "images", service, "Dockerfile").toAbsolutePath();
        return new ImageFromDockerfile().withDockerfile(dockerfile);
    }
}
