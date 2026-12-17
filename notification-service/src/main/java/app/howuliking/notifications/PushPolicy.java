package app.howuliking.notifications;

/** Shared by intent expansion and the last eligibility check before delivery.
 * a is the activity, n the preferences and p the device. Unknown kinds stay in-app.
 */
final class PushPolicy {
    private PushPolicy() {}

    static final String PREFERENCE = """
            case
                when a.kind in ('FRIEND_REQUEST','FRIEND_ACCEPTED') then coalesce(n.friend_activity, true)
                when a.kind in ('ROUND_INVITE','ROUND_REMINDER') then coalesce(n.round_invites, true)
                when a.kind in ('FIRST_BALLOT','ALL_VOTES_IN','ROUND_CLOSED','ROUND_SENT',
                                'MODERATION_DECISION','MODERATION_APPEAL_RESULT') then coalesce(n.round_updates, true)
                else false
            end
            """;

    static final String SUPPORTED = """
            (a.kind not in ('MODERATION_DECISION','MODERATION_APPEAL_RESULT') or p.supports_moderation)
            and (a.kind not in ('ROUND_SENT','ROUND_REMINDER') or p.supports_round_delivery)
            """;

    static final String DEADLINE = """
            a.created_at + case a.kind
                when 'ROUND_INVITE' then interval '7 days'
                when 'ROUND_SENT' then interval '30 minutes'
                else interval '24 hours'
            end
            """;
}
