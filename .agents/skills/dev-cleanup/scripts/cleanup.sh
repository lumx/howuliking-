#!/usr/bin/env bash
# Interactive selection or a single named target.
set -euo pipefail
usage() {
    echo 'Usage: bash cleanup.sh (menu) OR bash cleanup.sh audit OR bash cleanup.sh {uv|npm|pnpm|fedora|git REPO} [--apply]' >&2
    exit 2
}
if (($# == 0)); then
    script=$(realpath -- "$0")
    cat <<'MENU'
What would you like to do? Enter one or more names separated by spaces.
  audit    Show disk usage only
  uv       Prune unused Python cache entries
  npm      Verify the npm cache and collect garbage
  pnpm     Prune the shared pnpm store
  git      Run automatic maintenance on one trusted checkout
  fedora   Clear all cached RPM downloads, including recent ones
  docker   Review Docker images only
  podman   Review Podman images only
Press Enter to cancel. Skip busy tools, offline dependencies and staged upgrades.
MENU
    read -r -p '> ' -a choices || exit 0
    (("${#choices[@]}")) || exit 0
    declare -A selected=()
    targets=()
    for item in "${choices[@]}"; do
        case "$item" in
            audit|uv|npm|pnpm|git|fedora|docker|podman) ;;
            *) usage ;;
        esac
        [[ -z ${selected[$item]+yes} ]] || continue
        selected[$item]=1
        targets+=("$item")
    done
    if [[ -v selected[audit] && ${#targets[@]} != 1 ]]; then usage; fi
    actions=()
    for item in "${targets[@]}"; do
        case "$item" in
            audit) exec bash "$script" audit ;;
            docker|podman) python3 "$(dirname "$script")/images.py" "$item"; continue ;;
            git) read -r -p 'Absolute checkout path under ~/Git (blank cancels): ' repo || exit 0
                 [[ -n $repo ]] || exit 0
                 bash "$script" git "$repo" ;;
            *) bash "$script" "$item" ;;
        esac
        actions+=("$item")
    done
    ((${#actions[@]})) || exit 0
    read -r -p "Apply ${actions[*]}? Type yes to proceed: " answer || exit 0
    [[ $answer == yes ]] || exit 0
    for item in "${actions[@]}"; do
        if [[ $item == git ]]; then bash "$script" git "$repo" --apply
        else bash "$script" "$item" --apply; fi
    done
    exit 0
fi
target=$1
if (($#)); then shift; fi
case "$target" in
    audit)
        (($# == 0)) || usage
        exec bash "$(dirname "$0")/storage.sh" ;;
    uv) cmd=(uv cache prune) ;;
    npm) cmd=(npm cache verify) ;;
    pnpm)
        store="$HOME/.local/share/pnpm/store"
        [[ -d $store/v11 && ! -L $store && ! -L $store/v11 ]] || { echo 'Expected user store missing or linked' >&2; exit 1; }
        cd "$HOME"
        export COREPACK_ENABLE_NETWORK=0
        cmd=(corepack pnpm@12.4.1 store prune --store-dir "$store") ;;
    git)
        (($# >= 1)) || usage
        repo=$(realpath -e -- "$1")
        shift
        [[ -d $repo && -e $repo/.git && $repo == "$HOME/Git/"* ]] || usage
        unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
        [[ $(git -C "$repo" rev-parse --show-toplevel) == "$repo" ]] || usage
        cmd=(git -C "$repo" maintenance run --auto --no-detach --task=gc) ;;
    fedora)
        echo 'Clears all cached system RPM downloads, including recent ones. Skip during staged upgrades.'
        cmd=(pkexec dnf clean packages) ;;
    *) usage ;;
esac
if (($# > 1)) || [[ $# == 1 && $1 != --apply ]]; then usage; fi
printf 'Command: '; printf '%q ' "${cmd[@]}"; echo
if (($# == 0)); then echo 'Preview only. Check the skill prerequisites before using --apply.'; exit 0; fi
case "$target" in
    pnpm) [[ $(corepack pnpm@12.4.1 store path --store-dir "$store") == "$store/v11" ]] || exit 1 ;;
    git) git -C "$repo" count-objects -vH ;;
esac
df -hT / "$HOME" "$PWD"
"${cmd[@]}"
df -hT / "$HOME" "$PWD"
if [[ $target == git ]]; then git -C "$repo" count-objects -vH; fi
