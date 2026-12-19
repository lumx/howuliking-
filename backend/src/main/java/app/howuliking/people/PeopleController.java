package app.howuliking.people;

import java.util.List;
import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.GroupEditsApi;
import app.howuliking.generated.api.GroupsApi;
import app.howuliking.generated.api.PeopleApi;
import app.howuliking.generated.model.FriendDecision;
import app.howuliking.generated.model.FriendLink;
import app.howuliking.generated.model.FriendLinkPreview;
import app.howuliking.generated.model.FriendRequest;
import app.howuliking.generated.model.FriendRequestInput;
import app.howuliking.generated.model.Group;
import app.howuliking.generated.model.GroupEdit;
import app.howuliking.generated.model.GroupInput;
import app.howuliking.generated.model.GroupPage;
import app.howuliking.generated.model.Person;
import app.howuliking.generated.model.PersonLookup;
import app.howuliking.generated.model.PersonPage;
import app.howuliking.generated.model.RequestPage;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

/** HTTP adapter for the generated people and groups contracts. */
@RestController
public class PeopleController implements PeopleApi, GroupsApi, GroupEditsApi {
    private final FriendRequests requests;
    private final Friendships friendships;
    private final FriendGroups groups;
    private final FriendLinks links;
    private final Blocks blocks;
    private final PeopleMapper mapper;
    private final ProfileDirectory profiles;
    private final AccountService accounts;

    private final String publicUrl;

    public PeopleController(FriendRequests requests, Friendships friendships,
            FriendGroups groups, FriendLinks links, Blocks blocks,
            ProfileDirectory profiles, AccountService accounts, PeopleMapper mapper,
            @Value("${rating.public-url}") String publicUrl) {
        this.publicUrl = trimTrailingSlash(publicUrl);
        this.mapper = mapper;
        this.requests = requests;
        this.friendships = friendships;
        this.groups = groups;
        this.links = links;
        this.blocks = blocks;
        this.profiles = profiles;
        this.accounts = accounts;
    }

    @Override
    public ResponseEntity<PersonPage> pageFriends(String q, String cursor, UUID groupId, Boolean membersOnly) {
        UUID owner = accounts.requireCurrentTerms();
        boolean roster = Boolean.TRUE.equals(membersOnly);
        var page = profiles.friendsPage(owner, q, cursor, groupId, roster);
        var result = new PersonPage(page.items()).nextCursor(page.nextCursor());
        if (roster && groupId != null && cursor == null) result.group(profiles.groupSummary(owner, groupId));
        return ResponseEntity.ok(result);
    }

    @Override
    public ResponseEntity<RequestPage> pageRequests(String q, String cursor, UUID requestId) {
        var page = profiles.requestsPage(accounts.requireCurrentTerms(), q, cursor, requestId);
        return ResponseEntity.ok(new RequestPage(page.items()).nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<PersonPage> pageBlocks(String q, String cursor) {
        var page = profiles.blocksPage(accounts.requireCurrentTerms(), q, cursor);
        return ResponseEntity.ok(new PersonPage(page.items()).nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<GroupPage> pageGroups(String q, String cursor) {
        var page = profiles.groupsPage(accounts.requireCurrentTerms(), q, cursor);
        return ResponseEntity.ok(new GroupPage(page.items()).nextCursor(page.nextCursor()));
    }

    @Override
    public ResponseEntity<PersonLookup> lookupPerson(String username) {
        return ResponseEntity.of(profiles.lookup(accounts.ensureCurrentAccount(), username));
    }

    @Override
    public ResponseEntity<List<PersonLookup>> searchPeople(String q) {
        return ResponseEntity.ok(profiles.search(accounts.requireCurrentTerms(), q));
    }

    @Override
    public ResponseEntity<FriendRequest> sendFriendRequest(FriendRequestInput input) {
        return ResponseEntity.ok(mapper.friendRequest(requests.request(accounts.ensureCurrentAccount(), input.getRecipientId())));
    }

    @Override
    public ResponseEntity<FriendRequest> decideFriendRequest(UUID id, FriendDecision decision) {
        return ResponseEntity.ok(mapper.friendRequest(requests.decide(accounts.ensureCurrentAccount(), id, mapper.action(decision.getDecision()))));
    }

    @Override
    public ResponseEntity<Void> removeFriend(UUID id) {
        friendships.removeFriend(accounts.ensureCurrentAccount(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> blockPerson(UUID id) {
        blocks.block(accounts.ensureCurrentAccount(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> unblockPerson(UUID id) {
        blocks.unblock(accounts.ensureCurrentAccount(), id);
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<FriendLink> createFriendLink() {
        FriendLinkView link = links.createFriendLink(accounts.ensureCurrentAccount());
        return ResponseEntity.ok(new FriendLink(publicUrl + "/f/" + link.token(), link.expiresAt()));
    }

    @Override
    public ResponseEntity<FriendLinkPreview> getFriendLink(String token) {
        return ResponseEntity.ok(mapper.friendLinkPreview(links.friendLink(accounts.ensureCurrentAccount(), token)));
    }

    @Override
    public ResponseEntity<Person> acceptFriendLink(String token) {
        return ResponseEntity.ok(mapper.person(links.acceptFriendLink(accounts.ensureCurrentAccount(), token).creator()));
    }

    @Override
    public ResponseEntity<Group> createGroup(GroupInput input, String idempotencyKey) {
        UUID owner = accounts.requireCurrentTerms();
        return ResponseEntity.ok(mapper.group(groups.createGroup(owner, mapper.request(input),
                idempotencyKey)));
    }

    @Override
    public ResponseEntity<Group> getGroup(UUID id) {
        return ResponseEntity.ok(mapper.group(groups.getGroup(accounts.ensureCurrentAccount(), id)));
    }

    @Override
    public ResponseEntity<Void> editGroup(UUID id, GroupEdit input) {
        UUID owner = accounts.requireCurrentTerms();
        if (input.getReplacement() != null) {
            groups.updateGroup(owner, id, mapper.request(input.getReplacement()));
        } else {
            groups.editMembers(owner, id, mapper.changes(input.getDelta()));
        }
        return ResponseEntity.noContent().build();
    }

    @Override
    public ResponseEntity<Void> deleteGroup(UUID id) {
        groups.deleteGroup(accounts.ensureCurrentAccount(), id);
        return ResponseEntity.noContent().build();
    }

    private static String trimTrailingSlash(String value) {
        if (value == null || value.isBlank()) return "http://localhost:8080";
        int end = value.length();
        while (end > 0 && value.charAt(end - 1) == '/') end--;
        return value.substring(0, end);
    }
}
