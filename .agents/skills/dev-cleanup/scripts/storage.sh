#!/usr/bin/env bash
# Read-only inventory of direct checkouts and common cache paths.
set -eu
shopt -s nullglob
export LC_ALL=C GIT_OPTIONAL_LOCKS=0
unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
df -hT / "$HOME" "$PWD"
echo 'Git object stores (shared stores counted once)'
declare -A seen=()
for marker in "${1:-$HOME/Git}"/*/.git; do
    repo=${marker%/.git}
    if [[ -L $repo || -L $marker ]] || ! common=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir 2>/dev/null); then
        printf 'Skipped %q\n' "$repo"
        continue
    fi
    [[ -z ${seen["$common"]+yes} ]] || continue
    seen["$common"]=1
    printf '%q ' "$repo"
    git -C "$repo" count-objects -vH 2>/dev/null |
        awk '/^(count|size|packs|size-pack|prune-packable|garbage|size-garbage):/ {printf "%s  ", $0} END {print ""}'
    if ((PIPESTATUS[0])); then echo 'Git inventory unavailable'; fi
    if [[ -d $common/lfs/objects ]]; then du -xsh -- "$common/lfs/objects" || echo 'Incomplete LFS size'; fi
done
if ((${#seen[@]} == 0)); then echo 'No readable checkouts found'; fi

cache=${XDG_CACHE_HOME:-$HOME/.cache}
gradle=${GRADLE_USER_HOME:-$HOME/.gradle}
cargo=${CARGO_HOME:-$HOME/.cargo}
echo 'Cache footprints at common paths (verify manager settings before cleanup)'
for path in "$gradle"/{caches,wrapper/dists} "$HOME"/.m2/repository "${npm_config_cache:-$HOME/.npm}/_cacache" \
    "${XDG_DATA_HOME:-$HOME/.local/share}/pnpm/store" "$cache"/{pip,uv,pnpm,go-build,libdnf5} \
    "$cargo"/{git,registry} /var/cache/{dnf,libdnf5}; do
    [[ -d $path && ! -L $path ]] || continue
    du -xsh -- "$path" 2>/dev/null || echo '  Partial or unavailable size'
done
echo 'Readable Fedora RPM downloads (subset of system cache)'
find /var/cache/libdnf5 -xdev -type f -name '*.rpm' -printf '%s\n' 2>/dev/null |
    awk '{bytes+=$1} END {printf "%d files, %.2f GiB logical size\n", NR, bytes/1073741824}'
if ((PIPESTATUS[0])); then echo 'Incomplete RPM scan, missing or unreadable directories'; fi
