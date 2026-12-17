package app.howuliking.templates;


import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

import static org.mockito.Mockito.*;

class TemplateCompactionTest {
    @Test
    void idleChecksReachEightSecondsAndWorkRestoresOneSecondPolling() {
        var jdbc = mock(JdbcClient.class, RETURNS_DEEP_STUBS);
        var query = jdbc.sql("select compact_template_stats()").query(Integer.class);
        when(query.single()).thenReturn(0, 0, 0, 0, 1, 0);
        var directory = new TemplateDirectory(jdbc, null, null);
        for (int tick = 1; tick <= 22; tick++) directory.compactStats();
        verify(query, times(4)).single(); // 1, 3, 7, 15
        directory.compactStats();
        directory.compactStats();
        verify(query, times(6)).single(); // 23, 24
    }
}
