local session = std.extVar('session');
local address = session.identity.traits.email;
local verified = std.filter(
  function(entry) entry.via == 'email' && entry.verified && entry.value == address,
  std.get(session.identity, 'verifiable_addresses', [])
);

{
  claims: std.extVar('claims') + {
    aud: ['authenticated'],
    aal: session.authenticator_assurance_level,
    sid: session.id,
    session_end: session.expires_at,
    email_code_at: [
      authentication.completed_at
      for authentication in std.get(session, 'authentication_methods', [])
      if authentication.method == 'code'
    ],
  } + (if std.get(session.identity, 'schema_id', '') == 'store-review' then {
    store_review: address,
    review_password_at: [
      authentication.completed_at
      for authentication in std.get(session, 'authentication_methods', [])
      if authentication.method == 'password'
    ],
  } else {}) + (if std.length(verified) > 0 then { email: address } else {}),
}
