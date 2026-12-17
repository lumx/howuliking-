package app.howuliking.people;

import java.util.UUID;

import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.GroupEditsApi;
import app.howuliking.generated.model.GroupEdit;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class GroupEditsController implements GroupEditsApi {
    private final FriendGroups groups;
    private final AccountService accounts;
    private final PeopleMapper mapper;

    GroupEditsController(FriendGroups groups, AccountService accounts, PeopleMapper mapper) {
        this.groups = groups;
        this.accounts = accounts;
        this.mapper = mapper;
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
}
