alter table templates add column moderation_removed boolean not null default false;

-- Older moderation removals left their public token behind, while ordinary
-- owner unpublishes have always cleared it. Preserve that distinction.
update templates
set moderation_removed = true, public_token = null, updated_at = now()
where visibility = 'UNPUBLISHED' and public_token is not null;
