package app.howuliking;

import io.micrometer.core.instrument.MeterRegistry;
import java.util.AbstractList;
import java.util.List;
import java.util.function.Function;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;

/** Compatibility for installed clients using the original whole-directory response. */
@Component
public class LegacyDirectory {
    private final MeterRegistry meters;

    public LegacyDirectory(MeterRegistry meters) {
        this.meters = meters;
    }

    public <T, R> ResponseEntity<List<R>> response(String operation, List<T> rows, Function<T, R> mapper) {
        meters.summary("rating.directory.legacy.rows", "operation", operation).record(rows.size());
        // Map as Jackson writes the array so a large legacy response needs only one materialized list.
        return ResponseEntity.ok(new AbstractList<>() {
            @Override public R get(int index) { return mapper.apply(rows.get(index)); }
            @Override public int size() { return rows.size(); }
        });
    }
}
