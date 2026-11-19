package app.howuliking.rounds;

import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class RoundSummaries {
    private final JdbcClient jdbc;

    RoundSummaries(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public void refresh(UUID id) {
        jdbc.sql("select 1 from refresh_round_summary(:id)").param("id", id).query(Integer.class).single();
    }
}
