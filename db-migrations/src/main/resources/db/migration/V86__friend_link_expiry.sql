-- The product loop measures accepted links for 90 days. All other links
-- are needed only until expiry, including retries by the original recipient.
create index friend_links_expiry on friend_links(expires_at, token_hash)
    where not collection_enabled or accepted_at is null;
create index friend_links_measured_acceptance on friend_links(accepted_at, token_hash)
    where collection_enabled and accepted_at is not null;
