# Beta analytics decisions

<a id="open-decision-before-collecting-beta-measurements"></a>

## Scope of beta measurement

On 9 December the owner enabled [opt-in measurement](../adr/todo/0006-beta-product-analytics.md) for invited adults in EU member states and Kosovo. Keep raw analytics events for at most 90 days. Product events and committed-action reports require an explicit post-sign-in account choice. Review notices, disclosures, retention and operators for each additional market before expansion. App diagnostics and installation-level crash reporting already have their own choices. Record the production decision separately under R4. [Privacy ADR](../adr/todo/0003-privacy-and-gdpr.md) · [Release checklist](../../TODO.md)

## What the beta should measure

Start with invitations that lead to a submitted vote, ballot readiness, repeat hosting and feature use. Use facilitated sessions for first launch and sign-in. [Measurement plan](../adr/todo/0006-beta-product-analytics.md) · [Weekly SQL](../../scripts/analytics/beta-product-loop.sql)

## Push notification analytics

Distinguish provider acceptance, an authenticated tap and a newly committed vote. Attribute a vote only to a matching native invitation visit during the same active consent grant. Keep push delivery and crash diagnostics independent of analytics consent. [Sender decision](../adr/done/0005-push-notification-service.md) · [Umami setup](../runbooks/umami.md)

[Full record at 3d6a930](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/research/beta-analytics.md)
