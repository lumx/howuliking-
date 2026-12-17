package app.howuliking;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** SQL tools and additional connections must address the container's own default database. */
@TestPropertySource(properties = "test.postgres.templates=false")
abstract class ContainerActivityApiFixture extends ActivityApiFixture {
    @Autowired PostgreSQLContainer postgres;
}
