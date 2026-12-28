/** Explain why retained debugging packages cannot enter either publication environment. */

/**
 * Return rebuilding instructions for debugging packages.
 * @param {string} qualification Recorded package qualification.
 * @returns {string | undefined} Diagnostic, or undefined for a non-debugging qualification.
 */
export function desktopPublishQualificationError(qualification) {
  const remedy = qualification === 'unsigned'
    ? 'This package is unsigned. Run Windows packaging again with signing=signed.'
    : qualification === 'unnotarized'
      ? 'This package is unnotarized. Run macOS packaging again, clear the skip notarization option and complete notarization and stapling.'
      : undefined
  return remedy && `desktop publish: ${remedy} This artifact is for internal debugging only. It cannot be published to test or production or used for automatic updates. Publish using the new run ID and attempt after packaging succeeds. Rerunning this publication job will not help.`
}
