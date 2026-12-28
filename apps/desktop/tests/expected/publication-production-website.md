
## Review before publishing

Check the details below, click **Review deployments**, select <code>desktop-production</code> and click **Approve and deploy**. If anything is incorrect, click **Reject**.

| Item | Publication details |
| --- | --- |
| Deployment environment | <code>production</code> |
| Version | <code>1.0.0</code> |
| Embedded channel | <code>stable</code> |
| Target channels | <code>stable</code> |
| Rollout percentage | Full rollout (unset) |
| Platform | <code>win-x64</code> |
| Download URLs | <a href="https&#58;//download.example.com/dsh-desk/bin/win-x64/stable/deepseek-harness-1.0.0-win-x64.exe">https&#58;//download.example.com/dsh-desk/bin/win-x64/stable/deepseek-harness-1.0.0-win-x64.exe</a><br>These destinations may be unavailable before approval. |
| Update YAML | <a href="https&#58;//download.example.com/dsh-desk/feeds/win-x64/stable.yml">https&#58;//download.example.com/dsh-desk/feeds/win-x64/stable.yml</a><br>Publication updates this file. Until approval it may be missing or point to an older version. |
| Package source | <a href="https&#58;//github.com/owner/repo/actions/runs/20/attempts/3">Packaging run #20 · attempt 3</a><br>Source: <code>dsh-v1.0.0 @ aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</code><br>Runner: <code>windows-publisher</code> |
| Signing and notarization | EXE signature verified |
| Fixed website installer | <a href="https&#58;//download.deepseek.com/desktop/dsh-latest-windows-x64.exe">https&#58;//download.deepseek.com/desktop/dsh-latest-windows-x64.exe</a><br>Replace the existing installer with version <code>1.0.0</code> without downgrade protection. A later job uploads the installer and purges the cache, possibly with separate approval. |

### Steps after approval

1. Recheck artifacts and destinations. Stop if they differ from the approval summary.
2. Lock each selected channel independently. Upload missing files, skip identical files and stop on conflicts.
3. Update the YAML above and save a separate publication record for each channel.

<details>
<summary>Technical details and files</summary>

COS bucket: <code>production-1234567890</code>

Approval digest (SHA-256): <code>cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc</code>

Total files: 2. Sizes and SHA-256 hashes cover the uploaded bytes, including the updated YAML.

| File | Size | SHA-256 |
| --- | --- | --- |
| <a href="https&#58;//download.example.com/dsh-desk/bin/win-x64/stable/deepseek-harness-1.0.0-win-x64.exe">deepseek-harness-1.0.0-win-x64.exe</a> | 15 bytes | <code>e34210a6de4f653edf588301431c3d69a633638cbf587345cc50a7fed9f38f4c</code> |
| <a href="https&#58;//download.example.com/dsh-desk/feeds/win-x64/stable.yml">stable.yml</a> | 15 bytes | <code>8850e6075dda0080c526269a4de29848c32c2a65e3d81f4a64ed8ce53d4b47c1</code> |

</details>

In public repositories, download paths and test release IDs in this summary are public. A random prefix does not provide access control.
