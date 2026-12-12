# Historical split-host rehearsal

The Linux workstation is the default backend for all clients. Use [client setup](../../README.md#connect-a-local-client) or [Linux benchmarks](../runbooks/workstation-benchmarks.md) for current work.

## Physical Android and iPhone Simulator

The earlier experiment paired a physical Android voter with an iOS Simulator host and a native sender. For current checks, use the [signed device cases](../runbooks/android-push-release-check.md#device-cases). Verify locked-screen privacy and delivery to two phones separately. Simulator results cannot establish physical iPhone delivery.

<a id="native-macbook-java-first"></a>

### Optional native MacBook Java comparison

The original experiment ran Java on the Mac and kept the cluster, database and load generator on Linux. Only repeat that topology by explicit request. The owner handles private connectivity and transfers.

[Original setup, commands and measurement method](https://github.com/lumx/howuliking-/blob/3d6a930a3177f7632196e9161021f1110ad711e8/docs/archive/split-host-rehearsal.md)
