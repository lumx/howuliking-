package app.howuliking.people;

import java.util.List;
import java.util.UUID;

import app.howuliking.LegacyDirectory;
import app.howuliking.accounts.AccountService;
import app.howuliking.accounts.CurrentUser;
import app.howuliking.generated.api.GroupsApi;
import app.howuliking.generated.api.PeopleApi;
import app.howuliking.generated.model.FriendDecision;
import app.howuliking.generated.model.FriendLink;
import app.howuliking.generated.model.FriendRequest;
import app.howuliking.generated.model.FriendRequestInput;
import app.howuliking.generated.model.Group;
import app.howuliking.generated.model.GroupInput;
import app.howuliking.generated.model.PersonPage;
import app.howuliking.generated.model.RequestPage;
import app.howuliking.generated.model.GroupPage;
import app.howuliking.generated.model.GroupChanges;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.PersonLookup;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.RestController;

/** HTTP adapter for the generated people and groups contracts. */
@RestController
public class PeopleController implements PeopleApi, GroupsApi {
    private final PeopleService people;
    private final ProfileDirectory profiles;
    private final AccountService accounts;
    private final LegacyDirectory legacy;

    @Value("${rating.public-url}")
    private String publicUrl;

    public PeopleController(PeopleService people, ProfileDirectory profiles, AccountService accounts, LegacyDirectory legacy) {
        this.legacy = legacy;
        this.people = people;
        this.profiles = profiles;
        this.accounts = accounts;
    }

    private UUID user() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        return CurrentUser.accountId(authentication, accounts);
    }

    @Override
    public ResponseEntity<PersonPage> pageFriends(String q, String cursor, UUID groupId, Boolean membersOnly) {
        var page = people.friendsPage(accounts.requireTerms(user()), q, cursor, groupId, Boolean.TRUE.equals(membersOnly));
        return ResponseEntity.ok(new PersonPage(page.items()).nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<RequestPage> pageRequests(String q, String cursor, UUID requestId) {
        var page = people.requestsPage(accounts.requireTerms(user()), q, cursor, requestId);
        return ResponseEntity.ok(new RequestPage(page.items()).nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<PersonPage> pageBlocks(String q, String cursor) {
        var page = people.blocksPage(accounts.requireTerms(user()), q, cursor);
        return ResponseEntity.ok(new PersonPage(page.items()).nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<GroupPage> pageGroups(String q, String cursor) {
        var page = people.groupsPage(accounts.requireTerms(user()), q, cursor);
        return ResponseEntity.ok(new GroupPage(page.items()).nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<Void> editGroupMembers(UUID id, GroupChanges changes) {
        people.editMembers(accounts.requireTerms(user()), id, changes);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<PersonLookup> lookupPerson(String username) {
        return ResponseEntity.of(profiles.lookup(user(), username));
    }

    @Override
    public ResponseEntity<List<PersonLookup>> searchPeople(String q) {
        return ResponseEntity.ok(profiles.search(accounts.requireTerms(user()), q));
    }

    @Override
    public ResponseEntity<List<Person>> listFriends() {
        return legacy.response("friends", people.friends(user()), PeopleController::person);
    }

    @Override
    public ResponseEntity<List<FriendRequest>> listFriendRequests() {
        return legacy.response("requests", people.requests(user()), PeopleController::friendRequest);
    }

    @Override
    public ResponseEntity<FriendRequest> sendFriendRequest(FriendRequestInput input) {
        return ResponseEntity.ok(friendRequest(people.request(user(), input.getRecipientId())));
    }

    @Override
    public ResponseEntity<FriendRequest> decideFriendRequest(UUID id, FriendDecision decision) {
        return ResponseEntity.ok(friendRequest(people.decide(user(), id, decision.getDecision().getValue())));
    }

    @Override
    public ResponseEntity<Void> removeFriend(UUID id) {
        people.removeFriend(user(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<List<Person>> listBlocks() {
        return legacy.response("blocked", people.blocked(user()), PeopleController::person);
    }

    @Override
    public ResponseEntity<Void> blockPerson(UUID id) {
        people.block(user(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> unblockPerson(UUID id) {
        people.unblock(user(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<FriendLink> createFriendLink() {
        FriendLinkView link = people.createFriendLink(user(), trimTrailingSlash(publicUrl));
        return ResponseEntity.ok(new FriendLink(link.url(), link.expiresAt()));
    }

    @Override
    public ResponseEntity<Person> getFriendLink(String token) {
        return ResponseEntity.ok(person(people.friendLink(user(), token).creator()));
    }

    @Override
    public ResponseEntity<Person> acceptFriendLink(String token) {
        return ResponseEntity.ok(person(people.acceptFriendLink(user(), token).creator()));
    }

    @Override
    public ResponseEntity<List<Group>> listGroups() {
        return legacy.response("groups", people.groups(user()), PeopleController::group);
    }

    @Override
    public ResponseEntity<Group> createGroup(GroupInput input, String idempotencyKey) {
        UUID owner = accounts.requireTerms(user());
        return ResponseEntity.ok(group(people.createGroup(owner, new GroupRequest(input.getName(), input.getMemberIds()),
                idempotencyKey)));
    }

    @Override
    public ResponseEntity<Group> getGroup(UUID id) {
        return ResponseEntity.ok(group(people.getGroup(user(), id)));
    }

    @Override
    public ResponseEntity<Group> saveGroup(UUID id, GroupInput input) {
        UUID owner = accounts.requireTerms(user());
        return ResponseEntity.ok(group(people.updateGroup(owner, id, new GroupRequest(input.getName(), input.getMemberIds()))));
    }

    @Override
    public ResponseEntity<Void> deleteGroup(UUID id) {
        people.deleteGroup(user(), id);
        return ResponseEntity.noContent().build();
    }

    private static Person person(PersonView value) {
        return new Person(value.id(), value.displayName(), value.username()).avatarId(value.avatarId());
    }

    private static FriendRequest friendRequest(FriendRequestView value) {
        String state = "BLOCKED".equals(value.state()) ? "DECLINED" : value.state();
        return new FriendRequest(value.id(), person(value.sender()), person(value.recipient()),
            FriendRequest.StateEnum.fromValue(state), value.createdAt());
    }

    private static Group group(GroupView value) {
        return new Group(value.id(), value.name(), value.memberIds());
    }

    private static String trimTrailingSlash(String value) {
        if (value == null || value.isBlank()) return "http://localhost:8080";
        int end = value.length();
        while (end > 0 && value.charAt(end - 1) == '/') end--;
        return value.substring(0, end);
    }
}
