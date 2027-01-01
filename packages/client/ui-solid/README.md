---
description: "Share Solid and its DOM renderer across Web Client plugins."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-solid

English | [中文](README.zh.md)

## Summary

Keep this package in Web compositions that use the Slot renderer. It supplies one shared copy of Solid and its DOM renderer so a value changed by one plugin can update a view compiled in another.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The Web bundle includes this provider. In a custom composition, register it once alongside `ui-react`. It accepts no options.

```yaml
- id: ui-solid
  name: '@deepseek-ai/dsh-client-ui-solid'
```

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details — click to expand</summary>

The immediate Client row provides `solid-js` and `@solidjs/web` through the browser module table. The Host and Client entry points register no service. The Solid compiler handles `*.solid.tsx` and emitted `*.solid.jsx`. Preserve JSX in the package tsconfig. For an all-Solid package set `jsxImportSource` to `@solidjs/web`. For a mixed package put `/** @jsxImportSource @solidjs/web */` at the top of each Solid view. Other JSX in the package uses React's automatic runtime. Declare both `@solidjs/web` and `solid-js` as development dependencies.

Create the leaf once during plugin setup with `ctx.slots.solid.leaf(className, view)`. The Slot host owns its outer div. The Solid view owns its descendants and receives an accessor to committed props. Inject a selector with `ctx.slots.solid.selector(() => source)` and call it inside the view. Its owner releases the subscription on unmount. See [UploadRow](../ui-settings-session-log/src/client/UploadRow.solid.tsx). A portal-only view passes `null` for the class and mounts without a placeholder in the Slot tree. A selector follows its source until the owner is disposed. An equality function can suppress unchanged projections.

Use `ctx.slots.solid.component(view)` for a view that hosts nested Slots or Factories. Its second argument, `project`, binds a reactive child outlet to a DOM ref. Create the ref once during setup, as in [AppFrame](../ui-layout/src/client/AppFrame.solid.tsx). In a Factory or a local Component, read `selectStore` from `untrack(props)` once and keep the returned accessor for rendering. The renderer releases the subscription with the view.

Use `renderSolid` from `@deepseek-ai/dsh-client-test-runtime/src/solid.ts` for a view that receives a props accessor. Register `onTestFinished(view.unmount)`, use `view.rerender(next)` for committed props, and call `flush()` from `solid-js` after synchronous events before inspecting the DOM. Await pending Host operations separately. Run the component and TanStack Oracles suites from the workspace root.

```sh
pnpm exec vitest run packages/client/ui-settings-session-log/tests packages/client/ui-renderer/tests/oracles packages/client/ui-primitives/tests/oracles packages/client/ui-chat/tests/oracles
```

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Client modules](../modules/README.md) — provider loading.
- [Slot renderer](../ui-renderer/README.md) — registration and lifecycle.

<a id="model-experience"></a>
## Model Experience

None, as these browser libraries register nothing model-facing.

#### KV Cache effect

None. Rendering does not change model input.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Solid owns eligible Slot lists and reconciles them by registration identity. A mixed list mounts React rows through portals into the same item anchors. Solid can mount the application root directly. Projected outlets, mixed Factories, higher-order wrappers and React fallbacks still require React. Reload the page after rebuilding a shared runtime.

<a id="dev-note"></a>
### Dev Note

None.
