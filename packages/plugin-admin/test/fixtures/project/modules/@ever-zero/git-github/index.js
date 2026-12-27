// The NO-EXEC proof fixture (053 invariant I1, §73.2 read-before-execute): importing this module
// THROWS. `describeProjectPlugins` must still list the plugin — the census never executes code.
throw new Error('plugin module executed during census — the read-before-execute contract is broken');
