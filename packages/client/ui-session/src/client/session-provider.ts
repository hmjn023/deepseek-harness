/** Session-owned rendering semantics for the standard SessionProvider seat. */
import type {
  SessionAreaProps, StandardSourceBinding,
} from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Render the selected Session body or its empty branch.
 * @param binding - current Session scope binding.
 * @param props - standard Session area render props.
 * @returns the selected Session subtree.
 */
export function renderSessionArea(
  binding: StandardSourceBinding,
  props: SessionAreaProps,
): SessionAreaProps['children'] {
  if (binding.key === undefined) return props.empty?.() ?? null
  return props.children
}
