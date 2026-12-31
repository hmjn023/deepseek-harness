import { createElement, type ComponentType } from 'react'
import { render, type RenderResult } from '@testing-library/react'

/**
 * Mount a legacy consumer beside a Solid plugin without enabling React JSX in the plugin.
 * @param component - React consumer of the plugin's service.
 * @param props - Consumer inputs.
 * @returns A Testing Library mount with its own lifetime.
 */
export function renderReactFixture<P extends object>(component: ComponentType<P>, props: P): RenderResult {
  return render(createElement(component, props))
}
