package app.howuliking;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.UUID;

import com.zaxxer.hikari.HikariDataSource;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class ProductAnalyticsExportTest extends ContainerActivityApiFixture {
    @Test
    void releasesPrimaryBeforeFinalBatchAndBoundsLargeSnapshots() throws Exception {
        var owner = profile(UUID.randomUUID(), "exporttimer");
        var audience = jdbc.sql("""
                insert into product_consent(account_id,enabled,notice_version,changed_at)
                values (:owner,true,2,now()-interval '1 minute') returning audience_id
                """).param("owner", owner).query(UUID.class).single();
        var destination = mock(Connection.class);
        var write = mock(PreparedStatement.class);
        when(destination.prepareStatement(anyString())).thenReturn(write);
        var meters = new SimpleMeterRegistry();
        try (var source = new HikariDataSource()) {
            source.setJdbcUrl(postgres.getJdbcUrl());
            source.setUsername(postgres.getUsername());
            source.setPassword(postgres.getPassword());
            source.setMaximumPoolSize(1);
            source.setSchema(jdbc.sql("select current_schema()").query(String.class).single());
            var export = new ProductAnalyticsExport(source, "", "", "", UUID.randomUUID(), new MockEnvironment(), meters);
            var active = new ArrayList<Integer>();
            when(write.executeBatch()).thenAnswer(call -> {
                active.add(source.getHikariPoolMXBean().getActiveConnections());
                return new int[0];
            });
            var ids = new Object[]{audience};
            assertThat(export.stageSnapshot(destination, false, ids)).isZero();
            verify(write, never()).executeBatch();
            insertEvents(owner, 256);
            assertThat(export.stageSnapshot(destination, false, ids)).isEqualTo(256);
            assertThat(active).containsExactly(0);
            insertEvents(owner, 1);
            assertThat(export.stageSnapshot(destination, true, ids)).isEqualTo(257);
            assertThat(active).containsExactly(0, 1, 0);
            verify(write, times(513)).addBatch();
            doThrow(new SQLException("destination unavailable")).when(write).executeBatch();
            assertThatThrownBy(() -> export.stageSnapshot(destination, true, ids)).isInstanceOf(SQLException.class);
            assertThat(source.getHikariPoolMXBean().getActiveConnections()).isZero();
            for (var metric : new String[]{"acquire", "primary"}) {
                assertThat(meters.get("rating.analytics.export." + metric).tag("mode", "full").timer().count()).isEqualTo(2);
            }
        }
    }

    private void insertEvents(UUID owner, int count) {
        jdbc.sql("""
                insert into product_events(account_id,event_id,name,platform,build,occurred_at)
                select :owner, gen_random_uuid(), 'BELL_OPEN', 'IOS', '1.0.0', now() from generate_series(1,:count)
                """).param("owner", owner).param("count", count).update();
    }
}
