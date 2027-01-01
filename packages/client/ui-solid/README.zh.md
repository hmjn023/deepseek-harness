---
description: "在 Web 客户端插件之间共享 Solid 及其 DOM 渲染器。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-solid

[English](README.md) | 中文

## 概述

使用 Slot 渲染器的 Web 组合应保留本包。它提供共享的 Solid 和 DOM 渲染器，使一个插件修改的值能更新另一个插件编译的视图。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Web bundle 已包含该提供方。自定义组合需与 `ui-react` 一起注册本包，每个包只注册一次。本包没有配置项。

```yaml
- id: ui-solid
  name: '@deepseek-ai/dsh-client-ui-solid'
```

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

立即加载的 Client 条目通过浏览器模块表提供 `solid-js` 和 `@solidjs/web`。Host 和 Client 入口均不注册服务。Solid 编译器处理 `*.solid.tsx` 及其输出的 `*.solid.jsx`。包的 tsconfig 需保留 JSX。纯 Solid 包将 `jsxImportSource` 设为 `@solidjs/web`。混合包在每个 Solid 视图的文件开头添加 `/** @jsxImportSource @solidjs/web */`，其余 JSX 使用 React 自动运行时。将 `@solidjs/web` 和 `solid-js` 声明为开发依赖。

在插件初始化时用 `ctx.slots.solid.leaf(className, view)` 创建一次叶子组件。Slot 宿主拥有外层 div，Solid 视图管理子节点，并通过访问器读取已提交的属性。用 `ctx.slots.solid.selector(() => source)` 注入选择器，在视图内调用它。视图卸载时会释放订阅。参见 [UploadRow](../ui-settings-session-log/src/client/UploadRow.solid.tsx)。仅使用 Portal 的视图将类名设为 `null`，不会在 Slot 树中留下占位元素。选择器在所属作用域释放前跟踪数据源，可用相等判断函数跳过未变化的投影。

使用 `ctx.slots.solid.component(view)` 承载嵌套的 Slot 或 Factory。视图的第二个参数 `project` 将响应式子区域绑定到 DOM ref。在初始化时创建一次 ref，参见 [AppFrame](../ui-layout/src/client/AppFrame.solid.tsx)。在 Factory 或局部组件中，通过 `untrack(props)` 读取一次 `selectStore`，保留它返回的访问器用于渲染。渲染器会随视图释放订阅。

使用 `@deepseek-ai/dsh-client-test-runtime/src/solid.ts` 中的 `renderSolid` 挂载接收属性访问器的视图。注册 `onTestFinished(view.unmount)`，通过 `view.rerender(next)` 更新属性。同步事件后调用 `solid-js` 的 `flush()` 再检查 DOM，异步 Host 操作需单独等待。在工作区根目录运行组件测试及 TanStack Oracles 测试。

```sh
pnpm exec vitest run packages/client/ui-settings-session-log/tests packages/client/ui-renderer/tests/oracles packages/client/ui-primitives/tests/oracles packages/client/ui-chat/tests/oracles
```

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Client 模块](../modules/README.zh.md) — 提供方加载。
- [Slot 渲染器](../ui-renderer/README.zh.md) — 注册和生命周期。

<a id="model-experience"></a>
## 模型体验

无。本包提供的浏览器库不注册面向模型的内容。

#### KV Cache 影响

无。渲染不影响模型输入。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- Solid 按注册对象的身份管理符合条件的 Slot 列表。混合列表通过 portal 把 React 行挂到对应的条目锚点中。Solid 可以直接挂载应用根。投射的子区域、混合 Factory、高阶包装器和 React 回退内容仍依赖 React。重新构建共享运行时后请刷新页面。

<a id="dev-note"></a>
### 开发备注

无。
