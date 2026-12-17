package app.howuliking;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

/** One fixed-delay task owns the counters. Other threads may request an earlier check. */
public final class IdlePoll {
    private final AtomicBoolean queued = new AtomicBoolean();
    private int interval = 1;
    private int skip;

    public void wake() {
        queued.set(true);
    }

    public void tick(BooleanSupplier check) {
        if (queued.getAndSet(false)) {
            interval = 1;
            skip = 0;
        }
        if (skip > 0) {
            skip--;
            return;
        }
        // Never rely on local hints for remote work. A failed check retries on the next tick.
        interval = check.getAsBoolean() ? 1 : Math.min(interval * 2, 8);
        skip = interval - 1;
    }
}
