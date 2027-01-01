/** @jsxImportSource @solidjs/web */
/** Staged settings controls shared by the shell and agent loop editors. */
import { onCleanup, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { SettingsFormProps } from './SettingsForm.tsx'
import type { SettingsFieldProps } from './fields.tsx'
import type { TagTone } from '../Tag.tsx'
import tag from '../Tag.module.css'
import css from './SettingsForm.module.css'
import field from './fields.module.css'

/**
 * Render the editor while its namespace is served. Only leaving the page discards the draft.
 * @param props - reactive shell state, actions, localized messages and fields.
 * @returns the form or the unavailable status.
 */
export function SolidSettingsForm(props: Omit<SettingsFormProps, 'children'> & { children: JSX.Element }) {
  onCleanup(() => { props.onDiscard() })
  return <Show when={props.state.available} fallback={<p class={css.unavailable} role="status">{props.labels.unavailable}</p>}>
    <div class={css.form} data-flush-start={props.flushStart || undefined}>
      {!props.state.writable && <p class={css.readOnly} role="status">{props.labels.readOnly}</p>}
      {props.children}
      <div class={css.footer}>
        {props.state.failed && <p class={css.failed} role="status">{props.labels.saveFailed}</p>}
        <button type="button" class={css.save}
          disabled={!props.state.writable || !props.state.dirty || props.state.invalid || props.state.saving}
          onClick={() => { props.onSave() }}>
          {props.state.saving ? props.labels.saving : props.labels.save}
        </button>
      </div>
    </div>
  </Show>
}

/**
 * Display a short, non-interactive fact with the shared tag palette.
 * @param props - badge copy and tone.
 * @returns a tag.
 */
export function SolidTag(props: { tone?: TagTone; children: JSX.Element }) {
  return <span class={tag.tag} data-tone={props.tone ?? 'outline'}>{props.children}</span>
}

/**
 * Keep raw draft text visible during validation. The input mode only hints the keypad.
 * @param props - field metadata, draft, and staging callbacks.
 * @returns a labelled input with an optional override reset.
 */
export function SolidSettingsValueField(props: SettingsFieldProps & { numeric?: boolean }) {
  const description = () => props.id + '-message'
  return <div class={field.field}>
    <div class={field.head}>
      <div class={field.labelGroup}>
        <label class={field.label} for={props.id}>{props.label}</label>
      </div>
      <Show when={props.overridden}>
        <span class={field.badges}>
          <SolidTag tone="neutral">{props.overriddenLabel}</SolidTag>
          <button type="button" class={field.reset} disabled={props.disabled} onClick={() => { props.onReset() }}>
            {props.resetLabel}
          </button>
        </span>
      </Show>
    </div>
    <input id={props.id} class={field.input} type="text" inputmode={props.numeric ? 'numeric' : undefined}
      aria-invalid={props.invalid ? 'true' : undefined} aria-describedby={description()} value={props.text}
      disabled={props.disabled} onInput={(event) => { props.onEdit(event.currentTarget.value) }} />
    <p id={description()} class={props.invalid ? field.invalid : field.hint}>
      {props.invalid ? props.invalidLabel : props.hint}
    </p>
  </div>
}
