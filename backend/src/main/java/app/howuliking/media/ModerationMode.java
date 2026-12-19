package app.howuliking.media;

import org.springframework.core.env.Environment;

/** One publication path per API instance. Existing profile flags are resolved at startup. */
public enum ModerationMode {
    SYNCHRONOUS, PRE_PUBLISH, OBSERVE, ASYNC;

    public static ModerationMode from(Environment environment) {
        boolean prePublish = environment.getProperty("rating.moderation.pre-publish", Boolean.class, false);
        boolean async = environment.getProperty("rating.moderation.async", Boolean.class, false);
        boolean observeOnly = environment.getProperty("rating.moderation.observe-only", Boolean.class, false);
        if (prePublish && (async || observeOnly
                || environment.getProperty("rating.moderation-enforcement.enabled", Boolean.class, false)
                || environment.getProperty("rating.moderation-shadow.enabled", Boolean.class, false))) {
            throw new IllegalStateException("Pre-publication checks require exclusive ownership of upload moderation.");
        }
        if (observeOnly
                && (environment.getProperty("rating.moderation.auto-remove", Boolean.class, false)
                || environment.getProperty("rating.moderation.hold-exhausted", Boolean.class, false))) {
            throw new IllegalStateException("Observation-only moderation cannot remove flagged items or hold incomplete checks.");
        }
        if (prePublish) return PRE_PUBLISH;
        if (async) return ASYNC; // An observation-only async rollout still has a separate reviewer.
        return observeOnly ? OBSERVE : SYNCHRONOUS;
    }

    boolean deferred() {
        return this == ASYNC || this == OBSERVE;
    }

    boolean recordsText() {
        return this == PRE_PUBLISH || this == OBSERVE;
    }
}
