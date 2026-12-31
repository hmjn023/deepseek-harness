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

The immediate Client row provides `solid-js` and `@solidjs/web` through the browser module table. The Host and Client entry points register no service. The shared compiler transforms only `*.solid.tsx` and emitted `*.solid.jsx`. In a Solid view package, preserve JSX and set `jsxImportSource` to `@solidjs/web`.

Create the leaf once during plugin setup with `ctx.slots.solid.leaf(className, view)`. The Slot host owns its outer div. The Solid view owns its descendants and receives an accessor to committed props. Inject a selector with `ctx.slots.solid.selector(() => source)` and call it inside the view. Its owner releases the subscription on unmount. See [UploadRow](../ui-settings-session-log/src/client/UploadRow.solid.tsx).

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

- The bridge supports leaf views only. React still owns the Slot tree and shell overlays. Reload the page after rebuilding a shared runtime.

<a id="dev-note"></a>
### Dev Note

None.
