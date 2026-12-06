# Sample extension: Release notes

An ikeTerm extension (see `docs/p6-extensions-spec.md`) with:

- a workflow, **Release notes**, and its role;
- a WASM module (`release_notes.wasm`, built from `module/`) that logs when a run of any workflow starts or ends;
- a panel, shown in a run of its workflow and as a card in Agents › Extensions, whose button writes `RELEASE-NOTES.md` in the run's folder.

It asks for the level `edit` and nothing else: no network, no variables, no actions.

Install it in Settings › Integrations › Extensions by giving this folder as the source.

Build the module again after changing `module/src/lib.rs`:

```sh
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown --manifest-path examples/extension-release-notes/module/Cargo.toml
cp examples/extension-release-notes/module/target/wasm32-unknown-unknown/release/release_notes.wasm examples/extension-release-notes/
```

The host test `the_sample_extension_built_for_wasm32_installs_reacts_and_draws_its_panel` installs this folder as it is.
