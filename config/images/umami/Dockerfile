FROM ghcr.io/umami-software/umami:3.5.1@sha256:3a7d6bc4a873db874c0674fd38cddb2507d416dc7beccacd19e2d196d02222a0
USER root
# Prisma uses this external package through pnpm's existing links. Its dependencies are unchanged.
RUN set -eu; \
    wget -qO /tmp/effect.tgz https://registry.npmjs.org/effect/-/effect-3.22.1.tgz; \
    node -e "const sum=require('crypto').createHash('sha512').update(require('fs').readFileSync('/tmp/effect.tgz')).digest('base64');if(sum!=='TNoXushmPOBAjJlthF5d2QwnX2xBPEtcNJr5XKNKbRLbDvBcOYkXlYDfvGfSA0zriwLFuCll5MDtNMAdZL17PQ==')process.exit(1)"; \
    pkg=/app/node_modules/.pnpm/effect@3.20.0/node_modules/effect; \
    test -f "$pkg/package.json"; rm -r "$pkg"; mkdir "$pkg"; tar -xzf /tmp/effect.tgz --strip-components=1 -C "$pkg"; \
    rm /tmp/effect.tgz; rm -rf /usr/local/lib/node_modules/pnpm; rm /usr/local/bin/pn /usr/local/bin/pnpm /usr/local/bin/pnpx /usr/local/bin/pnx
# Preserve upstream's three startup steps without shipping the build-time package manager.
ENV PATH="/app/node_modules/.bin:$PATH"
USER nextjs
CMD ["sh","-ec","node scripts/check-db.js && node scripts/update-tracker.js && exec node server.js"]
