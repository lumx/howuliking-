-- Assigned once at account creation from the signed, admin-only Kratos schema.
-- Keep the group on tombstones. Disabling access must never turn a reviewer into a tester.
alter table accounts add column store_review_group varchar(12)
    check (store_review_group ~ '^[0-9a-f]{12}$');

create function same_account_group(viewer uuid, other_account uuid) returns boolean
language sql stable strict parallel safe as $$
    select exists (
        select 1 from accounts a join accounts b on b.id = other_account
        where a.id = viewer and a.store_review_group is not distinct from b.store_review_group
    )
$$;

-- A review edit must neither reserve a tester's handle nor reveal whether it is taken.
create unique index ux_accounts_username_group_ci
    on accounts (lower(username), coalesce(store_review_group, ''))
    where username is not null and deleted_at is null;
drop index ux_accounts_username_ci;
