
## Review before publishing

Check the details below, click **Review deployments**, select <code>desktop-test</code> and click **Approve and deploy**. If anything is incorrect, click **Reject**.

| Item | Publication details |
| --- | --- |
| Deployment environment | <code>test</code> |
| Version | <code>1.0.0</code> |
| Embedded channel | <code>nightly</code> |
| Target channels | <code>nightly</code> |
| Rollout percentage | Full rollout (unset) |
| Platform | <code>win-x64</code> |
| Test release ID | <code>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</code><br>This random prefix makes test download paths harder to guess. Reuse it for successive upgrade tests. |
| Download URLs | <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/win-x64/deepseek-harness-1.0.0-win-x64.exe">https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/win-x64/deepseek-harness-1.0.0-win-x64.exe</a><br>These destinations may be unavailable before approval. |
| Update YAML | <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/feeds/win-x64/nightly.yml">https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/feeds/win-x64/nightly.yml</a><br>Publication updates this file. Until approval it may be missing or point to an older version. |
| Package source | <a href="https&#58;//github.com/owner/repo/actions/runs/10/attempts/2">Packaging run #10 · attempt 2</a><br>Source: <code>master @ bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</code><br>Runner: <code>fixture-runner</code> |
| Signing and notarization | EXE signature verified |

### Steps after approval

1. Recheck artifacts and destinations. Stop if they differ from the approval summary.
2. Lock each selected channel independently. Upload missing files, skip identical files and stop on conflicts.
3. Update the YAML above and save a separate publication record for each channel.

**This publishes to test only. Production stays unchanged.**

<details>
<summary>Technical details and files</summary>

COS bucket: <code>fixture-1250000000</code>

The release ID comes from the original package manifest. Packaging uses `test_release_id` or, if blank, `DOWNLOAD_TEST_RELEASE_ID` from the runner’s `presets/test.env`. Publication reuses that ID.

Approval digest (SHA-256): <code>cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc</code>

Total files: 3. Sizes and SHA-256 hashes cover the uploaded bytes, including the updated YAML.

| File | Size | SHA-256 |
| --- | --- | --- |
| <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/win-x64/deepseek-harness-1.0.0-win-x64.exe">deepseek-harness-1.0.0-win-x64.exe</a> | 23 bytes | <code>7039e7b3e00d39fbfb2948ba31b6216ac9ffff01b4117a1cec08025255d9ad10</code> |
| <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bin/win-x64/deepseek-harness-1.0.0-win-x64.exe.blockmap">deepseek-harness-1.0.0-win-x64.exe.blockmap</a> | 16 bytes | <code>4fd6c7d73e713d7f54f173dfc845d046d267f9e62c80a92670b0696131bfb74a</code> |
| <a href="https&#58;//example.com/dsh-desk/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/feeds/win-x64/nightly.yml">nightly.yml</a> | 272 bytes | <code>faccf50f8398d6781568114dda9a678751e4c01044dd9424d00237c69e58cb59</code> |

</details>

In public repositories, download paths and test release IDs in this summary are public. A random prefix does not provide access control.
