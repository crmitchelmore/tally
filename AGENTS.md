# Agent Instructions

Read [.github/copilot-instructions.md](.github/copilot-instructions.md) for the
project rules. This file adds guidance shared across agent tools.

## Audience and production

The owner uses Tally for personal tracking. The production web app also serves a broader audience through public challenge discovery and handles authenticated account data. Use synthetic entries to smoke-test the affected client and check public and private visibility when changing sharing. Access, user data, destructive changes and substantial migrations require explicit approval.

Live `main` still deploys Convex and Vercel on every push, including documentation merges. Confirm those effects are authorised before landing changes. Draft #266 proposes an explicit, environment-approved promotion of a tested `main` revision through [Deploy Production](.github/workflows/deploy-production.yml). Its routine Vercel lane admits only existing single-line plain paragraph or heading copy on three public pages and replacements of seven named PNG files. See the [exact allowlist](docs/web-production.md#routine-allowlist). Higher-risk promotion requires an independent reviewer and deploys and verifies Convex before Vercel. Keep a known working revision and verify that the previous client remains compatible with the deployed backend. Internal Alpha does not authorise web production or an App Store release.

## Alpha completion

When the required checks pass, start the build and distribute it to internal Alpha testers without waiting for the owner to initiate either step. Verify the affected flows on each applicable platform and report any remaining device checks for the owner’s Alpha review. Stable release requires separate authorization.

For a releasable application change, keep the task open until its changes have shipped to Alpha. Documentation-only changes do not need a new TestFlight build. For iOS, verify that the TestFlight build comes from a revision containing the change, that Apple has finished processing it, and that the configured Alpha testers have access. Record the shipped revision, version, build number and release run in the completion report. If distribution is blocked, report the blocker and keep the task open.

## Batched Alphas

Several reviewed PRs may share one Alpha. Start a batch branch at current main, merge the selected member heads and list each PR and full SHA in the batch PR. Run the required checks on the combined revision. Refresh or exclude a member if its head changes before landing. Carry forward issue-closing references and reconcile each included PR after the combined merge lands.

Choose a squash title and body that preserve the highest version bump required by the members, including breaking changes. Verify the TestFlight build against the combined main revision.

## Apple documentation (Sosumi)

Apple Developer documentation needs JavaScript, so agents can't read
`developer.apple.com` directly. Use [Sosumi](https://sosumi.ai) instead, and
check Apple APIs against it rather than relying on memory. That covers Swift,
SwiftUI, UIKit, AppKit and Foundation, along with API availability, the Human
Interface Guidelines and WWDC sessions.

- **MCP:** `https://sosumi.ai/mcp` (Streamable HTTP). Tools:
  `searchAppleDocumentation`, `fetchAppleDocumentation`,
  `fetchAppleVideoTranscript` and `fetchExternalDocumentation`.
- **HTTP:** swap the host, so `https://developer.apple.com/documentation/swiftui/view`
  becomes `https://sosumi.ai/documentation/swiftui/view`. Use
  `https://sosumi.ai/external/<url>` for other Swift-DocC sites.
- **CLI:** `npx @nshipster/sosumi search "SwiftData"`, or
  `npx @nshipster/sosumi fetch /documentation/swift/array`.
- **Skill:** `https://sosumi.ai/SKILL.md`, installed in `~/.agents/skills/sosumi`
  and `~/.claude/skills/sosumi`.
