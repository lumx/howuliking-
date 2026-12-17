package app.howuliking;

import java.sql.SQLException;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.assertj.core.api.Assertions.assertThat;

class PostgresTemplatesTest {
    @Test
    void clonesStartCleanAndKeepHistoriesSeparate() throws SQLException {
        for (boolean rewrite : new boolean[]{false, true, true, false}) {
            var server = PostgresTemplates.server;
            var jdbc = new JdbcTemplate(new DriverManagerDataSource(
                    PostgresTemplates.fresh(rewrite), server.getUsername(), server.getPassword()));
            String schema = rewrite ? "howuliking_v2" : "howuliking";
            String other = rewrite ? "howuliking" : "howuliking_v2";
            assertThat(jdbc.queryForObject("""
                    select to_regclass(? || '.accounts') is not null and to_regnamespace(?) is null
                        and to_regclass('public.clone_marker') is null
                    """, Boolean.class, schema, other)).isTrue();
            jdbc.execute("create table public.clone_marker(id int)");
        }
    }
}
