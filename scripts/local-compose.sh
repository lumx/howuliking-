# Source after loading development overrides. Keep Docker on the local default context.
default_engine=docker
if [[ $OSTYPE == darwin* ]]; then default_engine=podman; fi
case "${CONTAINER_ENGINE:-$default_engine}" in
    docker) engine=(docker --context default) ;;
    podman) engine=(podman) ;;
    *) echo 'Use CONTAINER_ENGINE=docker or podman.' >&2; exit 2 ;;
esac

compose() {
    "${engine[@]}" compose -f compose.yaml "$@"
}
