# Owner journey accessibility audit

27 December 2026 · UX-013 · Tested through 0c38b93

The owner preview audit covered recovery, navigation, agent onboarding, consent, decisions and revocation. The table records findings against selected [WCAG 2.2 A and AA criteria](https://www.w3.org/TR/WCAG22/). It does not establish whole-site conformance.

| Criteria | Review and result |
| --- | --- |
| 1.1.1 Non-text content, 1.4.11 Non-text contrast | Reviewed [home illustrations](../apps/web/src/app/page.tsx). The agent, leash, shield and pass decorate a readable headline. Dragging the art performs no task. Feature mockups repeat adjacent headings, text and links. The images use empty alternatives and the mockups are hidden from assistive technology. No essential information requires distinguishing the illustrations from the background. |
| 1.4.1 Use of color, 1.4.3 Contrast | Ten approval states include text. The recovery alert originally measured 1.1 to 1. After correction it measured 18.1 to 1 in light mode and 12.0 to 1 in dark mode. Heading and theme checks passed in both themes at 360 and 1280 pixels. See the [release measurements](RELEASE-CHECKLIST.md#release-records). |
| 2.1.1 Keyboard, 2.4.3 Focus order, 2.4.7 Focus visible | Keyboard journeys checked visible focus and dialog return. Escape now returns to the menu trigger. Demo decisions now focus Activity. Successful connection now focuses Manage connection. Orca confirmed the registration dialog and the browser confirmed focus returned to Register agent after Escape. |
| 1.3.1 Relationships, 3.3.2 Labels or instructions, 4.1.2 Name, role, value | Orca initially read a required checkbox without the grant. It now reads the resource, permission, organization, agent, call limit, expiry and revocation consequences. Changing the limit clears consent and updates its description. The collapsed technical details stay out of the description. |
| 4.1.3 Status messages | Orca reported the demo decision and revocation. The signed-in success screen initially skipped the result, even with heading focus. The focused link now includes “Agent connected. Start work in the receiving app.” in its description. |

## Repeat the checks

1. Use a disposable database and synthetic owners. Run the [owner journeys](../tests/e2e/owner.spec.ts) and [help checks](../tests/e2e/help.spec.ts) with required journeys enabled. All 17 browser tests passed with zero skips. All 94 web tests passed.
2. In an isolated Debian virtual display, enable Orca 43.1 with a silent speech backend and Chromium 156. Inspect speech events locally. The trial used no desktop audio. Keep logs private because they may contain identifiers.
3. From Help, open the menu, Tab inside and press Escape. Toggle recovery help, inspect sign-in choices, then approve a demo request, inspect its receipt and revoke access. Check the focus and announcements above.
4. With a signed-in fixture, visit Workspaces, Settings, Approvals, Activity and Agents. Open an invitation, create a managed agent, focus consent and press Space. Approve, follow Manage connection, open external registration, press Escape and sign out. Check the spoken scope against the visible grant.

The earlier [automated scan](account-recovery.md#browser-recovery-after-suspension) covered 28 signed-out combinations. Signed-in speech checks used scripted navigation with direct focus for some controls. Keyboard traversal was tested separately. Other browser and reader combinations, physical devices and independent usability trials remain outside this sample.
