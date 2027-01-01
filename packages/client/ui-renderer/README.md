---
description: "Browser UI renderer: Solid and React bindings for Slots and reusable Component Factories, ctx.uiRenderer, and the assembled dsh web application root."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-renderer

English | [中文](README.zh.md)

## Summary

The Web Client calls `ctx.uiRenderer.mount(container)` after the plugin roster settles. The renderer mounts the elected root and connects Slot and Factory views to session and workspace data. The built-in [AppFrame](../ui-layout/README.md) owns the layout in Solid. Plugins can contribute Solid or React views to its outlets.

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

Include this package in a composition that mounts the Web GUI. The web shell waits for the boot audit to accept the roster before mounting.

### What mounting does

The renderer installs styles before mounting. When a Solid view wins the root Slot, it mounts beside the boot page and replaces that page after the initial render succeeds. A React root uses the existing hydration path. The mount disposer releases child outlets, then the root and its styles. Disposing the plugin also releases the active mount. A second simultaneous mount rejects. Calling an old disposer leaves a later mount intact.

### For business plugins

A React Slot receives `useDocumentPortal()` and `useDocumentViewport()` without injecting another service. `const Portal = useDocumentPortal()` returns a stable component: `<Portal onKeyDownCapture={onKey}>{children}</Portal>` renders into the application document's body and retains the nearest `data-plugin` marker at the source. The content sits in a `body > [data-document-portal]` wrapper without a layout box, so shell rules for body-level layers, such as the macOS window-drag subtraction, apply to the wrapper's children. Children mount in the commit that renders the portal, already in the body under the source's marker, so their layout effects and the caller's effects can measure and focus them; render `<Portal>` together with the content it shows. `onKeyDownCapture` and `onKeyDown` receive native document events even when focus is outside the portal; unmounting removes the listeners. The viewport hook returns `{ width, height }` in CSS pixels, excluding scrollbars, and updates on resize. Neither hook depends on the plugin's execution window.

Register a Slot or a reusable Component Factory. A Solid view receives an accessor for its current props. Read injected selectors once during setup and call their accessors inside reactive expressions. See [Solid integration](../ui-solid/README.md) for registration and testing. React views receive selector hooks through their derived Component props.

<a id="package-style-isolation"></a>
### Scope one package's styles

Client stylesheets are global by default. To limit a built-in or external plugin's own selectors to its content, set `__unstable_enable_client_isolation: style` on its [Loader entry](../modules/README.md#script-isolated-packages) in `cordis.yml`. A loaded package adopts a changed style setting when it reloads; reloading the page also applies the published setting. `scriptandstyle` also selects script isolation; `script` alone leaves CSS global. Dependency stylesheets keep their own settings, and an unscoped theme can still reach the plugin.

Inspect the [slot roots](../../../docs/subsystems/slots.md#slot-style-ownership) for `data-plugin`, the supplying package. To see whether a stylesheet is scoped, inspect its `<style data-plugin="…" data-path="…">` in the document head for an `@scope` rule. The renderer marks each winning [list item](../../../docs/subsystems/slots.md#list-item-roots) and the place where a [hoc layer forwards children](../../../docs/subsystems/slots.md#hoc-layers); components need no wrapper or extra props. If a selected package depends on an ancestor outside its root, use an inherited theme token or put the relevant state on its own content.

If a selected stylesheet is missing, check the browser console for its package and path. The browser must parse the sheet inside one native `@scope` rule. Compile out top-level `@import` and `@namespace` before enabling isolation. A failure omits the affected sheet rather than installing it globally.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The object layer owns business state. The renderer shares one lazy subscription per observable across Solid selectors and React hooks. Closing the last consumer releases that subscription. A Solid selector reads the source again after subscribing to catch writes during mounting. React callers keep synchronous reads through `useSyncExternalStore`.

### Activation and mount

The plugin injects `modules`, installs the Slot renderer, and publishes [`UiRenderer`](src/client/renderer.ts). On `mount()`, [`DocumentStyles`](src/client/styles/document-styles.ts) installs CSS before the application mounts and subscribes to module records. Materialization, dependency changes, and invalidation update installed resources synchronously. The installer wraps the text from `record.meta().stylesheets` in native `@scope` only when `record.isolation.style` is true. A replacement record supplies fresh metadata, text and flags.

Each installed `<style>` carries `data-plugin` (package) and `data-path` (that stylesheet's key in `meta().stylesheets`). Loaded dependencies precede consumers. A package and path share one style node; conflicting CSS keeps the installed text. If `meta()` fails, that record supplies no sheets; if `text(context)` fails, only that sheet is missing. The renderer reports the failure once through `console.error` and installs the remaining styles. Failed producers run again only for a replacement record. During live replacement, previous styles remain until the old plugin is torn down; component mounts do not own them.

### Slot bindings

The Solid root projects child outlets into the layout. A detached React root supplies shared providers and renders those outlets through portals. It is created on the first projection. Changes to sibling projections commit together, and unmounting cancels pending work.

`createSlotRenderer` uses the same election rules for both runtimes. Solid reconciles root-scoped block lists without fallback content or injected slot hooks. Each row is keyed by its registration, so inserting a sibling preserves focus. React entries keep their provider tree through portals. Block outlets with only Solid views can also render single, keyed and chain winners in root and Session scopes. Optional views adopt their first Session in place. A new Session generation disposes the previous view even when the Session ID is unchanged. See [Solid integration](../ui-solid/README.md).

A Solid Factory and its local Components share a Store for each occurrence. A caller can replace a local Component with a Solid view even when the Factory itself uses React. Both the replacement and the default view can subscribe with `selectStore`. A second occurrence subscribes to its own Store.

A Factory Store factory stays lazy until an occurrence first materializes; its exclusive handle rejects persistence, render-time records stay weak, and an idempotent effect strongly retains only mounted occurrences while preserving identity across effect replay. Factory errors use the ordinary supervision channel without abdicating the shared definition: the definition and its fallback local Components report against the definition, caller-selected local Components report against the caller registration, and each boundary resets with its own scope incarnation.

### Identity

The web shell supplies Cordis through its static module table. The immediate rows `ui-solid` and `ui-react` each share a runtime and DOM renderer across plugins. The Slot registry and UI primitives also have immediate rows. The renderer loads as a dynamic client bundle.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the surrounding machinery and the composition model.

- [ui-slots](../ui-slots/README.md) — the slot registry pure core and Component Factory definitions used by both renderers.
- [web](../web/README.md) — the shell that loads the roster and calls `mount`.
- [ui-session](../ui-session/README.md) — the adapter that supplies the standard Session sources and hooks this renderer binds.
- [Web client architecture](../../../docs/subsystems/web-client.md) — the loading chain, object layer, and layering red lines.
- [Web Client Slots](../../../docs/subsystems/slots.md) — slot ownership, cardinality, component inputs, and extension rules.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side render assembly that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the application frame appears and how far per-region readiness goes; they are current package constraints.

- **The first application frame waits for the whole client roster** — the boot kernel hands over the mount point only after the loader roster settles and the boot audit accepts it; per-region readiness remains deferred.
- **Styles target the main document.** Native `@scope` limits selector matches, not inherited values. React's `createPortal` and arbitrary JSX moved through props do not automatically carry the source package's scope; `useDocumentPortal()` retains the source marker. There is no separate presentation document or Shadow DOM; styles follow module, not component, lifetimes.
- **Slot rendering has no Suspense integration or per-entry lazy loading** — the complete plugin roster settles before the renderer mounts the root.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
