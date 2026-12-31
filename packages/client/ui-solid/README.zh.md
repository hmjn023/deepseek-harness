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

立即加载的 Client 条目通过浏览器模块表提供 `solid-js` 和 `@solidjs/web`。Host 和 Client 入口均不注册服务。共享编译器只转换 `*.solid.tsx` 及其输出的 `*.solid.jsx`。Solid 视图包需保留 JSX，并将 `jsxImportSource` 设为 `@solidjs/web`。

在插件初始化时用 `ctx.slots.solid.leaf(className, view)` 创建一次叶子组件。Slot 宿主拥有外层 div，Solid 视图管理子节点，并通过访问器读取已提交的属性。用 `ctx.slots.solid.selector(() => source)` 注入选择器，在视图内调用它。视图卸载时会释放订阅。参见 [UploadRow](../ui-settings-session-log/src/client/UploadRow.solid.tsx)。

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

- 桥接层仅支持叶子视图。Slot 树和外壳浮层仍由 React 管理。重新构建共享运行时后请刷新页面。

<a id="dev-note"></a>
### 开发备注

无。
