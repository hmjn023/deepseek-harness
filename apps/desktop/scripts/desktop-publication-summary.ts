/** Render the verified publication plan for GitHub's native deployment reviewers. */
import { load } from 'js-yaml'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { desktopWebsiteInstallerUrl } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import type { DesktopRetainedSource } from '@deepseek-ai/dsh-desktop-publisher/desktop-release-store.ts'
import type { desktopDeploymentEnvironment } from '@deepseek-ai/dsh-desktop-publisher/desktop-publish-route.ts'
import type { DesktopUploadPlan } from './desktop-upload-plan.ts'

function text(value: string): string {
  return value.replace(/[&<>"'|`\r\n\\*_\[\]()!~:]/gu, character => `&#${character.charCodeAt(0)};`)
}

function code(value: string): string { return `<code>${text(value)}</code>` }
function row(label: string, value: string): string { return `| ${label} | ${value} |` }
function link(url: string, label = url): string { return `<a href="${text(url)}">${text(label)}</a>` }

/**
 * Render English approval details after package, destination and signature verification succeeds.
 * @param source Verified retained packaging identity; a test plan requires its validated release ID.
 * @param plans Validated per-channel upload plans; YAML contents are the bytes that will be uploaded.
 * @param approval Digest bound to the approved manifest and upload plans.
 * File SHA-256 hex supports `shasum -a 256` on downloads; upload reconciliation separately uses SHA-512 base64.
 * @param uploadWebsite Whether the selected operation also replaces the production website installer.
 * @param environment Deployment environment selected by the preparation job.
 * @param bucketOverride Bucket name used when website-only publication has no channel upload plan.
 * @returns GitHub-flavored Markdown with final URLs and upload-byte fingerprints, without credentials or local paths.
 */
export async function desktopPublicationSummary(
  source: DesktopRetainedSource,
  plans: readonly { readonly channel: 'nightly' | 'stable' | 'develop'; readonly plan: DesktopUploadPlan }[],
  approval: string,
  uploadWebsite: boolean,
  environment: ReturnType<typeof desktopDeploymentEnvironment>,
  bucketOverride?: string,
): Promise<string> {
  const first = plans[0]?.plan
  const environmentName = first?.environment ?? source.preset
  const target = first?.target ?? source.target
  const version = first?.version ?? source.version
  const bucket = first?.bucket ?? bucketOverride ?? ''
  const targetChannels = plans.map(entry => entry.channel)
  const files: string[] = []
  const installers: string[] = []
  const feeds: string[] = []
  const percentageRows: string[] = []
  const signingResult = target.startsWith('win-') ? 'EXE signature verified' : 'DMG verified<br>App in ZIP verified'
  const installerExtension = { 'mac-arm64': '.dmg', 'mac-x64': '.dmg', 'win-x64': '.exe', 'win-arm64': '.exe', 'linux-x64': '.AppImage' }[target]
  for (const { channel, plan } of plans) {
    const origin = new URL(plan.publicUrl).origin
    const url = (key: string) => `${origin}/${key.split('/').map(encodeURIComponent).join('/')}`
    for (const file of plan.artifacts) {
      const hash = createHash('sha256')
      let size = 0
      const bytes = file.contents === undefined ? createReadStream(file.path) : [Buffer.from(file.contents)]
      for await (const chunk of bytes) { size += chunk.length; hash.update(chunk) }
      files.push(row(link(url(file.key), file.filename), `${size} bytes | ${code(hash.digest('hex'))}`))
      if (!file.channelMetadata && file.filename.endsWith(installerExtension)) installers.push(link(url(file.key)))
      if (file.channelMetadata) {
        feeds.push(link(url(file.key)))
        const metadata = z.object({ stagingPercentage: z.number().optional() }).parse(load(file.contents!))
        const label = plans.length > 1 ? `Rollout percentage (${channel})` : 'Rollout percentage'
        percentageRows.push(row(label, metadata.stagingPercentage === undefined ? 'Full rollout (unset)' : `${metadata.stagingPercentage}%`))
      }
    }
  }
  const runUrl = `https://github.com/${source.repository}/actions/runs/${source.runId}/attempts/${source.attempt}`
  const automatic = environment === 'desktop-production-nightly'
  return [
    '', '## Review before publishing', '',
    automatic ? `After validation, ${code(environment)} publishes automatically.`
      : `Check the details below, click **Review deployments**, select ${code(environment)} and click **Approve and deploy**. If anything is incorrect, click **Reject**.`, '',
    '| Item | Publication details |', '| --- | --- |',
    row('Deployment environment', code(environmentName)),
    row('Version', code(version)),
    row('Embedded channel', code(source.channel)),
    row('Target channels', targetChannels.length > 0 ? targetChannels.map(channel => code(channel)).join(', ') : 'Website installer only (no update channels)'),
    ...percentageRows,
    row('Platform', code(target)),
    ...(environmentName === 'test' ? [row('Test release ID', `${code(source.testReleaseId!)}<br>This random prefix makes test download paths harder to guess. Reuse it for successive upgrade tests.`)] : []),
    ...(plans.length > 0 ? [
      row('Download URLs', `${installers.join('<br>')}<br>These destinations may be unavailable before approval.`),
      row('Update YAML', `${feeds.join('<br>')}<br>Publication updates this file. Until approval it may be missing or point to an older version.`),
    ] : []),
    row('Package source', `${link(runUrl, `Packaging run #${source.runId} · attempt ${source.attempt}`)}<br>Source: ${code(`${source.sourceRef} @ ${source.commit}`)}<br>Runner: ${code(source.runnerName)}`),
    target === 'linux-x64' ? row('AppImage integrity', 'Size and SHA-512 verified') : row('Signing and notarization', signingResult),
    ...(uploadWebsite && environmentName === 'production' ? [row('Fixed website installer',
      `${link(desktopWebsiteInstallerUrl(target))}<br>Replace the existing installer with version ${code(version)} without downgrade protection. A later job uploads the installer and purges the cache, possibly with separate approval.`)] : []),
    '', automatic ? '### Automatic publication steps' : '### Steps after approval', '',
    ...(plans.length > 0 ? [
      '1. Recheck artifacts and destinations. Stop if they differ from the approval summary.',
      '2. Lock each selected channel independently. Upload missing files, skip identical files and stop on conflicts.',
      '3. Update the YAML above and save a separate publication record for each channel.',
    ] : [
      '1. Skip update channels. The website job verifies the production installer SHA-512, replaces the fixed download and purges the cache.',
    ]), '',
    ...(environmentName === 'test' ? ['**This publishes to test only. Production stays unchanged.**', ''] : []),
    '<details>', '<summary>Technical details and files</summary>', '',
    `COS bucket: ${code(bucket)}`, '',
    ...(environmentName === 'test' ? [
      'The release ID comes from the original package manifest. Packaging uses `test_release_id` or, if blank, `DOWNLOAD_TEST_RELEASE_ID` from the runner’s `presets/test.env`. Publication reuses that ID.', '',
    ] : []),
    `Approval digest (SHA-256): ${code(approval)}`, '',
    ...(files.length > 0 ? [
      `Total files: ${files.length}. Sizes and SHA-256 hashes cover the uploaded bytes, including the updated YAML.`, '',
      '| File | Size | SHA-256 |', '| --- | --- | --- |', ...files, '',
    ] : ['No update channels selected. There are no channel files to upload.', '']),
    '</details>', '',
    'In public repositories, download paths and test release IDs in this summary are public. A random prefix does not provide access control.', '',
  ].join('\n')
}
