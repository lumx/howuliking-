package app.howuliking.activity;

import java.util.UUID;

import app.howuliking.ConditionalResponse;
import app.howuliking.generated.api.ActivityApi;
import app.howuliking.generated.model.ActivityFeedView;
import app.howuliking.generated.model.ActivityPage;
import app.howuliking.generated.model.ActivityUnreadCount;
import app.howuliking.generated.model.DeviceInput;
import app.howuliking.generated.model.DeviceStatus;
import app.howuliking.generated.model.NotificationPreferenceChange;
import app.howuliking.generated.model.NotificationPreferences;
import app.howuliking.generated.model.RoundStatusFilter;
import app.howuliking.generated.model.VotingSort;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ActivityController implements ActivityApi {
    private final ActivityFeed feed;
    private final PushSettings push;
    private final ConditionalResponse conditional;

    ActivityController(ActivityFeed feed, PushSettings push, ConditionalResponse conditional) {
        this.feed = feed;
        this.push = push;
        this.conditional = conditional;
    }

    @Override
    public ResponseEntity<ActivityPage> listActivityFeed(ActivityFeedView view, String cursor, String q, String ifNoneMatch,
            RoundStatusFilter status, VotingSort votingSort, Boolean includeAllVotesIn, Boolean includeRoundDelivery,
            Boolean includeDataExports, Boolean includeModeration, Boolean includeApprovals) {
        var filters = ActivityFilters.forFeed(view, includeAllVotesIn, includeRoundDelivery,
                includeDataExports, includeModeration, includeApprovals);
        return conditional.of(feed.page(view, cursor, q, status, votingSort, filters));
    }

    @Override
    public ResponseEntity<ActivityPage> openActivityInbox(Boolean includeAllVotesIn, Boolean includeRoundDelivery,
            Boolean includeDataExports, Boolean includeModeration, Boolean includeApprovals) {
        var filters = ActivityFilters.forFeed(ActivityFeedView.NOTIFICATIONS, includeAllVotesIn, includeRoundDelivery,
                includeDataExports, includeModeration, includeApprovals);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(feed.openInbox(filters));
    }

    @Override
    public ResponseEntity<ActivityUnreadCount> getActivityUnreadCount(Boolean includeAllVotesIn, Boolean includeRoundDelivery,
            Boolean includeDataExports, Boolean includeModeration, Boolean includeApprovals) {
        var filters = ActivityFilters.forFeed(ActivityFeedView.NOTIFICATIONS, includeAllVotesIn, includeRoundDelivery,
                includeDataExports, includeModeration, includeApprovals);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new ActivityUnreadCount(feed.unreadCount(filters)));
    }

    @Override
    public ResponseEntity<Void> markActivityRead(UUID id) {
        feed.markRead(id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<NotificationPreferences> getNotificationPreferences() {
        return ResponseEntity.ok(push.preferences());
    }

    @Override
    public ResponseEntity<NotificationPreferences> updateNotificationPreference(NotificationPreferenceChange change) {
        var changes = switch (change.getCategory()) {
            case FRIEND_ACTIVITY -> new PushSettings.Preferences(change.getEnabled(), null, null);
            case ROUND_INVITES -> new PushSettings.Preferences(null, change.getEnabled(), null);
            case ROUND_UPDATES -> new PushSettings.Preferences(null, null, change.getEnabled());
        };
        return ResponseEntity.ok(push.update(changes));
    }

    @Override
    public ResponseEntity<DeviceStatus> getDeviceStatus(UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(push.status(id));
    }

    @Override
    public ResponseEntity<Void> registerDevice(UUID id, DeviceInput input) {
        push.register(id, new PushSettings.Registration(input.getFcmToken(),
                Boolean.TRUE.equals(input.getSupportsModeration()), Boolean.TRUE.equals(input.getSupportsRoundDelivery())));
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> unregisterDevice(UUID id) {
        push.unregister(id);
        return ResponseEntity.noContent().build();
    }
}
